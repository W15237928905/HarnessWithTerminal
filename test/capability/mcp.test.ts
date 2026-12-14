import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

import {
  McpManager,
  baseEnvForMcp,
  capResult,
  flattenContent,
  loadMcpConfig,
  makeToolName,
  resolveLaunch,
  splitLines,
  type LaunchPlan,
} from '../../src/harness/capability/mcp.js';
import type { McpServerConfig } from '../../src/harness/capability/types.js';
import type { ToolContext } from '../../src/harness/tools.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = join(HERE, '..', '..');
const DEMO_SERVER = join(REPO, 'sandbox', 'mcp-demo-server.mjs');

// ───────────────────────── 纯逻辑（不 spawn） ─────────────────────────

describe('splitLines（stdio 帧切分）', () => {
  it('半行留在 rest 里，收到换行才成行', () => {
    const first = splitLines('{"a":1}\n{"b"');
    expect(first.lines).toEqual(['{"a":1}']);
    expect(first.rest).toBe('{"b"');
    const second = splitLines(`${first.rest}:2}\n`);
    expect(second.lines).toEqual(['{"b":2}']);
    expect(second.rest).toBe('');
  });

  it('兼容 CRLF 并丢弃空行', () => {
    const r = splitLines('a\r\n\r\nb\r\n');
    expect(r.lines).toEqual(['a', 'b']);
    expect(r.rest).toBe('');
  });
});

describe('makeToolName', () => {
  it('加 mcp__ 前缀，且清洗成 provider 允许的字符集', () => {
    expect(makeToolName('demo', 'list_dir')).toBe('mcp__demo__list_dir');
    expect(makeToolName('my server', 'read file')).toBe('mcp__my_server__read_file');
  });

  it('超长名字截断到 64 字符', () => {
    const name = makeToolName('s'.repeat(80), 't'.repeat(80));
    expect(name.length).toBe(64);
    expect(name.startsWith('mcp__')).toBe(true);
  });
});

describe('flattenContent', () => {
  it('文本块拼接；非文本块只留占位（base64 不进上下文）', () => {
    const text = flattenContent([
      { type: 'text', text: '第一行' },
      { type: 'text', text: '第二行' },
      { type: 'image', mimeType: 'image/png', data: 'A'.repeat(4096) },
    ]);
    expect(text).toContain('第一行\n第二行');
    expect(text).toContain('[image image/png');
    expect(text).not.toContain('AAAA');
  });

  it('resource 块给出 uri', () => {
    expect(flattenContent([{ type: 'resource', resource: { uri: 'file:///a.txt' } }])).toBe(
      '[resource file:///a.txt]',
    );
  });
});

describe('capResult（大结果落盘 + 截断）', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  it('小结果原样返回', () => {
    expect(capResult('hello', { tag: 't' })).toEqual({ text: 'hello' });
  });

  it('大结果截断并落盘，提示里给出路径', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcp-cap-'));
    dirs.push(dir);
    const big = Array.from({ length: 500 }, (_, i) => `line ${i} ${'y'.repeat(40)}`).join('\n');
    const r = capResult(big, { logDir: dir, tag: 'demo-big' });
    expect(r.logPath).toBeDefined();
    expect(r.text).toContain('已截断');
    expect(r.text).toContain(r.logPath!);
    expect(readFileSync(r.logPath!, 'utf8')).toBe(big);
  });
});

describe('baseEnvForMcp（密钥不进子进程）', () => {
  it('只保留白名单；API key 一律不出现', () => {
    const env = baseEnvForMcp({
      PATH: '/usr/bin',
      SystemRoot: 'C:\\Windows',
      ANTHROPIC_AUTH_TOKEN: 'sk-should-not-leak',
      DEEPSEEK_API_KEY: 'sk-xxx',
      RANDOM_THING: 'nope',
    });
    expect(env['PATH']).toBe('/usr/bin');
    expect(env['SystemRoot']).toBe('C:\\Windows');
    expect(JSON.stringify(env)).not.toContain('sk-');
    expect(env['RANDOM_THING']).toBeUndefined();
  });
});

