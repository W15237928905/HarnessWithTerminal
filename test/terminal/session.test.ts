import { describe, expect, it } from 'vitest';

import { TerminalManager } from '../../src/terminal/manager.js';
import type { TerminalSession } from '../../src/terminal/session.js';

const mk = (): TerminalManager => new TerminalManager({ shellIntegration: false, cols: 100, rows: 24 });

async function withSession(fn: (s: TerminalSession) => Promise<void>): Promise<void> {
  const m = mk();
  try {
    const s = await m.create({ name: 'sub' });
    await fn(s);
  } finally {
    await m.killAll();
  }
}

describe('@integration submit 与控制权', () => {
  it('agent 提交时自动申请控制权，成功后持有租约', async () => {
    await withSession(async (s) => {
      expect(s.floor.owner).toBe('none');
      const r = await s.submit('agent', 'echo T3_OK');
      expect(r.status).toBe('submitted');
      expect(s.floor.owner).toBe('agent');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
    });
  }, 40_000);

  it('人写入会抢占；此后 agent 提交被拦截且不执行', async () => {
    await withSession(async (s) => {
      await s.submit('agent', 'echo FIRST');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });

      // 人敲键盘 → 自动预占
      s.write('human', 'echo HUMAN');
      expect(s.floor.owner).toBe('human');

      const blocked = await s.submit('agent', 'echo NEVER_RUN');
      expect(blocked.status).toBe('blocked');
      if (blocked.status !== 'blocked') throw new Error('应当被拦截');
      expect(blocked.reason).toContain('human-owns');

      const snap = s.snapshot(50);
      expect(snap.text).not.toContain('NEVER_RUN');
    });
  }, 40_000);

  it('人交还控制权后 agent 可以继续提交', async () => {
    await withSession(async (s) => {
      s.write('human', 'echo HUMAN\r');
      expect(s.floor.owner).toBe('human');
      expect((await s.submit('agent', 'echo A')).status).toBe('blocked');

      s.floor.handback();
      expect(s.floor.owner).toBe('none');

      const ok = await s.submit('agent', 'echo AFTER_HANDBACK');
      expect(ok.status).toBe('submitted');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
      expect(s.snapshot(50).text).toContain('AFTER_HANDBACK');
    });
  }, 40_000);

  it('被拦截时会产生 guard 事件', async () => {
    await withSession(async (s) => {
      s.floor.preempt('human-input');
      const before = s.events.lastSeq;
      await s.submit('agent', 'echo X');
      const guards = s.events.since(before).filter((e) => e.type === 'guard');
      expect(guards).toHaveLength(1);
      expect((guards[0]?.payload as { action: string }).action).toBe('block');
    });
  }, 40_000);
});

