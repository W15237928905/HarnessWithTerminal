import { describe, expect, it } from 'vitest';

import { SessionStateMachine, inferWaitingForInput } from '../../src/terminal/state.js';
import type { OscEvent } from '../../src/terminal/types.js';

const ev = (kind: OscEvent['kind'], extra: Partial<OscEvent> = {}): OscEvent =>
  ({ kind, code: 633, ...extra }) as OscEvent;

describe('SessionStateMachine', () => {
  it('A → B 进入 prompt 且认为 shell 在等输入', () => {
    const m = new SessionStateMachine();
    m.apply(ev('prompt_start'));
    m.apply(ev('prompt_end'));
    const st = m.status([], 5000);
    expect(st.state).toBe('prompt');
    expect(st.detectedBy).toBe('osc');
    expect(st.waitingForInput).toBe(true);
  });

  it('C → D 表示一次完整命令，退出码被记录', () => {
    const m = new SessionStateMachine();
    m.apply(ev('prompt_end'));
    m.apply(ev('command_line', { command: 'npm test' }));
    m.apply(ev('command_start'));
    expect(m.status([], 0).state).toBe('running');
    expect(m.status([], 0).command).toBe('npm test');

    m.apply(ev('command_end', { exitCode: 1 }));
    const st = m.status([], 0);
    expect(st.state).toBe('done');
    expect(st.exitCode).toBe(1);
  });

  it('命令行来自 OSC;E，而不是屏幕', () => {
    const m = new SessionStateMachine();
    m.apply(ev('command_line', { command: 'git commit -m "a;b"' }));
    expect(m.status([], 0).command).toBe('git commit -m "a;b"');
  });

  it('cwd 来自 OSC;P;Cwd', () => {
    const m = new SessionStateMachine();
    m.apply({ kind: 'cwd', code: 633, cwd: 'C:\\work', key: 'Cwd', value: 'C:\\work' });
    expect(m.status([], 0).cwd).toBe('C:\\work');
  });

  it('进程退出后状态为 exited', () => {
    const m = new SessionStateMachine();
    m.markExited();
    expect(m.status([], 0).state).toBe('exited');
  });

  it('没有 OSC 时 detectedBy 保持 heuristic', () => {
    const m = new SessionStateMachine();
    expect(m.status([], 0).detectedBy).toBe('heuristic');
  });

  describe('启发式模式下的状态回落', () => {
    it('submit 之后进入 running', () => {
      const m = new SessionStateMachine();
      m.noteSubmit('npm test');
      const st = m.status([], 0);
      expect(st.state).toBe('running');
      expect(st.command).toBe('npm test');
    });

    it('安静且末行是提示符时回落到 prompt', () => {
      const m = new SessionStateMachine();
      m.noteSubmit('npm test');
      const st = m.status(['PS C:\\work>'], 2000);
      expect(st.state).toBe('prompt');
    });

    it('安静但末行是确认框时仍算 running（子进程在等输入）', () => {
      const m = new SessionStateMachine();
      m.noteSubmit('git push');
      const st = m.status(['Are you sure? [y/N]'], 2000);
      expect(st.state).toBe('running');
      expect(st.waitingForInput).toBe(true);
    });

    it('有 OSC 时 noteSubmit 不覆盖事件驱动状态', () => {
      const m = new SessionStateMachine();
      m.apply(ev('prompt_end'));
      m.noteSubmit('should be ignored');
      expect(m.status([], 0).state).toBe('prompt');
    });
  });
});

describe('inferWaitingForInput', () => {
  it('太安静之前不判定', () => {
    expect(inferWaitingForInput(['Are you sure? [y/N]'], 100)).toBe(false);
  });

  it('识别确认框', () => {
    expect(inferWaitingForInput(['Are you sure? [y/N]'], 2000)).toBe(true);
    expect(inferWaitingForInput(['Continue? (yes/no)'], 2000)).toBe(true);
  });

  it('识别密码提示（含中文）', () => {
    expect(inferWaitingForInput(['Password:'], 2000)).toBe(true);
    expect(inferWaitingForInput(['请输入密码：'], 2000)).toBe(true);
  });

  it('识别 shell 提示符', () => {
    expect(inferWaitingForInput(['PS C:\\work>'], 2000)).toBe(true);
    expect(inferWaitingForInput(['me@host:~/work$'], 2000)).toBe(true);
  });

  it('不把长输出行误判为提示符', () => {
    const long = 'x'.repeat(200) + '>';
    expect(inferWaitingForInput([long], 2000)).toBe(false);
  });

  it('忽略尾部空行', () => {
    expect(inferWaitingForInput(['Password:', '', '  '], 2000)).toBe(true);
  });

  it('普通输出不判定为等待', () => {
    expect(inferWaitingForInput(['Tests: 126 passed, 2 failed'], 2000)).toBe(false);
  });

  it('识别普通问句（缺陷 #7：你的名字？/Continue?）', () => {
    expect(inferWaitingForInput(['你的名字？ '], 2000)).toBe(true);
    expect(inferWaitingForInput(['Continue?'], 2000)).toBe(true);
    expect(inferWaitingForInput(['What is the deployment target?'], 2000)).toBe(true);
  });

  it('长问句行不误判（避免把输出正文当提问）', () => {
    expect(inferWaitingForInput(['y'.repeat(200) + '?'], 2000)).toBe(false);
  });
});