describe('resolveLaunch（Windows .cmd 与相对 args）', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  const mk = (cfg: McpServerConfig): LaunchPlan => resolveLaunch(cfg, { execPath: '/fake/node' });

  it('command "node" 用 process.execPath，不走 PATH', () => {
    const plan = mk({ command: 'node', args: ['x.mjs'] });
    expect(plan.file).toBe('/fake/node');
    expect(plan.viaCmd).toBe(false);
  });

  it('相对 args 按启动目录解析成绝对路径（存在才解析）', () => {
    const dir = mkdtempSync(join(tmpdir(), 'mcp-args-'));
    dirs.push(dir);
    writeFileSync(join(dir, 'server.mjs'), '// demo', 'utf8');
    const plan = resolveLaunch(
      { command: 'node', args: ['server.mjs', '--flag', 'nonexistent.txt'] },
      { execPath: '/fake/node', cwd: dir },
    );
    expect(plan.args[0]).toBe(join(dir, 'server.mjs'));
    expect(plan.args[1]).toBe('--flag');
    expect(plan.args[2]).toBe('nonexistent.txt'); // 不存在就不动，交给 server 自己解释
  });

  it('Windows 上 .cmd 走 cmd.exe /c（不能直接 spawn）', () => {
    const plan = resolveLaunch(
      { command: 'C:\\tools\\npx.cmd', args: ['-y', 'pkg'] },
      { platform: 'win32', comspec: 'C:\\Windows\\system32\\cmd.exe' },
    );
    expect(plan.viaCmd).toBe(true);
    expect(plan.file).toBe('C:\\Windows\\system32\\cmd.exe');
    expect(plan.args.slice(0, 3)).toEqual(['/d', '/s', '/c']);
    expect(plan.args[3]).toContain('npx.cmd');
  });
});

describe('loadMcpConfig', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  function mkWorkspace(): string {
    const dir = mkdtempSync(join(tmpdir(), 'mcp-cfg-'));
    dirs.push(dir);
    mkdirSync(join(dir, '.harness'), { recursive: true });
    return dir;
  }

  it('没有配置文件 → 空（不算错）', () => {
    const dir = mkWorkspace();
    expect(loadMcpConfig(dir)).toEqual({ servers: {}, warnings: [] });
  });

  it('读配置：trust 默认 false，ask 数组保留', () => {
    const dir = mkWorkspace();
    writeFileSync(
      join(dir, '.harness', 'mcp.json'),
      JSON.stringify({
        servers: {
          a: { command: 'node', args: ['x.mjs'] },
          b: { command: 'node', trust: true, ask: ['write_file'], timeoutMs: 1234 },
          // 相对 args / cwd 必须按工作区解析（与启动 cwd 无关）
          c: { command: 'node', args: ['sub/server.mjs'], cwd: 'sub' },
        },
      }),
      'utf8',
    );
    const { servers, warnings } = loadMcpConfig(dir);
    expect(warnings).toEqual([]);
    expect(servers['a']?.trust).toBe(false);
    expect(servers['b']?.trust).toBe(true);
    expect(servers['b']?.ask).toEqual(['write_file']);
    expect(servers['b']?.timeoutMs).toBe(1234);
    expect(servers['c']?.args).toEqual([join(dir, 'sub', 'server.mjs')]);
    expect(servers['c']?.cwd).toBe(join(dir, 'sub'));
  });

  it('坏 JSON 不抛错，返回 warning', () => {
    const dir = mkWorkspace();
    writeFileSync(join(dir, '.harness', 'mcp.json'), '{ oops', 'utf8');
    const r = loadMcpConfig(dir);
    expect(r.servers).toEqual({});
    expect(r.warnings.join('\n')).toContain('不是合法 JSON');
  });
});

// ───────────────────────── 集成（真子进程） ─────────────────────────

const managers: McpManager[] = [];
afterEach(async () => {
  for (const m of managers.splice(0)) await m.close().catch(() => {});
});

function mkManager(
  servers: Record<string, McpServerConfig>,
  opts: { workspace?: string; logDir?: string } = {},
): McpManager {
  const workspace = opts.workspace ?? mkdtempSync(join(tmpdir(), 'mcp-ws-'));
  const m = new McpManager({
    servers,
    workspace,
    logDir: opts.logDir ?? join(workspace, '.harness', 'logs'),
    onWarn: () => {},
  });
  managers.push(m);
  return m;
}

