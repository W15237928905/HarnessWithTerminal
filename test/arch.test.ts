import { dirname, join, relative, resolve, sep } from 'node:path';
import { readdirSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it } from 'vitest';

import { ALL_TOOLS } from '../src/harness/tools.js';
import { makeToolName } from '../src/harness/capability/mcp.js';

/**
 * 架构护栏（T9）——把 `AGENTS.md §5` 的不变量变成可执行的断言。
 *
 * 这些规则「一破就出大事」，但很难在功能测试里发现：
 * terminal 层偷偷依赖 LLM、第二个地方 spawn PTY、harness 里混进厂商格式……
 * 这里用静态扫描直接卡住。
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(p));
    else if (entry.isFile() && entry.name.endsWith('.ts')) out.push(p);
  }
  return out;
}

const rel = (p: string): string => relative(ROOT, p).split(sep).join('/');

/** 去掉注释，避免注释里的示例代码造成误报。 */
function stripComments(code: string): string {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n')
    .map((line) => (line.trim().startsWith('//') ? '' : line))
    .join('\n');
}

function sourceOf(file: string): string {
  return stripComments(readFileSync(file, 'utf8'));
}

function importsOf(file: string): string[] {
  const code = sourceOf(file);
  const specs: string[] = [];
  for (const m of code.matchAll(/(?:from\s+|import\s*\(\s*)['"]([^'"]+)['"]/g)) {
    if (m[1]) specs.push(m[1]);
  }
  return specs;
}

function resolveSpec(file: string, spec: string): string {
  const p = spec.startsWith('.') ? resolve(dirname(file), spec) : spec;
  return p.split(sep).join('/');
}

interface FileInfo {
  abs: string;
  rel: string;
  imports: string[];
}

const FILES: FileInfo[] = walk(SRC).map((f) => ({ abs: f, rel: rel(f), imports: importsOf(f) }));

/** 某目录下的文件是否 import 了目标层（按解析后的绝对路径判断，避免被 `../` 骗过）。 */
function filesImporting(fromDir: string, targetPattern: RegExp): string[] {
  return FILES.filter((f) => f.rel.startsWith(fromDir))
    .filter((f) => f.imports.some((i) => targetPattern.test(resolveSpec(f.abs, i))))
    .map((f) => f.rel);
}

function filesMatching(sourcePattern: RegExp): string[] {
  return FILES.filter((f) => sourcePattern.test(sourceOf(f.abs))).map((f) => f.rel);
}

describe('架构不变量（AGENTS §5）', () => {
  it('terminal 层不 import harness 或 cli（终端工具不依赖 LLM）', () => {
    expect(filesImporting('src/terminal/', /\/harness\/|\/cli\//)).toEqual([]);
  });

  it('harness 只能通过 terminal/index.js 依赖终端层', () => {
    expect(filesImporting('src/harness/', /\/terminal\/(?!index\.js$)/)).toEqual([]);
  });

  it('harness 层不 import cli（依赖方向：cli → harness，不可反向）', () => {
    expect(filesImporting('src/harness/', /\/cli\//)).toEqual([]);
  });

  it('cli 只能依赖 terminal / harness / config，不能依赖别的内部路径', () => {
    const bad = FILES.filter((f) => f.rel.startsWith('src/cli/')).filter((f) =>
      f.imports.some((spec) => {
        if (!spec.startsWith('.')) return false; // 第三方包另由依赖清单管
        const target = resolveSpec(f.abs, spec);
        return !/\/src\/(terminal|harness|cli)\//.test(target) && !/\/src\/config\.js$/.test(target);
      }),
    );
    expect(bad.map((f) => f.rel)).toEqual([]);
  });

  it('PTY 只能在 src/terminal/pty.ts 里创建（node-pty 唯一入口）', () => {
    expect(filesMatching(/\bfrom\s+['"]node-pty['"]/)).toEqual(['src/terminal/pty.ts']);
  });

  it('只有 cli 层能读 process.stdin', () => {
    const readers = filesMatching(/process\.stdin/);
    expect(readers.filter((f) => !f.startsWith('src/cli/'))).toEqual([]);
  });

  it('产品代码里没有 console.log（打印只走 cli/print.ts）', () => {
    const logs = filesMatching(/console\.log\(/);
    expect(logs.filter((f) => f !== 'src/cli/print.ts')).toEqual([]);
  });

  it('厂商格式隔离：provider/anthropic 只能被 provider 目录 import', () => {
    const importers = FILES.filter((f) =>
      f.imports.some((i) => /provider\/anthropic/.test(resolveSpec(f.abs, i))),
    ).map((f) => f.rel);
    // cli 是组装根，允许它选 provider；harness 的其它模块不许直接碰厂商实现
    const outsideProvider = importers.filter(
      (f) => f.startsWith('src/harness/') && !f.startsWith('src/harness/provider/'),
    );
    expect(outsideProvider).toEqual([]);
  });

  it('工具面固定为 5 个且顺序稳定（加第 6 个需先改 docs/harness/tools.md）', () => {
    expect(ALL_TOOLS.map((t) => t.name)).toEqual(['read', 'write', 'edit', 'bash', 'terminal']);
  });

  // ── M2 / T12：能力面的三条护栏 ──────────────────────

  it('MCP 工具只由 capability/registry.ts 组装进工具面', () => {
    const offenders = FILES.filter((f) => f.rel !== 'src/harness/capability/registry.ts')
      .filter((f) => /mcp\.tools\(/.test(sourceOf(f.abs)))
      .map((f) => f.rel);
    expect(offenders).toEqual([]);
  });

  it('内置工具不使用保留前缀 mcp__；MCP 工具名统一由 makeToolName 生成', () => {
    expect(ALL_TOOLS.filter((t) => t.name.startsWith('mcp__'))).toEqual([]);
    const name = makeToolName('demo', 'write_file');
    expect(name.startsWith('mcp__')).toBe(true);
    expect(name.length).toBeLessThanOrEqual(64);
    // `mcp__` 这个前缀的字面量只允许出现在 mcp.ts（命名单一来源）
    const offenders = filesMatching(/['"`]mcp__/).filter((f) => f !== 'src/harness/capability/mcp.ts');
    expect(offenders).toEqual([]);
  });

  it('capability 层不依赖 cli，也不碰 PTY 实现', () => {
    const bad = FILES.filter((f) => f.rel.startsWith('src/harness/capability/'))
      .filter((f) => f.imports.some((i) => /\/cli\/|\/terminal\/pty/.test(resolveSpec(f.abs, i))))
      .map((f) => f.rel);
    expect(bad).toEqual([]);
  });
});
