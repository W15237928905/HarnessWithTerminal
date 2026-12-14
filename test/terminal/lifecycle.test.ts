import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TerminalManager } from '../../src/terminal/index.js';
import { Policy } from '../../src/harness/policy.js';
import { findTool } from '../../src/harness/tools.js';

// 只替换最底层 I/O，保留会话、管理器、控制权、事件和策略的真实接线。
const ptys = vi.hoisted(() => ({ writes: [] as string[], exits: 0 }));
vi.mock('../../src/terminal/pty.js', () => ({
  resolveShell: () => ({ file: 'fixture' }),
  findOnPath: vi.fn(),
  findShellIntegration: vi.fn(),
  PtyProcess: class {
    isExited = false;
    private finish?: () => void;
    onData() {}
    onExit(cb: () => void) { this.finish = cb; }
    write(text: string) {
      ptys.writes.push(text);
      if (text === 'exit\r') this.kill();
    }
    kill() {
      this.isExited = true;
      ptys.exits++;
      this.finish?.();
    }
  },
}));

async function settle() {
  await vi.advanceTimersByTimeAsync(500);
}

describe('终端生命周期与写入仲裁', () => {
  let m: TerminalManager;
  beforeEach(() => {
    vi.useFakeTimers();
    ptys.writes = [];
    ptys.exits = 0;
    m = new TerminalManager();
  });
  afterEach(async () => {
    const closing = m.killAll();
    await vi.runAllTimersAsync();
    await closing;
    vi.useRealTimers();
  });

  it('首次并发 default 只发布一次；启动时也不能抢注同名终端', async () => {
    const pending = Promise.all([m.default(), m.default(), m.create({ name: 'dev' })]);
    await expect(m.create({ name: 'dev' })).rejects.toThrow('已存在');
    await expect(m.create({ name: '__default__' })).rejects.toThrow('保留');
    await settle();
    const [a, b, c] = await pending;
    expect(a).toBe(b);
    expect(m.get('dev')).toBe(c);
    expect(m.size).toBe(2);
    expect(m.events.all()).toHaveLength(2);
  });

  it('清理等待尚在启动的会话，关闭中拒绝新建，完成后可以复用管理器', async () => {
    const pending = m.default();
    const closing = m.killAll();
    await expect(m.create()).rejects.toThrow('关闭');
    await settle();
    await closing;
    expect((await pending).closed).toBe(true);
    expect(m.size).toBe(0);
    expect(m.events.all().map(e => e.type)).toEqual(['session_created', 'session_closed']);
    const next = m.default();
    await settle();
    expect((await next).closed).toBe(false);
  });

  it('策略装配失败回收 PTY，失败不占名字，允许重试', async () => {
    const attach = vi.fn().mockRejectedValueOnce(new Error('装配失败'));
    m = new TerminalManager({ onCreate: attach });
    const failed = expect(m.default()).rejects.toThrow('装配失败');
    await settle();
    await failed;
    expect(ptys.exits).toBe(1);
    expect(m.size).toBe(0);
    expect(m.events.size).toBe(0);
    const retry = m.default();
    await settle();
    expect(await retry).toBe(m.peekDefault());
  });

  it('人持有时，agent 的键入、按键与中断均不能写入 PTY 或虚报成功', async () => {
    const pending = m.default();
    await settle();
    const s = await pending;
    s.floor.preempt();
    expect(() => s.write('agent', 'draft')).toThrow('human-owns');
    expect(() => s.interrupt('agent')).toThrow('human-owns');
    const result = await findTool('terminal')!.run({ action: 'keys', keys: 'enter' },
      { terminals: m, cwd: '.', logDir: '.' });
    expect(result.isError).toBe(true);
    expect(result.text).toContain('human-owns');
    expect(ptys.writes).toEqual([]);
    expect(s.events.all().filter(e => e.type === 'guard')).toHaveLength(3);
    s.floor.handback();
    s.keys('agent', '\x03');
    expect(ptys.writes).toEqual(['\x03']);
  });

  it('交还不会允许 Agent 提交人的草稿、替人按回车或关闭终端', async () => {
    const pending = m.default();
    await settle();
    const s = await pending;
    const ctx = { cwd: '.', logDir: '.', terminals: m };
    s.write('human', 'unsent input');
    s.floor.handback();
    expect(s.events.toJSONL()).not.toContain('unsent input');
    expect(await s.submit('agent', 'echo no')).toMatchObject({ status: 'blocked', reason: 'floor:human-draft' });
    expect(() => s.keys('agent', '\r')).toThrow('human-draft');
    for (const action of ['read', 'kill']) {
      expect((await findTool('terminal')!.run({ action, id: s.id }, ctx)).isError).toBe(true);
    }
    expect(ptys.writes).toEqual(['unsent input']);
    s.keys('human', '\r');
    expect((await s.submit('agent', 'echo ok')).status).toBe('submitted');
  });

  it('关闭时不能向人的未提交草稿追加 exit 和回车', async () => {
    const pending = m.default();
    await settle();
    const s = await pending;
    s.write('human', 'echo draft');
    await s.disposeAsync();
    expect(ptys.writes).toEqual(['echo draft']);
    expect(ptys.exits).toBe(1);
  });

  it('人工按键使等待中的旧审批失效', async () => {
    const pending = m.default();
    await settle();
    const s = await pending;
    s.setBeforeSubmit(() => ({ action: 'allow' }));
    const first = s.submit('agent', 'echo stale');
    s.keys('human', '\x03');
    expect(await first).toEqual({ status: 'blocked', reason: 'floor:lost-during-hook' });
    expect(ptys.writes).toEqual(['\x03']);
  });

  it('待确认时拒绝第二个提交；终端关闭后迟到的允许不能再写', async () => {
    const pending = m.default();
    await settle();
    const s = await pending;
    let allow!: () => void;
    const gate = new Promise<{ action: 'allow' }>(resolve => { allow = () => resolve({ action: 'allow' }); });
    s.setBeforeSubmit(() => gate);
    const first = s.submit('agent', 'echo first');
    expect(await s.submit('agent', 'echo second')).toEqual({ status: 'blocked', reason: 'floor:submit-pending' });
    expect(() => s.keys('agent', '\r')).toThrow('submit-pending');
    s.dispose();
    allow();
    expect(await first).toEqual({ status: 'blocked', reason: 'disposed' });
    await s.disposeAsync();
    expect(ptys.writes).toEqual(['exit\r']);
    expect(m.size).toBe(0);
  });

  it.each(['observe', 'propose'] as const)('模型的 setup 经过 %s，失败保留终端并告知模型', async mode => {
    const policy = new Policy({ mode });
    m = new TerminalManager({ onCreate: s => policy.attach(s) });
    const pending = findTool('terminal')!.run({ action: 'create', setup: 'echo probe', name: 'test' },
      { terminals: m, cwd: '.', logDir: '.' });
    await settle();
    const result = await pending;
    expect(result.isError).toBe(true);
    expect(result.text).toContain('mode:' + mode);
    expect(result.text).toContain(m.get('test')!.id);
    expect(ptys.writes).toEqual([]);
    expect(m.get('test')!.events.all().some(e => e.type === 'submit')).toBe(false);
  });
  it('接管只取消等待，前台命令只提交一次，交还不会让旧审批复活', async () => {
    const pending = m.default();
    await settle();
    const s = await pending;
    const plan = new AbortController();
    const result = findTool('bash')!.run({ command: 'keep' }, {
      cwd: '.', logDir: '.', terminals: m, signal: plan.signal,
    });
    await vi.advanceTimersByTimeAsync(100);
    expect(ptys.writes).toEqual(['keep\r']);
    plan.abort();
    await vi.advanceTimersByTimeAsync(100);
    expect((await result).text).toContain('已提交');
    expect(s.closed).toBe(false);
    const approval = new AbortController();
    s.setBeforeSubmit(async () => {
      approval.abort();
      return { action: 'allow' };
    });
    expect((await s.run('old', { signal: approval.signal })).submit.status).toBe('blocked');
    expect(ptys.writes).toEqual(['keep\r']);
  });

  it('启动中的终端在旧计划失效后不再重放 setup', async () => {
    const plan = new AbortController();
    const pending = m.createWithSetup({ setup: 'old' }, 'agent', plan.signal);
    plan.abort();
    await settle();
    expect((await pending).setupError).toContain('未执行');
    expect(ptys.writes).toEqual([]);
  });
});
