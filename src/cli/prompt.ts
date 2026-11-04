/**
 * 输入封装：
 *  - TTY 下用 readline（行编辑、预填、Ctrl+T 接管键、Ctrl+C 中断）；
 *  - 非 TTY（管道 / 重定向 / 脚本）下用自带的按行切分器——readline 在这种场景里
 *    跨过一次异步长任务后可能拿不到后续行，导致 REPL 卡住。
 *
 * 两种情况对上层是同一套 `ask()` 语义。
 */

import { createInterface, emitKeypressEvents, type Interface } from 'node:readline';

export interface Key {
  name?: string;
  ctrl?: boolean;
  meta?: boolean;
  shift?: boolean;
  sequence?: string;
}

export interface PromptOptions {
  onKeypress?: (str: string | undefined, key: Key) => void;
  onSigint?: () => void;
}

export interface AskOptions {
  /** 提示符文本（每轮可变） */
  promptText?: string;
  /** 预填的初始内容，光标停在末尾 */
  prefill?: string;
}

interface Backend {
  ask(opts: AskOptions): Promise<string | null>;
  close(): void;
}

/** TTY 后端：readline。 */
class ReadlineBackend implements Backend {
  private readonly rl: Interface;
  private closedState = false;
  private readonly queue: string[] = [];
  private waiter: ((line: string | null) => void) | undefined;
  private keyHandler?: (s: string | undefined, k: Key) => void;

  constructor(
    private readonly defaultPrompt: string,
    opts: PromptOptions,
  ) {
    this.rl = createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    this.rl.on('line', (line: string) => {
      const w = this.waiter;
      if (w) {
        this.waiter = undefined;
        w(line);
      } else {
        this.queue.push(line);
      }
    });
    this.rl.on('close', () => {
      this.closedState = true;
      const w = this.waiter;
      this.waiter = undefined;
      w?.(null);
    });
    if (opts.onKeypress) {
      // 注意：'keypress' 是**流**上的事件，不是 Interface 上的事件。
      // 之前监听 rl.on('keypress') 永远不会触发，导致 Ctrl+T 没反应。
      emitKeypressEvents(process.stdin);
      this.keyHandler = (s: string | undefined, k: Key) => opts.onKeypress?.(s, k);
      process.stdin.on('keypress', this.keyHandler);
    }
    this.rl.on('SIGINT', () => {
      if (opts.onSigint) opts.onSigint();
      else this.rl.close();
      // Ctrl+C 的回调通常要 print 一行反馈（"已向终端发送 SIGINT"），
      // console.log 会把 readline 的提示符顶掉；这里重绘一次，否则要等下一次
      // 输入/回车提示符才回来（2026-11-04 用户报告的显示问题）。
      if (!this.closedState) this.rl.prompt(true);
    });
  }

  get isClosed(): boolean {
    return this.closedState;
  }

  ask(opts: AskOptions): Promise<string | null> {
    const queued = this.queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    if (this.closedState) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.waiter = resolve;
      this.rl.setPrompt(opts.promptText ?? this.defaultPrompt);
      this.rl.prompt();
      if (opts.prefill) this.rl.write(opts.prefill);
    });
  }

  close(): void {
    if (this.closedState) return;
    this.closedState = true;
    if (this.keyHandler) {
      process.stdin.removeListener('keypress', this.keyHandler);
      this.keyHandler = undefined;
    }
    this.rl.close();
  }
}

/** 非 TTY 后端：把 stdin 按行切开，攒进队列。 */
class StreamBackend implements Backend {
  private buffer = '';
  private readonly queue: string[] = [];
  private ended = false;
  private waiter: ((line: string | null) => void) | undefined;

  constructor() {
    process.stdin.setEncoding('utf8');
    process.stdin.on('data', (chunk: string) => {
      this.buffer += chunk;
      let i: number;
      while ((i = this.buffer.indexOf('\n')) >= 0) {
        const line = this.buffer.slice(0, i).replace(/\r$/, '');
        this.buffer = this.buffer.slice(i + 1);
        this.push(line);
      }
    });
    process.stdin.on('end', () => {
      this.ended = true;
      if (this.buffer !== '') {
        this.push(this.buffer);
        this.buffer = '';
      }
      this.flushWaiter(null);
    });
    process.stdin.resume();
  }

  private push(line: string): void {
    const w = this.waiter;
    if (w) {
      this.waiter = undefined;
      w(line);
    } else {
      this.queue.push(line);
    }
  }

  private flushWaiter(line: string | null): void {
    const w = this.waiter;
    this.waiter = undefined;
    w?.(line);
  }

  ask(): Promise<string | null> {
    const queued = this.queue.shift();
    if (queued !== undefined) return Promise.resolve(queued);
    if (this.ended) return Promise.resolve(null);
    return new Promise((resolve) => {
      this.waiter = resolve;
    });
  }

  close(): void {
    this.flushWaiter(null);
    process.stdin.pause();
  }
}

export class Prompt {
  private readonly backend: Backend;

  constructor(promptText: string, opts: PromptOptions = {}) {
    this.backend =
      process.stdin.isTTY === true ? new ReadlineBackend(promptText, opts) : new StreamBackend();
  }

  get isClosed(): boolean {
    return this.backend instanceof ReadlineBackend ? this.backend.isClosed : false;
  }

  ask(opts: AskOptions = {}): Promise<string | null> {
    return this.backend.ask(opts);
  }

  close(): void {
    this.backend.close();
  }
}
