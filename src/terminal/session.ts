/**
 * TerminalSession：终端层对外的门面。
 *
 * 组合 pty + screen + osc + state，向上只暴露「状态 / 读写 / 等待」。
 * 这一层不认识 LLM。（控制权与拦截钩子在后续步骤加，见 docs/05）
 */

import { OscScanner } from './osc.js';
import { PtyProcess, resolveShell, type ResolvedShell } from './pty.js';
import { ScreenModel } from './screen.js';
import { SessionStateMachine, inferWaitingForInput } from './state.js';
import type {
  Origin,
  OscEvent,
  SessionStatus,
  ShellSpec,
  Snapshot,
} from './types.js';
import type { TerminalInfo } from './manager.js';
import { EventLog, type TermEvent, type TermEventType } from './events.js';
import { FloorControl } from './floor.js';

export interface ReadOptions {
  /** 等待条件；默认 'quiet' */
  until?: 'quiet' | 'prompt' | 'exit' | RegExp;
  /** 多久没新数据算「安静」 */
  idleMs?: number;
  /** 最长等待 */
  maxWaitMs?: number;
  /** 快照里返回多少尾部行 */
  tailLines?: number;
  /** 以这个时间点之后的数据算「新输出」（默认本次 read 开始时间） */
  since?: number;
}

/** 兼容旧名：会话事件就是事件流里的一条。 */
export type SessionEventType = TermEventType;
export type SessionEvent = TermEvent;

export interface SessionMeta {
  name?: string;
  /** 事件落盘回调（例如 `fileSink(path)`），可多个 */
  eventSinks?: Array<(e: TermEvent) => void>;
}

// ───────────────────────── 提交与控制权（T3） ─────────────────────────

export type SubmitHookDecision =
  | { action: 'allow' }
  | { action: 'block'; reason: string }
  | { action: 'rewrite'; text: string };

export interface SubmitHookRequest {
  src: Origin;
  text: string;
  terminalId: string;
  status: SessionStatus;
}

/**
 * harness 注入的策略钩子。
 * 终端只提供「提交前有个切口」，**是否拦截、按什么规则拦、要不要改写，全在 harness**。
 */
export type BeforeSubmit = (
  req: SubmitHookRequest,
) => SubmitHookDecision | Promise<SubmitHookDecision>;

export type SubmitResult =
  | { status: 'submitted'; text: string; edited: boolean }
  | { status: 'blocked'; reason: string };

