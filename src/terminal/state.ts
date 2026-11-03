/**
 * 会话状态机 + 两级「是否在等输入」判定。
 *
 * 第一级（准）：OSC 633/133 事件 → prompt / running / done，退出码与命令行都精确。
 * 第二级（兜底）：没有 shell integration 时（cmd.exe、老 shell），靠「静默 + 末行形态」猜。
 *
 * 注意两级描述的是不同的东西：
 *   - OSC 描述的是 **shell** 在干什么；
 *   - 启发式描述的是 **前台子进程** 是不是在等人（密码、[y/N]、REPL 提示符）。
 * 命令执行期间 shell 不会发事件，所以 running 状态下的「等输入」只能靠第二级。
 */

import type { Detection, OscEvent, SessionStateKind, SessionStatus } from './types.js';

const DEFAULT_IDLE_MS = 700;

/** 命令行提示符形态（限短行，避免把正常输出误判成提示符） */
const PROMPT_TAIL = /(?:[>$#%❯›»]|PS\s[^>]{0,80}>)\s*$/;
const CONFIRM = /(?:\[[yYnN]\/[yYnN]\]|\([yY]\/[nN]\)|\(yes\/no\)|\[[yY]\/[nN]\])\s*[?:：]?\s*$/i;
const PASSWORD = /(?:password|passphrase|passcode|密码|口令)\s*[:：]\s*$/i;
const PRESS_KEY = /(?:press any key|any key to continue|按任意键)/i;
const CHOICE = /(?:select|choose|请选择|请选择一项)\s*[:：]?\s*$/i;
/** 普通问句：`你的名字？` / `Continue?` —— 实测漏判（缺陷 #7） */
const QUESTION = /[?？]\s*$/;

export function lastNonEmptyLine(lines: string[]): string {
  for (let i = lines.length - 1; i >= 0; i--) {
    const l = lines[i]!;
    if (l.trim() !== '') return l;
  }
  return '';
}

/**
 * 进程级「是否在等输入」。
 * @param tailLines 屏幕尾部若干行
 * @param idleMs    已经静默多久
 */
export function inferWaitingForInput(tailLines: string[], idleMs: number): boolean {
  if (idleMs < DEFAULT_IDLE_MS) return false;
  const last = lastNonEmptyLine(tailLines);
  if (!last) return false;

  if (CONFIRM.test(last) || PASSWORD.test(last) || PRESS_KEY.test(last) || CHOICE.test(last)) {
    return true;
  }
  // 提示符形态：要求是短行，避免把一长段输出行尾的 '>' 误判
  if (last.length <= 120 && PROMPT_TAIL.test(last)) return true;
  // 普通问句（`你的名字？` / `Continue?`）：短行 + 以问号结尾 + 已静默
  if (last.length <= 120 && QUESTION.test(last)) return true;
  return false;
}

export class SessionStateMachine {
  private state: SessionStateKind = 'starting';
  private cwd?: string;
  private command?: string;
  private exitCode?: number;
  private detectedBy: Detection = 'heuristic';
  private changedAt = Date.now();
  private shellWaiting = false;

  /** 吃一个 OSC 事件。 */
  apply(ev: OscEvent, now = Date.now()): void {
    this.detectedBy = 'osc';
    switch (ev.kind) {
      case 'prompt_start':
        this.transition('prompt', now);
        this.shellWaiting = false;
        break;
      case 'prompt_end':
        this.transition('prompt', now);
        this.shellWaiting = true;
        break;
      case 'command_line':
        if (ev.command !== undefined) this.command = ev.command;
        break;
      case 'command_start':
        this.transition('running', now);
        this.shellWaiting = false;
        this.exitCode = undefined;
        break;
      case 'command_end':
        this.exitCode = ev.exitCode;
        this.transition('done', now);
        this.shellWaiting = false;
        break;
      case 'cwd':
        if (ev.cwd !== undefined) this.cwd = ev.cwd;
        if (ev.key === 'Cwd' && ev.value !== undefined) this.cwd = ev.value;
        break;
      case 'property':
        if (ev.key === 'Cwd' && ev.value !== undefined) this.cwd = ev.value;
        break;
      case 'mark':
        break;
    }
  }

  /** 进程退出。 */
  markExited(now = Date.now()): void {
    this.transition('exited', now);
    this.shellWaiting = false;
  }

  /**
   * 没有 shell integration 时，由提交动作告知状态机「开始执行一条命令」。
   * 有 OSC 时忽略（事件会自己驱动，避免打架）。
   */
  noteSubmit(command: string, now = Date.now()): void {
    if (this.detectedBy === 'osc') return;
    this.command = command;
    this.exitCode = undefined;
    this.transition('running', now);
    this.shellWaiting = false;
  }

  /** 首次从启发式升到 osc 时，把 detectedBy 定住为 osc。 */
  private transition(next: SessionStateKind, now: number): void {
    if (this.state === next) return;
    this.state = next;
    this.changedAt = now;
  }

  /** 当前状态的原始信息（不含等待输入的推测）。 */
  peek(): { state: SessionStateKind; shellWaiting: boolean; command?: string; exitCode?: number; cwd?: string; detectedBy: Detection; stateAgeMs: number } {
    return {
      state: this.state,
      shellWaiting: this.shellWaiting,
      command: this.command,
      exitCode: this.exitCode,
      cwd: this.cwd,
      detectedBy: this.detectedBy,
      stateAgeMs: Date.now() - this.changedAt,
    };
  }

  /**
   * 产出对外状态。
   * @param tailLines 当前屏幕尾部
   * @param idleMs    距上次输出的静默时长
   */
  status(tailLines: string[], idleMs: number, now = Date.now()): SessionStatus {
    const waiting =
      this.state === 'running' || this.state === 'starting'
        ? inferWaitingForInput(tailLines, idleMs)
        : this.shellWaiting || inferWaitingForInput(tailLines, idleMs);

    const s: SessionStatus = {
      state: this.effectiveState(tailLines, idleMs),
      waitingForInput: waiting,
      detectedBy: this.detectedBy,
      stateAgeMs: now - this.changedAt,
    };
    if (this.cwd !== undefined) s.cwd = this.cwd;
    if (this.command !== undefined) s.command = this.command;
    if (this.exitCode !== undefined) s.exitCode = this.exitCode;
    return s;
  }

  /**
   * 启发式模式下，用「安静 + 末行形态」补出状态：
   *  - 刚起来但屏幕已有内容且安静 → 认为已经到 prompt
   *  - 命令跑完回到 shell 提示符 → 从 running 回落到 prompt
   */
  private effectiveState(tailLines: string[], idleMs: number): SessionStateKind {
    if (this.detectedBy === 'osc') return this.state;
    if (this.state === 'exited') return 'exited';

    const last = lastNonEmptyLine(tailLines);
    const looksLikeShellPrompt = last !== '' && last.length <= 120 && PROMPT_TAIL.test(last);

    if (this.state === 'starting') {
      return last !== '' && idleMs >= DEFAULT_IDLE_MS ? 'prompt' : this.state;
    }
    if (this.state === 'running' && idleMs >= DEFAULT_IDLE_MS && looksLikeShellPrompt) {
      return 'prompt';
    }
    return this.state;
  }
}
