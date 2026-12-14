/**
 * 仅在接管期间独占键盘并双向透传。退出或 shell 关闭后解除监听、恢复输入并交还控制权。
 */

import { StringDecoder } from 'node:string_decoder';
import type { TerminalSession } from '../terminal/index.js';
import { enterRaw, exitRaw, splitOnDetach, type RawState } from './raw.js';

export type InputMode = 'chat' | 'passthrough';

export interface RouterDeps {
  getSession: () => TerminalSession;
  onExit: () => void;
  onData?: (info: { forwarded: number }) => void;
}

export class InputRouter {
  private mode: InputMode = 'chat';
  private raw?: RawState;
  private handler?: (chunk: Buffer) => void;
  private offOutput?: () => void;
  private offExit?: () => void;
  private active?: TerminalSession;
  private forwarded = 0;

  constructor(private readonly deps: RouterDeps) {}

  get currentMode(): InputMode {
    return this.mode;
  }

  get forwardedBytes(): number {
    return this.forwarded;
  }

  /** 进入接管：raw mode + stdin 直写 PTY + PTY 输出直写屏幕。 */
  enter(session = this.deps.getSession()): void {
    if (this.mode === 'passthrough') return;
    if (session.closed) return this.deps.onExit();
    this.raw = enterRaw();
    this.mode = 'passthrough';
    this.active = session;
    this.offExit = session.on(e => {
      if (e.type === 'exit') this.exit();
    });
    session.floor.preempt('cli-takeover');
    const decoder = new StringDecoder('utf8');

    // 输出方向：PTY 的原始字节直接交给宿主终端渲染（颜色 / 光标 / vim 都是真的）
    this.offOutput = session.onData((chunk: string) => {
      process.stdout.write(chunk);
    });

    this.handler = (chunk: Buffer): void => {
      if (session.closed) return this.exit();
      const text = typeof chunk === 'string' ? chunk : decoder.write(chunk);
      const { body, detached } = splitOnDetach(text);
      if (body !== '') {
        // 人写入 → session.write 内部会自动 preempt 控制权
        session.write('human', body);
        const bytes = Buffer.byteLength(body);
        this.forwarded += bytes;
        this.deps.onData?.({ forwarded: bytes });
      }
      if (detached) this.exit();
    };
    process.stdin.on('data', this.handler);
  }

  /** 退出接管：摘掉监听、恢复终端模式、**交还控制权**。 */
  exit(): void {
    if (this.mode !== 'passthrough') return;
    this.mode = 'chat';
    if (this.handler) {
      process.stdin.removeListener('data', this.handler);
      this.handler = undefined;
    }
    if (this.offOutput) {
      this.offOutput();
      this.offOutput = undefined;
    }
    if (this.raw) {
      exitRaw(this.raw);
      this.raw = undefined;
    }
    process.stdout.write('\n');
    // 关键：不 handback 的话 agent 永远拿不回控制权
    this.offExit?.();
    this.offExit = undefined;
    this.active?.floor.handback('passthrough-exit');
    this.active = undefined;
    this.deps.onExit();
  }
}