const demo = (extra: Partial<McpServerConfig> = {}): McpServerConfig => ({
  command: 'node',
  args: [DEMO_SERVER],
  trust: true,
  timeoutMs: 5000,
  ...extra,
});

/** MCP 工具不读 ctx；给一个带 cwd/logDir 的最小上下文即可。 */
const ctxOf = (cwd: string, logDir: string): ToolContext => ({
  cwd,
  logDir,
  terminals: undefined as unknown as ToolContext['terminals'],
});

describe('McpManager（连真 fixture server）', () => {
  it('连上、列出工具、名字带 mcp__ 前缀', async () => {
    const status = await mkManager({ demo: demo() }).init();
    expect(status).toHaveLength(1);
    expect(status[0]).toMatchObject({ name: 'demo', state: 'connected' });
    const m = managers[managers.length - 1]!;
    const names = m.tools().map((t) => t.name);
    expect(names).toContain('mcp__demo__list_dir');
    expect(names).toContain('mcp__demo__write_file');
    expect(m.tools().every((t) => t.source === 'mcp:demo')).toBe(true);
  }, 20_000);

  it('调用工具能拿到结果（list_dir 看到工作区文件）', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'mcp-ws-call-'));
    writeFileSync(join(workspace, 'hello.txt'), 'hi', 'utf8');
    const m = mkManager({ demo: demo() }, { workspace });
    await m.init();
    const tool = m.tools().find((t) => t.name === 'mcp__demo__list_dir')!;
    const res = await tool.run({}, ctxOf(workspace, workspace));
    expect(res.isError).toBeFalsy();
    expect(res.text).toContain('hello.txt');
  }, 20_000);

  it('大结果截断并落盘（与 bash 的 output_log 同一模式）', async () => {
    const workspace = mkdtempSync(join(tmpdir(), 'mcp-ws-big-'));
    const logDir = join(workspace, '.harness', 'logs');
    const m = mkManager({ demo: demo() }, { workspace, logDir });
    await m.init();
    const tool = m.tools().find((t) => t.name === 'mcp__demo__big_output')!;
    const res = await tool.run({ lines: 800 }, ctxOf(workspace, logDir));
    expect(res.text).toContain('已截断');
    const files = listFiles(logDir);
    expect(files.length).toBe(1);
  }, 20_000);

  it('接管后停止等待已发出的调用，不声称远端已撤销，可以继续使用连接', async () => {
    const m = mkManager({ demo: demo() });
    await m.init();
    const tool = m.tools().find(t => t.name === 'mcp__demo__sleep')!;
    const plan = new AbortController();
    const result = tool.run({ ms: 500 }, { ...ctxOf(process.cwd(), tmpdir()), signal: plan.signal });
    plan.abort();
    expect((await result).text).toContain('结果未知');
    expect(m.status()[0]?.state).toBe('connected');
  });

  it('调用超时 → 该次调用失败，但 server 还活着', async () => {
    const m = mkManager({ demo: demo({ timeoutMs: 150 }) });
    await m.init();
    const tool = m.tools().find((t) => t.name === 'mcp__demo__sleep')!;
    const res = await tool.run({ ms: 1000 }, ctxOf(process.cwd(), tmpdir()));
    expect(res.isError).toBe(true);
    expect(res.text).toContain('超时');
    expect(m.status()[0]?.state).toBe('connected');
  }, 20_000);

  it('server 崩溃 → 工具被摘除，状态变 dead', async () => {
    const m = mkManager({ demo: demo() });
    await m.init();
    const crash = m.tools().find((t) => t.name === 'mcp__demo__crash')!;
    const res = await crash.run({}, ctxOf(process.cwd(), tmpdir()));
    expect(res.isError).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    expect(m.status()[0]?.state).toBe('dead');
    expect(m.tools()).toHaveLength(0);
  }, 20_000);

  it('未声明 trust 的 server 不注册（fail-closed）', async () => {
    const m = mkManager({ demo: demo({ trust: false }) });
    const status = await m.init();
    expect(status[0]).toMatchObject({ name: 'demo', state: 'failed' });
    expect(m.tools()).toHaveLength(0);
  }, 20_000);
});

function listFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile())
    .map((e) => e.name);
}
