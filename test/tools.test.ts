import { describe, expect, it } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  resolveInside,
  resolveKeySequence,
  toSpecs,
  ALL_TOOLS,
  findTool,
  type ToolContext,
} from '../src/harness/tools.js';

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

describe('edit 工具的行尾兼容（实测缺陷回归）', () => {
  const withTemp = async (initial: string, fn: (dir: string) => Promise<void>): Promise<void> => {
    const dir = mkdtempSync(join(tmpdir(), 'harness-edit-'));
    try {
      writeFileSync(join(dir, 'f.txt'), initial, 'utf8');
      await fn(dir);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };

  const edit = findTool('edit')!;
  const ctxFor = (cwd: string): ToolContext => ({ cwd } as unknown as ToolContext);

  it('CRLF 文件 + LF 的 old（模型从 read 看到的形式）能匹配并保持 CRLF', async () => {
    await withTemp('a\r\nb\r\nc\r\n', async (dir) => {
      const res = await edit.run({ path: 'f.txt', old: 'b\nc', new: 'B\nC' }, ctxFor(dir));
      expect(res.isError).toBeUndefined();
      expect(readFileSync(join(dir, 'f.txt'), 'utf8')).toBe('a\r\nB\r\nC\r\n');
      expect(res.text).toContain('CRLF');
    });
  });

  it('LF 文件 + CRLF 的 old 也能匹配（反向容忍）', async () => {
    await withTemp('a\nb\nc\n', async (dir) => {
      const res = await edit.run({ path: 'f.txt', old: 'b\r\nc', new: 'B\r\nC' }, ctxFor(dir));
      expect(res.isError).toBeUndefined();
      expect(readFileSync(join(dir, 'f.txt'), 'utf8')).toBe('a\nB\nC\n');
    });
  });

  it('确实不存在的 old 仍报错，并在消息里说明已忽略行尾', async () => {
    await withTemp('a\r\nb\r\n', async (dir) => {
      const res = await edit.run({ path: 'f.txt', old: 'zzz', new: 'x' }, ctxFor(dir));
      expect(res.isError).toBe(true);
      expect(res.text).toContain('CRLF');
    });
  });

  it('old 出现多次时仍然拒绝（唯一性约束没有被行尾兼容破坏）', async () => {
    await withTemp('x\r\nx\r\nx\r\n', async (dir) => {
      const res = await edit.run({ path: 'f.txt', old: 'x\nx', new: 'y' }, ctxFor(dir));
      expect(res.isError).toBe(true);
      expect(res.text).toContain('多次');
    });
  });
});

describe('terminal create 的 cwd 约束（M4/E3 回归）', () => {
  it('cwd 指向工作区外时拒绝，不得绕过工作区边界', async () => {
    const terminal = findTool('terminal')!;
    const outside = process.platform === 'win32' ? 'C:\\' : '/';
    const cwd = process.platform === 'win32' ? 'C:\\work' : '/work';
    const res = await terminal.run(
      { action: 'create', cwd: outside },
      { cwd } as unknown as ToolContext,
    );
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/越界/);
  });
});
