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
import { baseEnvSnapshot, composeEnv, loadEnvFile } from './env.js';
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
  /** L0–L2 合并后的环境指纹（8 位十六进制；只反映 PATH 与关键变量存在性，不含任何值） */
  envFingerprint?: string;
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
  /** L2：这个终端专属的变量（覆盖 L0/L1） */
  env?: Record<string, string>;
  /** L1：`.harness/env.json` 里声明的命名 profile */
  profile?: string;
  /** 创建后用人的身份重放一次（`source .venv/bin/activate` / `nvm use 20`） */
  setup?: string;
}

export interface ManagerOptions {
  cols?: number;
  rows?: number;
  cwd?: string;
  shellIntegration?: boolean;
  /** 允许把「名字像密钥」的进程变量继承进终端（默认 false，见 docs/11 §7） */
  allowSecret?: boolean;
  /** 非致命警告（env profile 找不到、setup 失败等） */
  onWarn?: (message: string) => void;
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
  /** L0：构造时对 `process.env` 取一次快照（排除密钥类变量） */
  private readonly l0Env: Record<string, string>;
  /** id → 环境指纹（只给人看，给模型的是指纹不是值） */
  private readonly envFingerprints = new Map<string, string>();
  /**
   * id → 创建时实际使用的 cwd。
   *
   * 为什么需要它：`status().cwd` 来自 OSC 633;P 的**异步**上报，刚 spawn 完往往是空的。
   * 于是 `terminal create` 的返回值里 `cwd=` 会时有时无（M2 手工测试 D1/D3 复现）。
   * 这里记住「我们让它在哪启动」，`info()` 在没有 OSC cwd 时回退到这个值。
   */
  private readonly initialCwds = new Map<string, string>();

  constructor(opts: ManagerOptions = {}) {
    this.opts = opts;
    this.l0Env = baseEnvSnapshot(process.env, { allowSecret: opts.allowSecret === true });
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

    // env 是「启动参数」，不是「运行状态」：L0 快照 ← L1(defaultEnv) ← L1(profile) ← L2(显式)。
    // 每次 create 都重读 `.harness/env.json`，这样改完 profile 不用重启（成本只有一次小文件读）。
    const workspace = this.opts.cwd ?? process.cwd();
    const envFile = loadEnvFile(workspace);
    for (const w of envFile.warnings) this.opts.onWarn?.(`env: ${w}`);
    const composed = composeEnv({
      base: this.l0Env,
      file: envFile.data,
      ...(o.profile !== undefined ? { profile: o.profile } : {}),
      ...(o.env !== undefined ? { overrides: o.env } : {}),
    });
    for (const w of composed.warnings) this.opts.onWarn?.(`env: ${w}`);

    const cols = o.cols ?? this.opts.cols ?? 120;
    const rows = o.rows ?? this.opts.rows ?? 30;
    // cwd 默认**继承默认终端当前目录**（docs/11 §3）：agent 先 `cd app` 再 create，新终端就该在 app。
    const cwd = o.cwd ?? this.defaultSession?.status().cwd ?? this.opts.cwd;
    const si = o.shellIntegration ?? this.opts.shellIntegration;

    const spec: ShellSpec = { cols, rows, env: composed.env };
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
    this.envFingerprints.set(session.id, composed.fingerprint);
    this.initialCwds.set(session.id, cwd ?? process.cwd());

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
      this.envFingerprints.delete(session.id);
      this.initialCwds.delete(session.id);
      if (this.defaultSession === session) this.defaultSession = null;
      if (o.name && this.nameToId.get(o.name) === session.id) this.nameToId.delete(o.name);
      this.emit('session_closed', { id: session.id, ...(o.name ? { name: o.name } : {}) });
    });

    // setup：以**人的身份**重放（它来自配置，不是 agent 的动作，不该被 policy 拦），
    // 跑完把控制权交还 agent，否则这个终端从创建起就归 human 了。
    // 来源二选一：profile 里的 setup，或 create 时显式传的 setup（显式优先）。
    const setup = o.setup ?? composed.setup;
    if (setup !== undefined) await this.runSetup(session, setup);

    this.emit('session_created', { id: session.id, ...(o.name ? { name: o.name } : {}) });
    return session;
  }

  /** 创建后重放一次 setup 命令；失败不抛（终端仍可用），但一定让人看见。 */
  private async runSetup(session: TerminalSession, setup: string): Promise<void> {
    try {
      const res = await session.submitAndRead('human', setup, { maxWaitMs: 30_000 });
      session.floor.handback('setup');
      if (res.submit.status !== 'submitted') {
        this.opts.onWarn?.(`setup 未能提交（${setup}）：${res.submit.reason}`);
        return;
      }
      const exit = res.snapshot.exitCode;
      if (exit !== undefined && exit !== 0) {
        this.opts.onWarn?.(`setup 执行失败（${setup}）：exit=${exit}`);
      }
    } catch (e) {
      this.opts.onWarn?.(`setup 出错（${setup}）：${e instanceof Error ? e.message : String(e)}`);
    }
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
    return [...this.sessions.values()].map((s) => {
      const info = s.info(this.defaultSession === s);
      const fingerprint = this.envFingerprints.get(s.id);
      // OSC 还没报 cwd 时回退到「创建时实际用的 cwd」，避免返回值时有时无
      const cwd = info.cwd ?? this.initialCwds.get(s.id);
      return {
        ...info,
        ...(cwd !== undefined ? { cwd } : {}),
        ...(fingerprint !== undefined ? { envFingerprint: fingerprint } : {}),
      };
    });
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
    this.envFingerprints.delete(s.id);
    this.initialCwds.delete(s.id);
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
    this.envFingerprints.clear();
    this.initialCwds.clear();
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
