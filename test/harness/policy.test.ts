import { describe, expect, it } from 'vitest';

import { MODE_PROFILES, Policy, type Mode } from '../../src/harness/policy.js';
import type { SubmitHookRequest } from '../../src/terminal/index.js';
import type { SessionStatus } from '../../src/terminal/types.js';

function req(text: string): SubmitHookRequest {
  const status: SessionStatus = {
    state: 'prompt',
    waitingForInput: true,
    detectedBy: 'osc',
    stateAgeMs: 0,
  };
  return { src: 'agent', text, terminalId: 't1', status };
}

const allowHook = (m: Mode) => new Policy({ mode: m }).beforeSubmit(req('echo hi'));

describe('四档模式', () => {
  it('delegate / share 允许 agent 提交普通命令', async () => {
    expect(await allowHook('delegate')).toEqual({ action: 'allow' });
    expect(await allowHook('share')).toEqual({ action: 'allow' });
  });

  it('observe / propose 一律拒绝提交', async () => {
    const observe = await allowHook('observe');
    expect(observe).toEqual({ action: 'block', reason: 'mode:observe' });

    const propose = await allowHook('propose');
    expect(propose).toEqual({ action: 'block', reason: 'mode:propose' });
  });

  it('propose 会把命令交给 UI 预填，observe 不会', async () => {
    const proposed: Array<{ text: string; reason: string }> = [];
    const p = new Policy({ mode: 'propose', onPropose: (text, reason) => proposed.push({ text, reason }) });
    await p.beforeSubmit(req('npm test'));
    expect(proposed).toEqual([{ text: 'npm test', reason: 'mode:propose' }]);

    const proposed2: string[] = [];
    const o = new Policy({ mode: 'observe', onPropose: (t) => proposed2.push(t) });
    await o.beforeSubmit(req('npm test'));
    expect(proposed2).toHaveLength(0);
  });

  it('拒绝多行和终端控制字符，不能把它们交给 readline 预填', async () => {
    const p = new Policy({ mode: 'propose', onPropose: () => { throw new Error('不应预填'); } });
    for (const text of ['echo a\necho b', 'echo a\r', '\x1b[A']) {
      expect(await p.beforeSubmit(req(text))).toMatchObject({ action: 'block', reason: expect.stringContaining('single-line') });
    }
  });

  it('提案包含目标终端，未知模式拒绝启动', async () => {
    let target = '';
    const p = new Policy({ mode: 'propose', onPropose: (_, __, id) => { target = id; } });
    await p.beforeSubmit(req('echo ok'));
    expect(target).toBe('t1');
    expect(() => new Policy({ mode: 'constructor' as Mode })).toThrow('未知模式');
  });

  it('人工确认期间切换到观察模式不再允许提交', async () => {
    const p = new Policy({ mode: 'share', askHuman: () => 'allow' });
    const pending = p.beforeSubmit(req('rm -rf ./build'));
    p.setMode('observe');
    expect((await pending).action).toBe('block');
  });

  it('模式可切换，profile 与 describe 同步', () => {
    const p = new Policy({ mode: 'share' });
    expect(p.profile.label).toBe('共享');
    p.setMode('observe');
    expect(p.profile.agentMaySubmit).toBe(false);
    expect(p.describe()).toContain('mode=observe');
  });
});

describe('危险命令在不同模式下的处理', () => {
  it('delegate 直接拦（不询问人）', async () => {
    let asked = 0;
    const p = new Policy({
      mode: 'delegate',
      askHuman: () => {
        asked++;
        return 'allow';
      },
    });
    const d = await p.beforeSubmit(req('rm -rf ./build'));
    expect(d.action).toBe('block');
    expect(asked).toBe(0);
    if (d.action === 'block') expect(d.reason).toContain('danger.rm-rf');
  });

  it('share 询问人：允许', async () => {
    const p = new Policy({ mode: 'share', askHuman: () => 'allow' });
    expect(await p.beforeSubmit(req('rm -rf ./build'))).toEqual({ action: 'allow' });
  });

  it('share 询问人：拒绝', async () => {
    const p = new Policy({ mode: 'share', askHuman: () => 'block' });
    const d = await p.beforeSubmit(req('rm -rf ./build'));
    expect(d.action).toBe('block');
    if (d.action === 'block') expect(d.reason).toContain('用户拒绝');
  });

  it('share 询问人：改写', async () => {
    const p = new Policy({ mode: 'share', askHuman: () => ({ rewrite: 'rm -rf ./dist' }) });
    const d = await p.beforeSubmit(req('rm -rf ./build'));
    expect(d).toEqual({ action: 'rewrite', text: 'rm -rf ./dist' });
  });

  it('share 没有人可问时 fail-closed', async () => {
    const p = new Policy({ mode: 'share' });
    const d = await p.beforeSubmit(req('rm -rf ./build'));
    expect(d.action).toBe('block');
    if (d.action === 'block') expect(d.reason).toContain('无人可询问');
  });

  it('询问抛异常时按拒绝处理', async () => {
    const p = new Policy({
      mode: 'share',
      askHuman: () => {
        throw new Error('ui boom');
      },
    });
    const d = await p.beforeSubmit(req('rm -rf ./build'));
    expect(d.action).toBe('block');
  });

  it('deny 级命令在任何允许提交的模式下都拦（不询问）', async () => {
    let asked = 0;
    const p = new Policy({
      mode: 'share',
      askHuman: () => {
        asked++;
        return 'allow';
      },
    });
    const d = await p.beforeSubmit(req('rm -rf /'));
    expect(d.action).toBe('block');
    expect(asked).toBe(0);
  });

  it('guard 的改写建议会传给 askHuman', async () => {
    let suggested: string | undefined;
    const p = new Policy({
      mode: 'share',
      askHuman: (r) => {
        suggested = r.suggested;
        return 'allow';
      },
    });
    await p.beforeSubmit(req('git push origin main --force'));
    expect(suggested).toBe('git push origin main --force-with-lease');
  });
});

describe('事件回调与装配', () => {
  it('拦截与改写都产生 onGuardEvent', async () => {
    const events: Array<{ action: string; text: string }> = [];
    const p = new Policy({
      mode: 'share',
      askHuman: () => ({ rewrite: 'echo safe' }),
      onGuardEvent: (e) => events.push({ action: e.action, text: e.text }),
    });
    await p.beforeSubmit(req('rm -rf ./x'));
    expect(events[0]?.action).toBe('rewrite');
  });

  it('attach 会给会话装钩子并按模式设置租约', () => {
    const calls: Array<{ hook: unknown; lease: number | undefined }> = [];
    const fakeSession = {
      setBeforeSubmit(hook: unknown) {
        calls.push({ hook, lease: undefined });
      },
      setLeaseMs(ms: number | undefined) {
        calls[calls.length - 1] = { ...calls[calls.length - 1]!, lease: ms };
      },
    };
    const p = new Policy({ mode: 'delegate' });
    p.attach(fakeSession as never);
    expect(calls[0]?.hook).toBeTypeOf('function');
    expect(calls[0]?.lease).toBe(MODE_PROFILES.delegate.leaseMs);

    const p2 = new Policy({ mode: 'observe' });
    p2.attach(fakeSession as never);
    expect(calls[1]?.lease).toBeUndefined();
  });
});
