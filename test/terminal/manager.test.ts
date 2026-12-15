import { describe, expect, it } from 'vitest';

import { TerminalManager } from '../../src/terminal/manager.js';

// 这些测试会真的 spawn shell，所以关掉 shell integration 让启动快一点。
const mk = (): TerminalManager => new TerminalManager({ shellIntegration: false, cols: 100, rows: 24 });

describe('@integration TerminalManager', () => {
  it('默认会话懒创建且复用', async () => {
    const m = mk();
    try {
      expect(m.size).toBe(0);
      expect(m.peekDefault()).toBeNull();

      const [a, b] = await Promise.all([m.default(), m.default()]);
      expect(await m.default()).toBe(a);

      expect(a.id).toBe(b.id);
      expect(m.size).toBe(1);
      expect(m.peekDefault()?.id).toBe(a.id);
      expect(m.list()[0]?.isDefault).toBe(true);
    } finally {
      await m.killAll();
    }
  }, 30_000);

  it('可创建命名终端、按名查找、销毁', async () => {
    const m = mk();
    try {
      const s = await m.create({ name: 'build' });
      expect(m.get('build')?.id).toBe(s.id);
      expect(m.get(s.id)?.id).toBe(s.id);
      expect(m.list()).toHaveLength(1);
      expect(m.list()[0]?.name).toBe('build');

      expect(await m.kill('build')).toBe(true);
      expect(m.size).toBe(0);
      expect(m.get('build')).toBeUndefined();

      // 重复 kill 返回 false 而不是抛
      expect(await m.kill('build')).toBe(false);
    } finally {
      await m.killAll();
    }
  }, 30_000);

  it('重名终端拒绝创建', async () => {
    const m = mk();
    try {
      await m.create({ name: 'dup' });
      await expect(m.create({ name: 'dup' })).rejects.toThrow(/已存在/);
    } finally {
      await m.killAll();
    }
  }, 30_000);

  it('create/closed 事件会触发', async () => {
    const m = mk();
    const seen: string[] = [];
    const off = m.on((e) => seen.push(e.type));
    try {
      await m.create({ name: 'tmp' });
      await m.kill('tmp');
      expect(seen).toContain('session_created');
      expect(seen).toContain('session_closed');
    } finally {
      off();
      await m.killAll();
    }
  }, 30_000);

  it('killAll 清空所有终端', async () => {
    const m = mk();
    await m.create({ name: 'a' });
    await m.create({ name: 'b' });
    await m.default();
    expect(m.size).toBe(3);
    await m.killAll();
    expect(m.size).toBe(0);
    expect(m.list()).toHaveLength(0);
  }, 40_000);

  it('resizeAll 把宿主尺寸同步到所有终端（缺陷 #8 / 回归 #9）', async () => {
    const m = mk();
    try {
      const a = await m.create({ name: 'a' });
      const b = await m.default();
      expect(a.cols).toBe(100);

      expect(m.resizeAll(90, 25)).toBe(true);

      expect(a.cols).toBe(90);
      expect(a.rows).toBe(25);
      expect(b.cols).toBe(90);
      expect(b.rows).toBe(25);

      // 相同尺寸必须 no-op：ConPTY 相同尺寸也会整屏重绘，会覆盖 CLI 横幅
      expect(m.resizeAll(90, 25)).toBe(false);

      // 接管对齐用：光标位置可读
      const cur = a.cursor();
      expect(typeof cur.x).toBe('number');
      expect(typeof cur.y).toBe('number');
      expect(cur.y).toBeLessThan(a.rows);
      expect(cur.x).toBeLessThan(a.cols);
    } finally {
      await m.killAll();
    }
  }, 40_000);
});
