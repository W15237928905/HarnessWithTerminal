/**
 * TerminalManager：终端的生命周期管理者。
 *
 * 这是「解耦」的落点——Agent 手里只有这个管理器，**拿不到 PTY 句柄，也拿不到 pid**。
 * 终端是可以被创建、使用、销毁的资源，Agent 只是它的使用者之一（另一个人也是使用者）。
 *
 * 设计要点（见 docs/08）：
 *  - 默认会话懒创建、跨调用保持（cwd / env 不丢）；这是相对 pi 的实质优势。
 *  - `bash` 不指定终端时用默认会话；显式 'new' 才新开。
 *  - 人可以重度使用也可以轻度使用，所以终端必须能比一个 Agent 回合活得更久。
 *
 * 事件（T1）：
 *  - `manager.events` 记录 session_created / session_closed；
 *  - `watch(fn)` 给出「管理器事件 + 所有会话事件」的合并实时流，供 CLI 与控制权使用。
 */

import { TerminalSession } from './session.js';
import { EventLog, dirSink, type TermEvent } from './events.js';
import type { SessionStateKind, ShellSpec } from './types.js';

export interface TerminalInfo {
  id: string;
  name?: string;
  state: SessionStateKind;
  command?: string;
  cwd?: string;
  createdAt: number;
  isDefault: boolean;
  detectedBy: 'osc' | 'heuristic';
}

export type ManagerEventType = 'session_created' | 'session_closed';

export interface CreateOptions {
  name?: string;
  cwd?: string;
  cols?: number;
  rows?: number;
  shell?: string;
  /** 是否注入 shell integration（默认继承管理器设置） */
  shellIntegration?: boolean;
}

export interface ManagerOptions {
  cols?: number;
  rows?: number;
  cwd?: string;
  shellIntegration?: boolean;
  /**
   * 事件落盘目录：每个流写一个 `<stream>.jsonl`（`__manager__` 也写）。
   * 主要是为了让 `npm run term -- --events` 能 dump 出可回放的事件流。
   */
  eventDir?: string;
  /**
   * 每当创建一个会话后调用一次。harness 用它给**所有**会话装上策略钩子
   * （否则 `terminal create` 出来的新终端会绕过 policy）。
   */
  onCreate?: (session: TerminalSession) => void;
}

export class TerminalManager {
  /** 管理器自身的事件流（只含 session_created / session_closed） */
  readonly events: EventLog;
  private readonly sessions = new Map<string, TerminalSession>();
  private readonly nameToId = new Map<string, string>();
  private defaultSession: TerminalSession | null = null;
  private readonly watchers = new Set<(e: TermEvent) => void>();
  private readonly opts: ManagerOptions;

  constructor(opts: ManagerOptions = {}) {
    this.opts = opts;
    this.events = new EventLog({
      stream: '__manager__',
      ...(opts.eventDir !== undefined ? { sinks: [dirSink(opts.eventDir)] } : {}),
    });
  }

  // ───────────────────────── 生命周期 ─────────────────────────

  async create(o: CreateOptions = {}): Promise<TerminalSession> {
    if (o.name) {
      const existing = this.nameToId.get(o.name);
      if (existing && this.sessions.has(existing)) {
        throw new Error(`终端名已存在：${o.name}（id=${existing}）`);
      }
    }

    const cols = o.cols ?? this.opts.cols ?? 120;
    const rows = o.rows ?? this.opts.rows ?? 30;
    const cwd = o.cwd ?? this.opts.cwd;
    const si = o.shellIntegration ?? this.opts.shellIntegration;

    const spec: ShellSpec = { cols, rows };
    if (cwd !== undefined) spec.cwd = cwd;
    if (o.shell !== undefined) spec.file = o.shell;
    if (si !== undefined) spec.shellIntegration = si;

    const sinks = this.opts.eventDir !== undefined ? [dirSink(this.opts.eventDir)] : [];
    const session = await TerminalSession.start(spec, {
      ...(o.name !== undefined ? { name: o.name } : {}),
      ...(sinks.length > 0 ? { eventSinks: sinks } : {}),
    });

    this.sessions.set(session.id, session);
    if (o.name) this.nameToId.set(o.name, session.id);

    // 让 harness 给这个会话装配策略（所有会话都要，不能只在默认会话上装）
    try {
      this.opts.onCreate?.(session);
    } catch {
      /* 装配失败不影响会话本身 */
    }

    // 会话事件 → 合并流
    session.events.on((e) => this.broadcast(e));

    // 会话退出后自动摘除，避免管理器里堆死会话
    session.events.on((e) => {
      if (e.type !== 'exit') return;
      // kill() 会先摘除再 dispose，所以这里只在「自然退出、仍被跟踪」时才发 closed
      const wasTracked = this.sessions.get(session.id) === session;
      if (!wasTracked) return;
      this.sessions.delete(session.id);
      if (this.defaultSession === session) this.defaultSession = null;
      if (o.name && this.nameToId.get(o.name) === session.id) this.nameToId.delete(o.name);
      this.emit('session_closed', { id: session.id, ...(o.name ? { name: o.name } : {}) });
    });

    this.emit('session_created', { id: session.id, ...(o.name ? { name: o.name } : {}) });
    return session;
  }

