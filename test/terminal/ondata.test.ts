import { describe, expect, it } from 'vitest';

import { TerminalManager } from '../../src/terminal/manager.js';

/**
 * 接管（passthrough）依赖「把 PTY 原始字节写回 stdout」。
 * 这里验证 session.onData 确实能拿到未经过滤的原始输出。
 */
describe('TerminalSession.onData（接管的输出通道）', () => {
  it('能拿到原始字节，且包含 ANSI/命令回显', async () => {
    const m = new TerminalManager({ shellIntegration: false, cols: 100, rows: 24 });
    try {
      const s = await m.create({ name: 'raw' });
      const chunks: string[] = [];
      const off = s.onData((c) => chunks.push(c));

      await s.submit('agent', 'echo RAW_PROBE');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });

      off();
      const merged = chunks.join('');
      expect(merged).toContain('RAW_PROBE');
      // 原始流里应有控制序列（提示符重绘 / 光标），而不是纯文本快照
      expect(/[\u001b\u0007]/.test(merged)).toBe(true);
    } finally {
      await m.killAll();
    }
  }, 40_000);

  it('取消订阅后不再收到数据', async () => {
    const m = new TerminalManager({ shellIntegration: false, cols: 100, rows: 24 });
    try {
      const s = await m.create({ name: 'raw2' });
      let count = 0;
      const off = s.onData(() => count++);
      await s.submit('agent', 'echo A');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
      off();
      const after = count;
      await s.submit('agent', 'echo B');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
      expect(count).toBe(after);
    } finally {
      await m.killAll();
    }
  }, 40_000);
});
