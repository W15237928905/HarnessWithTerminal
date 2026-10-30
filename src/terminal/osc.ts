/**
 * OSC 扫描器（shell integration 协议解析）。
 *
 * 支持：
 *   - OSC 633 （VS Code）  A / B / C / D / E / P
 *   - OSC 133 （FinalTerm）A / B / C / D
 *   - OSC 1337（iTerm2）  CurrentDir / SetMark
 *
 * 设计要点：
 *  1. **在字节流上增量解析**，不依赖序列在屏幕缓冲里的位置。ConPTY 会让标记在 buffer 里错位，
 *     但字节流里的顺序是可靠的。
 *  2. 序列可能被 chunk 边界切断（在 PTY 里非常常见），所以必须缓冲不完整的尾部。
 *  3. 解析出的序列**不需要从流里剔除**：xterm 会忽略它不认识的 OSC，屏幕不会受影响。
 */

import type { OscEvent } from './types.js';

const ESC = '\x1b';
const BEL = '\x07';

interface TerminatorHit {
  /** 序列体的结束位置（不含终止符） */
  end: number;
  /** 下一个待扫描位置 */
  next: number;
}

function findTerminator(s: string, from: number): TerminatorHit | null {
  for (let i = from; i < s.length; i++) {
    const c = s[i];
    if (c === BEL) return { end: i, next: i + 1 };
    if (c === ESC) {
      if (i + 1 >= s.length) return null; // 可能是 ST 的前半截，等下一个 chunk
      if (s[i + 1] === '\\') return { end: i, next: i + 2 };
      // 不是 ST 也不是 OSC 开头，当作序列中断
      return { end: i, next: i };
    }
  }
  return null;
}

/** 解码 OSC 633;E 的转义：`\\` -> `\`，`\xAB` -> char */
export function decodeOscEscapes(s: string): string {
  let out = '';
  for (let i = 0; i < s.length; i++) {
    const c = s[i]!;
    if (c !== '\\') {
      out += c;
      continue;
    }
    const n = s[i + 1];
    if (n === '\\') {
      out += '\\';
      i++;
      continue;
    }
    if (n === 'x') {
      const hex = s.slice(i + 2, i + 4);
      if (/^[0-9a-fA-F]{2}$/.test(hex)) {
        out += String.fromCharCode(parseInt(hex, 16));
        i += 3;
        continue;
      }
    }
    out += c;
  }
  return out;
}

/** 解析一个 OSC 序列体（不含 `ESC ]` 与终止符）。无法识别时返回 null。 */
export function parseOscBody(body: string): OscEvent | null {
  if (!body) return null;
  const parts = body.split(';');
  const codeRaw = parts[0]!;
  if (!/^\d+$/.test(codeRaw)) return null;
  const code = Number(codeRaw);

  if (code === 633 || code === 133) {
    const cmd = parts[1];
    switch (cmd) {
      case 'A':
        return { kind: 'prompt_start', code };
      case 'B':
        return { kind: 'prompt_end', code };
      case 'C':
        return { kind: 'command_start', code };
      case 'D': {
        const n = parts[2];
        const exitCode = n !== undefined && n !== '' && /^-?\d+$/.test(n) ? Number(n) : undefined;
        return exitCode === undefined
          ? { kind: 'command_end', code }
          : { kind: 'command_end', code, exitCode };
      }
      case 'E': {
        const command = decodeOscEscapes(parts[2] ?? '');
        return { kind: 'command_line', code, command };
      }
      case 'P': {
        const kv = parts[2] ?? '';
        const eq = kv.indexOf('=');
        if (eq < 0) return null;
        const key = kv.slice(0, eq);
        // 属性值同样使用 `\xAB` 转义（例如 Windows 路径里的反斜杠是 \x5c）
        const value = decodeOscEscapes(kv.slice(eq + 1));
        if (key === 'Cwd') return { kind: 'cwd', code, cwd: value, key, value };
        return { kind: 'property', code, key, value };
      }
      default:
        return null;
    }
  }

  if (code === 1337) {
    const rest = parts.slice(1).join(';');
    const eq = rest.indexOf('=');
    if (eq >= 0) {
      const key = rest.slice(0, eq);
      const value = rest.slice(eq + 1);
      if (key === 'CurrentDir') return { kind: 'cwd', code, cwd: value, key, value };
      return { kind: 'property', code, key, value };
    }
    if (rest === 'SetMark') return { kind: 'mark', code };
    return null;
  }

  return null;
}

export class OscScanner {
  private buf = '';
  private seen = false;

  /** 本流里是否出现过任何可识别的 shell integration 序列。 */
  get sawIntegration(): boolean {
    return this.seen;
  }

  /** 喂一段原始输出，返回其中完整的 OSC 事件。不完整的尾部会被保留。 */
  feed(chunk: string): OscEvent[] {
    if (!chunk) return [];
    this.buf += chunk;
    const out: OscEvent[] = [];

    while (true) {
      const start = this.buf.indexOf(`${ESC}]`);
      if (start < 0) {
        // 只保留可能是 ESC 的最后一个字符，避免缓冲无限增长
        this.buf = this.buf.endsWith(ESC) ? ESC : '';
        break;
      }

      const hit = findTerminator(this.buf, start + 2);
      if (!hit) {
        // 序列还没结束，保留从序列头开始的部分
        this.buf = this.buf.slice(start);
        break;
      }

      const body = this.buf.slice(start + 2, hit.end);
      const ev = parseOscBody(body);
      if (ev) {
        out.push(ev);
        this.seen = true;
      }

      // 消费到终止符之后；顺手把已经处理过的前缀丢掉
      this.buf = this.buf.slice(hit.next);
    }

    return out;
  }

  reset(): void {
    this.buf = '';
    this.seen = false;
  }
}
