/**
 * 屏幕模型：把 PTY 的原始字节流变成可读、可 diff、可断言的文本。
 *
 * 用 @xterm/headless（xterm.js 的 headless 版，VS Code 自己也用它）来做 VT 解析。
 * **这里刻意不自己写 ANSI 解析器**：Unicode 宽字符、双宽 emoji、备用屏、bracketed paste
 * 都是 20 年的坑，重写必翻车。
 *
 * 注意 xterm 的写入是**异步**的（内部有写缓冲），所以对外提供 `drain()`：
 * 写完要读屏幕时，先 `await screen.drain()`。
 */

import { createRequire } from 'node:module';

/**
 * @xterm/headless 只有 CJS 构建（main 指向 UMD bundle），Node 的 ESM 加载器无法从它里面
 * 取到具名导出（`import { Terminal }` 会抛 SyntaxError）。所以这里用 createRequire 拿默认导出，
 * 类型仍然从包自带的 typings 里拿。
 */
type XTermModule = typeof import('@xterm/headless');
const nodeRequire = createRequire(import.meta.url);
const xterm = nodeRequire('@xterm/headless') as XTermModule;

export interface ScreenOptions {
  cols?: number;
  rows?: number;
  scrollback?: number;
}

export class ScreenModel {
  private readonly term: InstanceType<XTermModule['Terminal']>;
  private pending = 0;
  private waiters: Array<() => void> = [];

  constructor(opts: ScreenOptions = {}) {
    this.term = new xterm.Terminal({
      cols: opts.cols ?? 120,
      rows: opts.rows ?? 30,
      scrollback: opts.scrollback ?? 5000,
      allowProposedApi: true,
    });
  }

  get cols(): number {
    return this.term.cols;
  }

  get rows(): number {
    return this.term.rows;
  }

  /** 写入原始字节（含 ANSI 与 OSC）。异步生效，读屏幕前需 `await drain()`。 */
  write(data: string): void {
    this.pending++;
    this.term.write(data, () => {
      this.pending--;
      if (this.pending <= 0) {
        this.pending = 0;
        const w = this.waiters;
        this.waiters = [];
        for (const fn of w) fn();
      }
    });
  }

  /** 等待已提交的写入全部被解析。 */
  drain(): Promise<void> {
    if (this.pending <= 0) return Promise.resolve();
    return new Promise<void>((resolve) => this.waiters.push(resolve));
  }

  resize(cols: number, rows: number): void {
    if (cols === this.term.cols && rows === this.term.rows) return;
    this.term.resize(cols, rows);
  }

  /** 缓冲区的全部行（含 scrollback），已去右侧空白。 */
  allLines(): string[] {
    const buf = this.term.buffer.active;
    const out: string[] = [];
    for (let y = 0; y < buf.length; y++) {
      const line = buf.getLine(y);
      out.push(line ? line.translateToString(true) : '');
    }
    return out;
  }

  /** 去掉尾部空行后的全部行。 */
  trimmedLines(): string[] {
    const all = this.allLines();
    let end = all.length;
    while (end > 0 && all[end - 1] === '') end--;
    return all.slice(0, end);
  }

  /** 最后 n 行非空内容（等价于 `tail -n`）。 */
  tail(n: number): string[] {
    // 轮询、状态判断和指纹只需尾部，避免每 50ms 转换全部 scrollback。
    const buf = this.term.buffer.active;
    const lines: string[] = [];
    for (let y = buf.length - 1; y >= 0 && lines.length < n; y--) {
      const line = buf.getLine(y)?.translateToString(true) ?? '';
      if (line !== '' || lines.length > 0) lines.push(line);
    }
    return lines.reverse();
  }

  /** 全部可见文本（尾部空行已去）。 */
  text(): string {
    return this.trimmedLines().join('\n');
  }

  cursor(): { x: number; y: number } {
    const buf = this.term.buffer.active;
    return { x: buf.cursorX, y: buf.cursorY };
  }

  /** 当前是备用屏（vim / htop 之类）。 */
  isAlternateBuffer(): boolean {
    return this.term.buffer.active.type === 'alternate';
  }

  /**
   * 屏幕指纹：对「尾部若干行 + 光标位置」做 FNV-1a。
   * 用途：判断两次快照是否变化，成本远低于逐行比对。
   */
  hash(tailLines = 40): string {
    const s = this.tail(tailLines).join('\n') + `@${this.cursor().x},${this.cursor().y}`;
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return h.toString(16).padStart(8, '0');
  }
}
