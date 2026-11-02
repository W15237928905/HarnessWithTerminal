/**
 * InputRouter：**唯一允许读 `process.stdin` 的地方**（除了 readline 自己）。
 *
 * 两种模式互斥：
 *   chat        → readline 读整行
 *   passthrough → 每个字节直接转发给 PTY（人接管），并把 PTY 输出原样写到屏幕
 *
 * 切换语义（docs/04 §3.1）：
 *   进入：人开始操作 → 底层 `session.write('human')` 会自动 preempt
 *   退出：**必须 handback**，否则 agent 会一直被 blocked
 *
 * ⚠️ 输出方向同样重要：raw mode 下宿主终端不再本地回显，必须由我们把 PTY 的
 * 原始字节写回 stdout，否则「看得见却像没反应」——这正是第一次实测暴露的问题。
 */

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
  private forwarded = 0;

  constructor(private readonly deps: RouterDeps) {}

  get currentMode(): InputMode {
    return this.mode;
  }

  get forwardedBytes(): number {
    return this.forwarded;
  }

  /** 进入接管：raw mode + stdin 直写 PTY + PTY 输出直写屏幕。 */
  enter(): void {
    if (this.mode === 'passthrough') return;
    this.mode = 'passthrough';
    this.raw = enterRaw();

    const session = this.deps.getSession();

    // 输出方向：PTY 的原始字节直接交给宿主终端渲染（颜色 / 光标 / vim 都是真的）
    this.offOutput = session.onData((chunk: string) => {
      process.stdout.write(chunk);
    });

    this.handler = (chunk: Buffer): void => {
      const text = chunk.toString('utf8');
      const { body, detached } = splitOnDetach(text);
      if (body !== '') {
        // 人写入 → session.write 内部会自动 preempt 控制权
        session.write('human', body);
        this.forwarded += body.length;
        this.deps.onData?.({ forwarded: body.length });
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
    this.deps.getSession().floor.handback('passthrough-exit');
    this.deps.onExit();
  }
}
