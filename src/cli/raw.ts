/**
 * 原始模式（raw mode）进出。
 *
 * 为什么需要：passthrough 时我们要把**每一个字节**（方向键、Ctrl+C、vim 按键）
 * 原样转发给 PTY。cooked 模式下这些会被终端驱动吃掉或改写。
 */

interface RawCapableStdin {
  isRaw?: boolean;
  setRawMode?: (v: boolean) => void;
  resume(): void;
  pause(): void;
}

function stdin(): RawCapableStdin {
  return process.stdin as unknown as RawCapableStdin;
}

export function isTTY(): boolean {
  return process.stdin.isTTY === true;
}

export interface RawState {
  wasRaw: boolean;
}

/** 进入 raw mode，返回进入前的状态（用于精确恢复）。 */
export function enterRaw(): RawState {
  const s = stdin();
  const wasRaw = s.isRaw === true;
  s.setRawMode?.(true);
  s.resume();
  return { wasRaw };
}

export function exitRaw(state: RawState): void {
  const s = stdin();
  s.setRawMode?.(state.wasRaw);
  s.pause();
}

/** 从一段字节里拆出"退出接管"键（Ctrl+] = 0x1d）。 */
export function splitOnDetach(chunk: string): { body: string; detached: boolean } {
  const i = chunk.indexOf('\x1d');
  if (i < 0) return { body: chunk, detached: false };
  return { body: chunk.slice(0, i), detached: true };
}

/** 任务运行时只接受两个控制键。普通输入不能泄漏到后续审批。 */
export function listenDuringRun(take: () => void, interrupt: () => void): (keepRaw?: boolean) => void {
  const state = enterRaw();
  const handle = (chunk: Buffer | string): void => {
    for (const ch of chunk.toString()) {
      if (ch === '\x14') return take();
      if (ch === '\x03') return interrupt();
    }
  };
  process.stdin.on('data', handle);
  return keepRaw => {
    process.stdin.off('data', handle);
    if (!keepRaw) exitRaw(state);
  };
}
