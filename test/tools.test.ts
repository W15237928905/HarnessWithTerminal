import { describe, expect, it } from 'vitest';

import { resolveInside, resolveKeySequence, toSpecs, ALL_TOOLS, findTool } from '../src/harness/tools.js';

describe('resolveKeySequence', () => {
  it('把键名映射成字节序列', () => {
    expect(resolveKeySequence('ctrl+c')).toBe('\x03');
    expect(resolveKeySequence('Ctrl+C')).toBe('\x03');
    expect(resolveKeySequence(' enter ')).toBe('\r');
    expect(resolveKeySequence('up')).toBe('\x1b[A');
  });

  it('未知键返回 null（由工具层转成可读错误）', () => {
    expect(resolveKeySequence('hyper+space')).toBeNull();
  });
});

describe('resolveInside（路径安全）', () => {
  const cwd = process.platform === 'win32' ? 'C:\\work' : '/work';

  it('工作区内的相对路径可解析', () => {
    const p = resolveInside(cwd, 'src/a.ts');
    expect(p.toLowerCase()).toContain('a.ts');
  });

  it('越界路径被拒绝', () => {
    expect(() => resolveInside(cwd, '../outside.txt')).toThrow(/越界/);
  });

  it('允许工作区根自身', () => {
    expect(resolveInside(cwd, '.')).toBe(resolveInside(cwd, ''));
  });
});

describe('工具注册表', () => {
  it('恰好五个工具，且顺序稳定', () => {
    expect(ALL_TOOLS.map((t) => t.name)).toEqual(['read', 'write', 'edit', 'bash', 'terminal']);
  });

  it('toSpecs 产出可发给模型的 schema', () => {
    const specs = toSpecs();
    expect(specs).toHaveLength(5);
    for (const s of specs) {
      expect(s.description.length).toBeGreaterThan(0);
      expect((s.schema as { type?: string }).type).toBe('object');
    }
  });

  it('findTool 按名查找', () => {
    expect(findTool('bash')?.name).toBe('bash');
    expect(findTool('nope')).toBeUndefined();
  });

  it('bash 的 description 说明了默认会话与 waiting_for_input 语义', () => {
    const d = findTool('bash')?.description ?? '';
    expect(d).toContain('默认终端');
    expect(d).toContain('waiting_for_input');
  });
});