  /** 默认会话：懒创建，跨调用保持。 */
  async default(): Promise<TerminalSession> {
    if (this.defaultSession && this.sessions.has(this.defaultSession.id)) return this.defaultSession;
    const s = await this.create({ name: '__default__' });
    this.defaultSession = s;
    return s;
  }

  /** 只读：如果默认会话已存在就返回，不创建。 */
  peekDefault(): TerminalSession | null {
    return this.defaultSession && this.sessions.has(this.defaultSession.id) ? this.defaultSession : null;
  }

  get(id: string): TerminalSession | undefined {
    const direct = this.sessions.get(id);
    if (direct) return direct;
    const byName = this.nameToId.get(id);
    return byName ? this.sessions.get(byName) : undefined;
  }

  list(): TerminalInfo[] {
    return [...this.sessions.values()].map((s) => s.info(this.defaultSession === s));
  }

  /**
   * 把宿主窗口尺寸同步给所有终端。
   *
   * ConPTY 的退格/擦除是按**终端自身列数**发序列的；如果 PTY 固定 120 列而宿主窗口是 90 列，
   * 就会出现「退格删不干净 / 残影」这类错位。CLI 必须在启动与窗口 resize 时调用它。
   *
   * ⚠️ ConPTY 即使 resize 到**相同尺寸也会整屏重绘**（输出 `ESC[H` + 提示符），
   * 这段重绘会覆盖我们刚打印的横幅（缺陷 #9）。所以这里只在尺寸真的变化时才 resize，
   * 并返回「是否发生了变化」供调用方决定要不要等重绘落地。
   */
  resizeAll(cols: number, rows: number): boolean {
    let changed = false;
    for (const s of this.sessions.values()) {
      if (s.cols === cols && s.rows === rows) continue;
      s.resize(cols, rows);
      changed = true;
    }
    return changed;
  }

  get size(): number {
    return this.sessions.size;
  }

  async kill(id: string): Promise<boolean> {
    const s = this.get(id);
    if (!s) return false;
    this.sessions.delete(s.id);
    if (this.defaultSession === s) this.defaultSession = null;
    for (const [name, sid] of this.nameToId) if (sid === s.id) this.nameToId.delete(name);
    await s.disposeAsync();
    this.emit('session_closed', { id: s.id });
    return true;
  }

  async killAll(): Promise<void> {
    for (const id of [...this.sessions.keys()]) await this.kill(id);
    this.sessions.clear();
    this.nameToId.clear();
    this.defaultSession = null;
  }

  // ───────────────────────── 事件 ─────────────────────────

  /** 订阅管理器事件（不含会话内部事件）。 */
  on(fn: (e: TermEvent) => void): () => void {
    return this.events.on(fn);
  }

  /**
   * 订阅合并流：管理器事件 + 所有现存与将来会话的事件。
   * CLI 用它来一边打印、一边把「人接管过」写进上下文。
   */
  watch(fn: (e: TermEvent) => void): () => void {
    this.watchers.add(fn);
    return () => this.watchers.delete(fn);
  }

  private broadcast(e: TermEvent): void {
    for (const fn of this.watchers) {
      try {
        fn(e);
      } catch {
        /* 监听器异常不影响管理器 */
      }
    }
  }

  private emit(type: 'session_created' | 'session_closed', payload: unknown): void {
    const e = this.events.emit(type, payload);
    this.broadcast(e);
  }
}