describe('@integration BeforeSubmit 钩子', () => {
  it('allow 时正常执行', async () => {
    await withSession(async (s) => {
      s.setBeforeSubmit(() => ({ action: 'allow' }));
      const r = await s.submit('agent', 'echo HOOK_ALLOW');
      expect(r.status).toBe('submitted');
      if (r.status !== 'submitted') throw new Error('应当被执行');
      expect(r.edited).toBe(false);
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
      expect(s.snapshot(50).text).toContain('HOOK_ALLOW');
    });
  }, 40_000);

  it('block 时不执行，并把原因返回给调用方', async () => {
    await withSession(async (s) => {
      s.setBeforeSubmit(() => ({ action: 'block', reason: '危险命令' }));
      const before = s.events.lastSeq;
      const r = await s.submit('agent', 'echo HOOK_BLOCKED');
      expect(r.status).toBe('blocked');
      if (r.status === 'blocked') expect(r.reason).toBe('危险命令');

      const guards = s.events.since(before).filter((e) => e.type === 'guard');
      expect(guards).toHaveLength(1);
      // 没有真的提交：事件流里不该有 submit
      expect(s.events.since(before).some((e) => e.type === 'submit')).toBe(false);
    });
  }, 40_000);

  it('rewrite 时执行改写后的命令并标记 edited', async () => {
    await withSession(async (s) => {
      s.setBeforeSubmit(({ text }) =>
        text.includes('rm -rf') ? { action: 'rewrite', text: 'echo SAFE_REWRITE' } : { action: 'allow' },
      );
      const r = await s.submit('agent', 'rm -rf /tmp/whatever');
      expect(r.status).toBe('submitted');
      if (r.status === 'submitted') {
        expect(r.edited).toBe(true);
        expect(r.text).toBe('echo SAFE_REWRITE');
      }

      const guard = s.events.all().find((e) => e.type === 'guard');
      expect((guard?.payload as { action: string }).action).toBe('rewrite');

      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
      expect(s.snapshot(50).text).toContain('SAFE_REWRITE');
    });
  }, 40_000);

  it('钩子抛异常时按 blocked 处理（不让异常打断 loop）', async () => {
    await withSession(async (s) => {
      s.setBeforeSubmit(() => {
        throw new Error('policy boom');
      });
      const r = await s.submit('agent', 'echo X');
      expect(r.status).toBe('blocked');
      if (r.status === 'blocked') expect(r.reason).toContain('hook-error');
    });
  }, 40_000);

  it('人提交不经过钩子（人是最终权威）', async () => {
    await withSession(async (s) => {
      let called = 0;
      s.setBeforeSubmit(() => {
        called++;
        return { action: 'block', reason: 'nope' };
      });
      const r = await s.submit('human', 'echo HUMAN_BYPASS');
      expect(r.status).toBe('submitted');
      expect(called).toBe(0);
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
      expect(s.snapshot(50).text).toContain('HUMAN_BYPASS');
    });
  }, 40_000);

  it('钩子等待期间人被抢占：不得提交，返回 floor:lost-during-hook', async () => {
    await withSession(async (s) => {
      const before = s.events.lastSeq;
      s.setBeforeSubmit(async () => {
        s.floor.preempt('human-during-hook');
        return { action: 'allow' };
      });

      const r = await s.submit('agent', 'echo SHOULD_NOT_RUN');
      expect(r.status).toBe('blocked');
      if (r.status === 'blocked') expect(r.reason).toBe('floor:lost-during-hook');
      expect(s.floor.owner).toBe('human');
      expect(s.snapshot(50).text).not.toContain('SHOULD_NOT_RUN');
      const guards = s.events.since(before).filter((e) => e.type === 'guard');
      expect(
        guards.some((e) => (e.payload as { reason?: string }).reason === 'floor:lost-during-hook'),
      ).toBe(true);
    });
  }, 40_000);

  it('钩子等待期间租约被释放：不得提交', async () => {
    await withSession(async (s) => {
      s.setBeforeSubmit(async () => {
        s.floor.release();
        return { action: 'allow' };
      });

      const r = await s.submit('agent', 'echo SHOULD_NOT_RUN_EITHER');
      expect(r.status).toBe('blocked');
      if (r.status === 'blocked') expect(r.reason).toBe('floor:lost-during-hook');
      expect(s.floor.owner).toBe('none');
      expect(s.snapshot(50).text).not.toContain('SHOULD_NOT_RUN_EITHER');
    });
  }, 40_000);

  it('钩子等待期间租约过期：不得提交', async () => {
    await withSession(async (s) => {
      s.setLeaseMs(20);
      s.setBeforeSubmit(async () => {
        await new Promise((resolve) => setTimeout(resolve, 100));
        return { action: 'allow' };
      });

      const r = await s.submit('agent', 'echo EXPIRED_SHOULD_NOT_RUN');
      expect(r.status).toBe('blocked');
      if (r.status === 'blocked') expect(r.reason).toBe('floor:lost-during-hook');
      expect(s.floor.owner).toBe('none');
      expect(s.snapshot(50).text).not.toContain('EXPIRED_SHOULD_NOT_RUN');
    });
  }, 40_000);

  it('run() 被拦截时返回 blocked 且不等待', async () => {
    await withSession(async (s) => {
      s.floor.preempt();
      const { submit, snapshot } = await s.run('echo SHOULD_NOT_RUN');
      expect(submit.status).toBe('blocked');
      expect(snapshot.text ?? '').toBeTypeOf('string');
    });
  }, 40_000);
});

describe('@integration TerminalSession.onData（接管的输出通道）', () => {
  it('能拿到原始字节，且包含 ANSI/命令回显', async () => {
    await withSession(async (s) => {
      const chunks: string[] = [];
      const off = s.onData((c) => chunks.push(c));

      await s.submit('agent', 'echo RAW_PROBE');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });

      off();
      const merged = chunks.join('');
      expect(merged).toContain('RAW_PROBE');
      // 原始流里应有控制序列（提示符重绘 / 光标），而不是纯文本快照
      expect(/[\u001b\u0007]/.test(merged)).toBe(true);
    });
  }, 40_000);

  it('取消订阅后不再收到数据', async () => {
    await withSession(async (s) => {
      let count = 0;
      const off = s.onData(() => count++);
      await s.submit('agent', 'echo A');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
      off();
      const after = count;
      await s.submit('agent', 'echo B');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
      expect(count).toBe(after);
    });
  }, 40_000);
});