let sessionCounter = 0;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class TerminalSession {
  readonly id: string;
  readonly shell: ResolvedShell;
  readonly createdAt = Date.now();
  /** 可选的人类可读名字，由 TerminalManager 设置 */
  name?: string;
  /** 该会话的事件流（T1）：一切状态变化都在这里留下 seq */
  readonly events: EventLog;
  /** 控制权机制（T2）：谁在写这个终端 */
  readonly floor: FloorControl;
  /** 提交前策略钩子（T3），由 harness 注入 */
  private beforeSubmit: BeforeSubmit | undefined;
  /** agent 申请控制权时的租约时长（由 policy 按模式设置，未设置则用默认） */
  private leaseMsOverride: number | undefined;
  private readonly proc: PtyProcess;
  private readonly screen: ScreenModel;
  private readonly osc = new OscScanner();
  private readonly state = new SessionStateMachine();
  private lastDataAt = Date.now();
  private disposed = false;

  private constructor(shell: ResolvedShell, spec: ShellSpec, meta: SessionMeta = {}) {
    this.id = `s_${Date.now().toString(36)}_${++sessionCounter}`;
    this.shell = shell;
    this.events = new EventLog({
      stream: this.id,
      ...(meta.eventSinks !== undefined ? { sinks: meta.eventSinks } : {}),
    });
    this.floor = new FloorControl({ onEvent: (e) => this.emit('floor', e) });
    this.screen = new ScreenModel({
      cols: spec.cols ?? 120,
      rows: spec.rows ?? 30,
    });
    this.proc = new PtyProcess(shell, spec);

    this.proc.onData((chunk) => {
      this.lastDataAt = Date.now();
      this.screen.write(chunk);
      const parsed = this.osc.feed(chunk);
      const prevState = this.state.peek().state;
      for (const ev of parsed) this.state.apply(ev);

      this.emit('data', { bytes: chunk.length });
      for (const ev of parsed) this.emit('osc', ev);

      const next = this.state.peek();
      if (next.state !== prevState) this.emit('state', next, this.screen.hash());
    });

    this.proc.onExit((info) => {
      this.state.markExited();
      this.emit('exit', info);
    });
  }

  /**
   * 订阅**原始输出字节**（不经过屏幕模型）。
   *
   * 用途：接管（passthrough）时把 PTY 输出原样写到 stdout，让宿主终端去渲染。
   * 这是「不重写终端」的关键——渲染交给 Windows Terminal / iTerm 自己。
   */
  onData(fn: (chunk: string) => void): () => void {
    return this.proc.onData(fn);
  }

  static async start(shell: ShellSpec = {}, meta: SessionMeta = {}): Promise<TerminalSession> {
    const resolved = resolveShell(shell);
    const s = new TerminalSession(resolved, shell, meta);
    if (meta.name !== undefined) s.name = meta.name;
    await s.waitForSettled(1500);
    return s;
  }

  /** 供 TerminalManager 汇总的只读信息。 */
  info(isDefault = false): TerminalInfo {
    const st = this.status();
    const info: TerminalInfo = {
      id: this.id,
      state: st.state,
      createdAt: this.createdAt,
      isDefault,
      detectedBy: st.detectedBy,
    };
    if (this.name !== undefined) info.name = this.name;
    if (st.command !== undefined) info.command = st.command;
    if (st.cwd !== undefined) info.cwd = st.cwd;
    return info;
  }

  // ───────────────────────── 事件 ─────────────────────────

  on(fn: (e: SessionEvent) => void): () => void {
    return this.events.on(fn);
  }

  private emit(type: TermEventType, payload?: unknown, screenHash?: string): void {
    this.events.emit(type, payload, screenHash);
  }

  // ───────────────────────── 读 ─────────────────────────

  get idleMs(): number {
    return Date.now() - this.lastDataAt;
  }

  status(): SessionStatus {
    this.floor.tick();
    const tail = this.screen.tail(8);
    return this.state.status(tail, this.idleMs);
  }

  snapshot(tailLines = 200): Snapshot {
    const st = this.status();
    const lines = this.screen.tail(tailLines);
    const cur = this.screen.cursor();
    return {
      ...st,
      hash: this.screen.hash(),
      lines,
      text: lines.join('\n'),
      cursor: cur,
      at: Date.now(),
    };
  }

  /**
   * 等待某个条件成立后返回快照。
   * 条件按优先级：正则匹配屏幕 / prompt 就绪 / 进程退出 / 安静 idleMs / 超时。
   *
   * 注意「安静」的判定要求 **开始 read 之后确实有新输出**，否则命令还没开始输出
   * 就会因为之前的 idle 而立刻返回。
   */
  async read(opts: ReadOptions = {}): Promise<Snapshot> {
    const until = opts.until ?? 'quiet';
    const idleMs = opts.idleMs ?? 700;
    const maxWaitMs = opts.maxWaitMs ?? 30_000;
    const tailLines = opts.tailLines ?? 200;
    const deadline = Date.now() + maxWaitMs;
    const startedAt = opts.since ?? Date.now();
    const sawNewOutput = (): boolean => this.lastDataAt > startedAt;

    for (;;) {
      await this.screen.drain();
      if (this.proc.isExited) break;

      const st = this.status();
      const tail = this.screen.tail(60);
      const text = tail.join('\n');
      const quiet = sawNewOutput() && this.idleMs >= idleMs;

      let done = false;
      switch (until) {
        case 'exit':
          done = false;
          break;
        case 'prompt':
          done = st.state === 'prompt' && quiet;
          break;
        case 'quiet':
          done = quiet;
          break;
        default:
          done = until.test(text) && quiet;
          break;
      }
      if (done) break;
      if (Date.now() > deadline) break;

      await sleep(50);
    }

    await this.screen.drain();
    return this.snapshot(tailLines);
  }

  // ───────────────────────── 写 ─────────────────────────

  /**
   * 写入但不回车。
   * 人写入时会**自动抢占**控制权（T3）——「人动键盘」在语义上就等于接管。
   */
  write(src: Origin, text: string): void {
    if (this.disposed) return;
    if (src === 'human') this.floor.preempt('human-input');
    this.proc.write(text);
    this.emit('write', { src, text });
  }

  /**
   * 写入 + 回车（T3 接线完成）：
   *  1. agent 提交前自动申请控制权，拿不到就 blocked；
   *  2. 再过 `BeforeSubmit` 钩子（harness 的策略在这里插入），可 allow / block / rewrite；
   *  3. 人提交时自动抢占，且**不经过钩子**（人是最终权威）。
   */
  async submit(src: Origin, text: string): Promise<SubmitResult> {
    if (this.disposed) return { status: 'blocked', reason: 'disposed' };

    if (src === 'human') {
      this.floor.preempt('human-input');
      this.writeAndSubmit(src, text);
      return { status: 'submitted', text, edited: false };
    }

    const granted = this.floor.request({
      reason: 'submit',
      ...(this.leaseMsOverride !== undefined ? { leaseMs: this.leaseMsOverride } : {}),
    });
    if (!granted.granted) {
      const reason = `floor:${granted.reason ?? 'denied'}`;
      this.emit('guard', { action: 'block', reason, src, text });
      return { status: 'blocked', reason };
    }
    // 钩子可能 await；期间人可能抢占/释放/租约过期。记录本次授权的 lease id，
    // 返回后必须确认「仍是同一个租约」，仅看 owner==='agent' 不够（可能已被新租约接管）。
    const leaseId = granted.lease?.id;
    // 申请到了但最终没写：把租约交还，别让 agent 白占着终端
    const releaseIfUnused = (): void => {
      if (granted.lease) this.floor.release(granted.lease.id);
    };

    let finalText = text;
    let edited = false;
    if (this.beforeSubmit) {
      let decision: SubmitHookDecision;
      try {
        decision = await this.beforeSubmit({
          src,
          text,
          terminalId: this.id,
          status: this.status(),
        });
      } catch (e) {
        const reason = `hook-error: ${e instanceof Error ? e.message : String(e)}`;
        this.emit('guard', { action: 'block', reason, src, text });
        releaseIfUnused();
        return { status: 'blocked', reason };
      }
      if (decision.action === 'block') {
        this.emit('guard', { action: 'block', reason: decision.reason, src, text });
        releaseIfUnused();
        return { status: 'blocked', reason: decision.reason };
      }
      if (decision.action === 'rewrite') {
        finalText = decision.text;
        edited = true;
        this.emit('guard', { action: 'rewrite', from: text, to: finalText, src });
      }
    }

    // 异步钩子返回后，确认控制权仍在本次授权手里；否则绝不提交。
    const stillOwns =
      this.floor.owner === 'agent' &&
      this.floor.lease !== null &&
      this.floor.lease.id === leaseId;
    if (!stillOwns) {
      const reason = 'floor:lost-during-hook';
      this.emit('guard', { action: 'block', reason, src, text: finalText });
      return { status: 'blocked', reason };
    }

    this.writeAndSubmit(src, finalText);
    return { status: 'submitted', text: finalText, edited };
  }

  /** 安装 / 移除提交前策略钩子。 */
  setBeforeSubmit(hook: BeforeSubmit | undefined): void {
    this.beforeSubmit = hook;
  }

  /** 设置 agent 申请控制权时的租约时长（policy 按模式调用）。 */
  setLeaseMs(ms: number | undefined): void {
    this.leaseMsOverride = ms;
  }

  /** 真正的写入 + 回车 + 状态事件（内部）。 */
  private writeAndSubmit(src: Origin, text: string): void {
    const prevState = this.state.peek().state;
    this.state.noteSubmit(text);
    this.proc.write(`${text}\r`);
    this.emit('submit', { src, text });
    if (this.state.peek().state !== prevState) {
      this.emit('state', this.state.peek(), this.screen.hash());
    }
  }

  /** 发送原始键序列，例如 '\x03'（Ctrl-C）、'\x1b[A'（上箭头）。 */
  keys(src: Origin, seq: string): void {
    if (this.disposed) return;
    this.proc.write(seq);
    const label = seq === '\x03' ? 'ctrl+c' : seq === '\x04' ? 'ctrl+d' : JSON.stringify(seq);
    this.emit('keys', { src, key: label });
  }

  resize(cols: number, rows: number): void {
    // 尺寸没变就不碰 PTY：ConPTY 相同尺寸也会整屏重绘，会覆盖 CLI 刚打印的横幅（缺陷 #9）
    if (this.screen.cols === cols && this.screen.rows === rows) return;
    this.screen.resize(cols, rows);
    this.proc.resize(cols, rows);
  }

  /** 当前终端列数（应等于宿主窗口列数） */
  get cols(): number {
    return this.screen.cols;
  }

  /** 当前终端行数（应等于宿主窗口行数） */
  get rows(): number {
    return this.screen.rows;
  }

  /**
   * 屏幕模型记录的光标位置（0 基）。
   * 接管时用它把宿主光标对齐到 PTY 认为的位置——PTY 用绝对行号重绘，
   * 坐标不一致就会出现「退格跳行 / 虚影」（缺陷 #10）。
   */
  cursor(): { x: number; y: number } {
    return this.screen.cursor();
  }

  interrupt(src: Origin): void {
    if (this.disposed) return;
    this.proc.interrupt();
    this.emit('interrupt', { src, signal: 'SIGINT' });
  }

  // ───────────────────────── 工具 ─────────────────────────

  /** 等到屏幕安静下来（不做语义判断），用于启动阶段。 */
  private waitForSettled(maxWaitMs = 1500): Promise<void> {
    return new Promise((resolve) => {
      const deadline = Date.now() + maxWaitMs;
      const tick = setInterval(() => {
        if (this.idleMs >= 300 || Date.now() > deadline) {
          clearInterval(tick);
          resolve();
        }
      }, 50);
    });
  }

  /**
   * 跑一条命令并等它安静。
   * 被拦截时**不执行**，直接返回 blocked（调用方负责把原因回给模型）。
   */
  async run(
    command: string,
    opts: ReadOptions = {},
  ): Promise<{ submit: SubmitResult; snapshot: Snapshot }> {
    return this.submitAndRead('agent', command, opts);
  }

  /**
   * 提交并读取结果。
   *
   * 关键：`since` 在 submit **之前**取。否则极快的命令（`echo`）可能在 read 开始前
   * 就输出完了，`sawNewOutput()` 永远为 false，于是白白等满 maxWaitMs。
   */
  async submitAndRead(
    src: Origin,
    text: string,
    opts: ReadOptions = {},
  ): Promise<{ submit: SubmitResult; snapshot: Snapshot }> {
    const since = Date.now();
    const submit = await this.submit(src, text);
    if (submit.status === 'blocked') {
      return { submit, snapshot: this.snapshot(opts.tailLines ?? 60) };
    }
    return { submit, snapshot: await this.read({ until: 'quiet', ...opts, since }) };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    void this.shutdown();
  }

  /** 异步版本：先让 shell 体面退出，再兜底 kill。管理器用它来保证顺序。 */
  async disposeAsync(): Promise<void> {
    if (this.disposed) return;
    this.disposed = true;
    await this.shutdown();
  }

  /**
   * 优雅关闭。
   *
   * 背景：Windows 上直接 `kill()` 会触发 node-pty 的 conpty_console_list_agent，
   * 而它在某些情况下抛 `AttachConsole failed`（已知问题，往 stderr 喷一串堆栈）。
   * 规避办法：当 shell 处于 prompt（空闲）状态时，先写 `exit` 让它自己退出，
   * 这样根本走不到 kill 那条路。命令运行中则不注入字符，直接 kill。
   */
  private async shutdown(): Promise<void> {
    try {
      if (!this.proc.isExited) {
        const st = this.state.status(this.screen.tail(4), this.idleMs);
        // 只在 shell 空闲（prompt / 刚启动）时注入 `exit`：此时不会把字符误送进子进程
        if (st.state === 'prompt' || st.state === 'starting') {
          this.proc.write('exit\r');
          const deadline = Date.now() + 2000;
          while (!this.proc.isExited && Date.now() < deadline) {
            await sleep(40);
          }
        }
      }
    } catch {
      /* 状态查询失败就直接走 kill */
    }
    // 只在 shell 没能自己退出时才 kill（kill 会触发 node-pty 的 conpty 控制台枚举，
    // 在 Windows 上可能往 stderr 喷 AttachConsole failed）
    if (!this.proc.isExited) this.proc.kill();
  }
}
