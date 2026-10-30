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
 */

import { TerminalSession } from './session.js';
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

export type ManagerEventType = 'created' | 'closed';
export interface ManagerEvent {
  type: ManagerEventType;
  id: string;
  name?: string;
}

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
}

export class TerminalManager {
  private readonly sessions = new Map<string, TerminalSession>();
  private readonly nameToId = new Map<string, string>();
  private defaultSession: TerminalSession | null = null;
  private readonly listeners = new Set<(e: ManagerEvent) => void>();
  private readonly opts: ManagerOptions;

  constructor(opts: ManagerOptions = {}) {
    this.opts = opts;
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

    const session = await TerminalSession.start(spec, o.name ? { name: o.name } : {});
    this.sessions.set(session.id, session);
    if (o.name) this.nameToId.set(o.name, session.id);

    // 会话退出后自动摘除，避免管理器里堆死会话
    session.on((e) => {
      if (e.type !== 'exit') return;
      if (this.sessions.get(session.id) === session) this.sessions.delete(session.id);
      if (this.defaultSession === session) this.defaultSession = null;
      if (o.name && this.nameToId.get(o.name) === session.id) this.nameToId.delete(o.name);
      this.emit({ type: 'closed', id: session.id, ...(o.name ? { name: o.name } : {}) });
    });

    this.emit({ type: 'created', id: session.id, ...(o.name ? { name: o.name } : {}) });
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
    this.emit({ type: 'closed', id: s.id });
    return true;
  }

  async killAll(): Promise<void> {
    for (const id of [...this.sessions.keys()]) await this.kill(id);
    this.sessions.clear();
    this.nameToId.clear();
    this.defaultSession = null;
  }

  // ───────────────────────── 事件 ─────────────────────────

  on(fn: (e: ManagerEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(e: ManagerEvent): void {
    for (const fn of this.listeners) {
      try {
        fn(e);
      } catch {
        /* 监听器异常不影响管理器 */
      }
    }
  }
}
