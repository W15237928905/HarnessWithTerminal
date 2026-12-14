import { listenDuringRun } from '../../src/cli/raw.js';
import { EventEmitter } from 'node:events';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { InputRouter } from '../../src/cli/input-router.js';
import { EventLog, FloorControl, type TerminalSession } from '../../src/terminal/index.js';

vi.mock('../../src/cli/raw.js', async importOriginal => ({
  ...await importOriginal<typeof import('../../src/cli/raw.js')>(),
  enterRaw: () => ({ wasRaw: false }),
  exitRaw: vi.fn(),
}));
afterEach(() => vi.restoreAllMocks());

function fixture() {
  const input = new EventEmitter();
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(input as NodeJS.ReadStream & { fd: 0 });
  vi.spyOn(process.stdout, 'write').mockReturnValue(true);
  const events = new EventLog({ stream: 'test' });
  const floor = new FloorControl();
  const write = vi.fn();
  const session = {
    floor, write, on: events.on.bind(events), onData: () => () => {},
  } as unknown as TerminalSession;
  const onExit = vi.fn();
  const router = new InputRouter({ getSession: () => session, onExit });
  router.enter();
  return { router, input, floor, events, write, onExit };
}

describe('接管输入路由', () => {
  it('跨块中文输入保留完整字符，按字节计数，Ctrl+] 不进 PTY', () => {
    const { router, floor, input, write, onExit } = fixture();
    expect(floor.owner).toBe('human');
    const bytes = Buffer.from('中\x1d');
    input.emit('data', bytes.subarray(0, 1));
    input.emit('data', bytes.subarray(1));
    expect(write).toHaveBeenCalledExactlyOnceWith('human', '中');
    expect(router.forwardedBytes).toBe(3);
    expect(floor.owner).toBe('none');
    expect(onExit).toHaveBeenCalledOnce();
  });

  it('shell 自然退出也会解除接管并清除监听', () => {
    const { router, floor, input, events, onExit } = fixture();
    events.emit('exit');
    router.exit();
    expect(input.listenerCount('data')).toBe(0);
    expect(router.currentMode).toBe('chat');
    expect(floor.owner).toBe('none');
    expect(onExit).toHaveBeenCalledOnce();
  });
});

it('运行中忽略普通输入，审批交接保持 raw 模式，卸载后不再消费键盘', () => {
  const input = Object.assign(new EventEmitter(), {
    setRawMode: vi.fn(), resume: vi.fn(), pause: vi.fn(),
  });
  vi.spyOn(process, 'stdin', 'get').mockReturnValue(input as unknown as typeof process.stdin);
  const take = vi.fn();
  const interrupt = vi.fn();
  const stop = listenDuringRun(take, interrupt);
  input.emit('data', Buffer.from('yes\r'));
  expect(take).not.toHaveBeenCalled();
  expect(interrupt).not.toHaveBeenCalled();
  input.emit('data', '\x03');
  input.emit('data', Buffer.from('\x14'));
  stop(true);
  input.emit('data', '\x14');
  expect(take).toHaveBeenCalledOnce();
  expect(interrupt).toHaveBeenCalledOnce();
  expect(input.listenerCount('data')).toBe(0);
  expect(input.setRawMode).toHaveBeenCalledExactlyOnceWith(true);
  expect(input.pause).not.toHaveBeenCalled();
});
