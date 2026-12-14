import type { TerminalManager, TerminalSession, TermEvent } from '../terminal/index.js';

/** 待注入的「人工介入」通知；version 是本轮读取时的快照。 */
export interface InterventionNotice {
  terminalId: string;
  version: number;
  closed: boolean;
  facts?: string;
}

interface InterventionState {
  version: number;
  notifiedVersion: number;
  closed: boolean;
  notifiedClosed: boolean;
}

// 明确的 human handback reason。`setup`（配置重放）与 `cli-key`（keys 已单独计数）不在其中；
// 未知 reason 也不计入，避免把程序化/agent 路径误判为人工介入。
const HUMAN_HANDBACK_REASONS = new Set(['handback', 'cli-run', 'cli-send', 'passthrough-exit']);

interface Before {
  seq: number;
  cwd?: string;
  hash: string;
}

/** 只留每个终端最近一次介入的起点，不保留按键内容或屏幕文本。 */
export class InterventionTracker {
  private readonly before = new Map<string, Before>();
  private readonly states = new Map<string, InterventionState>();
  // 终端关闭后仍可能收到一条晚到的 handback（例如 /run exit：先 exit、后 handback）。
  // 只记 id，不保留 Session；晚到事件据此生成“已关闭”通知。
  private readonly closedIds = new Set<string>();

  // 已经生成并确认过 closed 通知的终端：后续晚到/误操作事件不再重复制造 pending。
  private readonly closedDoneIds = new Set<string>();

  /** 吃一条终端/管理器事件；只认 human 的 handback / keys / interrupt。 */
  record(e: TermEvent, session?: TerminalSession): void {
    const p = (e.payload ?? {}) as Record<string, unknown>;

    if (e.stream === '__manager__') {
      if (e.type === 'session_closed' && typeof p['id'] === 'string') this.close(p['id']);
      return;
    }

    const direct = (e.type === 'keys' || e.type === 'interrupt') && p['src'] === 'human';
    if (session && (direct || (e.type === 'floor' && p['type'] === 'preempted'))) {
      const { cwd, hash } = session.snapshot(1);
      this.before.set(e.stream, { seq: e.seq - 1, cwd, hash });
    }
    if (e.type === 'floor') {
      // 只按明确的 human handback reason 归属；agent 的释放走 `released`，不在这里。
      const reason = typeof p['reason'] === 'string' ? p['reason'] : 'handback';
      if (p['type'] === 'handback' && HUMAN_HANDBACK_REASONS.has(reason)) {
        this.mark(e.stream);
      }
      return;
    }

    if (direct) this.mark(e.stream);
  }

  /** 同一任务可以多次交接。只注入新版本，落盘失败时下一轮仍能取到。 */
  async describe(terminals: TerminalManager, seen: InterventionNotice[]): Promise<string> {
    const notices = this.pending().filter(n => !seen.some(old =>
      old.terminalId === n.terminalId && old.version === n.version && old.closed === n.closed));
    for (const n of notices) {
      const session = terminals.get(n.terminalId);
      if (n.closed || !session || session.closed) {
        n.closed = true;
        continue;
      }
      const before = this.before.get(n.terminalId);
      const snap = await session.observe(1);
      if (session.closed) {
        n.closed = true;
        continue;
      }
      const events = before ? session.events.since(before.seq) : [];
      const facts = summarizeIntervention(events);
      n.facts = JSON.stringify({
        ...facts, state: snap.state, detected_by: snap.detectedBy,
        cwd: snap.cwd ?? null, previous_cwd: before?.cwd !== snap.cwd ? before?.cwd : undefined,
        screen_changed: before ? before.hash !== snap.hash : undefined,
        last_exit_code: facts.command_ends ? snap.exitCode ?? null : undefined,
        possibly_waiting: snap.state === 'running' && snap.waitingForInput,
        human_draft: session.humanDraft,
      });
    }
    seen.push(...notices);
    return formatInterventionPrompt('', notices).trim();
  }

  /** 取当前所有未通知的终端快照；closed 表示终端已关闭。 */
  pending(): InterventionNotice[] {
    const out: InterventionNotice[] = [];
    for (const [terminalId, s] of this.states) {
      const versionPending = s.version > s.notifiedVersion;
      const closePending = s.closed && !s.notifiedClosed;
      if (!versionPending && !closePending) continue;
      out.push({ terminalId, version: s.version, closed: s.closed });
    }
    return out.sort((a, b) => a.terminalId.localeCompare(b.terminalId));
  }

  /**
   * 本轮通知成功持久化后调用。
   * 只确认**本轮读取时的 version 快照**；期间新增的介入保留为 pending。
   */
  confirm(notices: InterventionNotice[]): void {
    for (const n of notices) {
      const s = this.states.get(n.terminalId);
      if (!s) continue;
      s.notifiedVersion = Math.max(s.notifiedVersion, n.version);
      if (n.closed) s.notifiedClosed = true;
      if (s.closed && s.notifiedClosed && s.version <= s.notifiedVersion) {
        this.states.delete(n.terminalId);
        this.closedDoneIds.add(n.terminalId);
      }
    }
  }

  private mark(terminalId: string): void {
    if (this.closedDoneIds.has(terminalId)) return;
    const closed = this.closedIds.has(terminalId);
    const s = this.states.get(terminalId) ?? {
      version: 0,
      notifiedVersion: 0,
      closed,
      notifiedClosed: false,
    };
    if (closed) s.closed = true;
    s.version += 1;
    this.states.set(terminalId, s);
  }

  private close(terminalId: string): void {
    this.before.delete(terminalId);
    this.closedIds.add(terminalId);
    const s = this.states.get(terminalId);
    if (!s) return;
    const pending = s.version > s.notifiedVersion || (s.closed && !s.notifiedClosed);
    if (!pending) {
      this.states.delete(terminalId);
      return;
    }
    s.closed = true;
  }
}

/** 命令边界可能来自原本就在运行的进程，不能归因为人提交了几条命令。 */
export function summarizeIntervention(events: TermEvent[]) {
  let input = false;
  let interrupt = false;
  let starts = 0;
  let ends = 0;
  for (const e of events) {
    const p = e.payload as Record<string, unknown> | undefined;
    if (e.type === 'osc') {
      if (p?.['kind'] === 'command_start') starts++;
      if (p?.['kind'] === 'command_end') ends++;
    } else if (p?.['src'] === 'human') {
      if (['write', 'submit', 'keys'].includes(e.type)) input = true;
      if (e.type === 'interrupt' || p['interrupt'] === true || p['key'] === 'ctrl+c') interrupt = true;
    }
  }
  return { human_input: input, interrupt_sent: interrupt, command_starts: starts, command_ends: ends };
}

export function formatInterventionPrompt(text: string, notices: InterventionNotice[]): string {
  if (notices.length === 0) return text;
  const blocks = notices.map((n) => {
    const lines = [
      '[Human Intervention]',
      '',
      `There has been human intervention on terminal ${n.terminalId}.`,
      'The terminal state may have changed.',
    ];
    if (n.facts) lines.push(n.facts);
    if (n.closed) lines.push('That terminal has been closed since then.');
    return lines.join('\n');
  });
  return `${blocks.join('\n\n')}\n\n${text}`;
}
