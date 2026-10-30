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

export interface ReadOptions {
  /** 等待条件；默认 'quiet' */
  until?: 'quiet' | 'prompt' | 'exit' | RegExp;
  /** 多久没新数据算「安静」 */
  idleMs?: number;
  /** 最长等待 */
  maxWaitMs?: number;
  /** 快照里返回多少尾部行 */
  tailLines?: number;
}

export type SessionEventType =
  | 'data'
  | 'osc'
  | 'state'
  | 'exit'
  | 'write';

export interface SessionEvent {
  seq: number;
  at: number;
  type: SessionEventType;
  payload?: unknown;
}

let sessionCounter = 0;

const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

export class TerminalSession {
  readonly id: string;
  readonly shell: ResolvedShell;
  private readonly proc: PtyProcess;
  private readonly screen: ScreenModel;
  private readonly osc = new OscScanner();
  private readonly state = new SessionStateMachine();
  private readonly listeners = new Set<(e: SessionEvent) => void>();
  private seq = 0;
  private lastDataAt = Date.now();
  private disposed = false;

  private constructor(shell: ResolvedShell, spec: ShellSpec) {
    this.id = `s_${Date.now().toString(36)}_${++sessionCounter}`;
    this.shell = shell;
    this.screen = new ScreenModel({
      cols: spec.cols ?? 120,
      rows: spec.rows ?? 30,
    });
    this.proc = new PtyProcess(shell, spec);

    this.proc.onData((chunk) => {
      this.lastDataAt = Date.now();
      this.screen.write(chunk);
      const events = this.osc.feed(chunk);
      for (const ev of events) this.state.apply(ev);
      this.emit('data', { bytes: chunk.length });
      for (const ev of events) this.emit('osc', ev);
    });

    this.proc.onExit((info) => {
      this.state.markExited();
      this.emit('exit', info);
    });
  }

  static async start(shell: ShellSpec = {}): Promise<TerminalSession> {
    const resolved = resolveShell(shell);
    const s = new TerminalSession(resolved, shell);
    await s.waitForSettled(1500);
    return s;
  }

  // ───────────────────────── 事件 ─────────────────────────

  on(fn: (e: SessionEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(type: SessionEventType, payload?: unknown): void {
    const ev: SessionEvent = { seq: ++this.seq, at: Date.now(), type };
    if (payload !== undefined) ev.payload = payload;
    for (const fn of this.listeners) {
      try {
        fn(ev);
      } catch {
        /* 监听器出错不影响会话 */
      }
    }
  }

  // ───────────────────────── 读 ─────────────────────────

  get idleMs(): number {
    return Date.now() - this.lastDataAt;
  }

  status(): SessionStatus {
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
    const startedAt = Date.now();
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

  /** 写入但不回车。 */
  write(src: Origin, text: string): void {
    if (this.disposed) return;
    this.proc.write(text);
    this.emit('write', { src, text });
  }

  /** 写入 + 回车。后续会在这里接 CommandGuard（submit 前拦截）。 */
  submit(src: Origin, text: string): void {
    if (this.disposed) return;
    this.state.noteSubmit(text);
    this.proc.write(`${text}\r`);
    this.emit('write', { src, text, submit: true });
  }

  /** 发送原始键序列，例如 '\x03'（Ctrl-C）、'\x1b[A'（上箭头）。 */
  keys(seq: string): void {
    if (this.disposed) return;
    this.proc.write(seq);
    this.emit('write', { src: 'human' as Origin, text: seq, raw: true });
  }

  resize(cols: number, rows: number): void {
    this.screen.resize(cols, rows);
    this.proc.resize(cols, rows);
  }

  interrupt(): void {
    this.proc.interrupt();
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

  /** 便利方法：跑一条命令并等它安静。 */
  async run(command: string, opts: ReadOptions = {}): Promise<Snapshot> {
    this.submit('agent', command);
    return this.read({ until: 'quiet', ...opts });
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.proc.kill();
    this.listeners.clear();
  }
}
