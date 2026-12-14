import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it, vi } from 'vitest';

import { McpManager } from '../../src/harness/capability/mcp.js';
import { CapabilityRegistry } from '../../src/harness/capability/registry.js';
import type { SkillRegistry } from '../../src/harness/capability/skill.js';
import type { CapabilityTool, McpServerConfig, McpStatus } from '../../src/harness/capability/types.js';
import { ALL_TOOLS } from '../../src/harness/tools.js';
import type { ToolContext } from '../../src/harness/tools.js';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEMO_SERVER = join(HERE, '..', '..', 'sandbox', 'mcp-demo-server.mjs');

/** 技能只提供名字给 `/tools` 用；这里给空实现（技能不占工具面）。 */
const fakeSkills = {
  scan: () => [],
  promptSection: () => '',
} as unknown as SkillRegistry;

function fakeMcp(tools: CapabilityTool[], asks: Record<string, string[]> = {}): McpManager {
  return {
    tools: () => tools,
    askList: (server: string) => asks[server] ?? [],
    status: () => [] as McpStatus[],
    init: async () => [] as McpStatus[],
    close: async () => {},
  } as unknown as McpManager;
}

function mcpTool(
  name: string,
  opts: { server?: string; tool?: string; run?: () => Promise<{ text: string }> } = {},
): CapabilityTool {
  const server = opts.server ?? 'demo';
  const tool = opts.tool ?? name;
  return {
    name,
    description: '测试工具',
    schema: { type: 'object' },
    source: `mcp:${server}`,
    mcp: { server, tool },
    run: opts.run ?? (async () => ({ text: 'ran' })),
  };
}

const ctx = (cwd: string): ToolContext => ({
  cwd,
  logDir: cwd,
  terminals: undefined as unknown as ToolContext['terminals'],
});

describe('CapabilityRegistry（组装）', () => {
  it('内置 5 个在前、MCP 在后，来源标记正确', () => {
    const reg = new CapabilityRegistry({
      builtin: ALL_TOOLS,
      skills: fakeSkills,
      mcp: fakeMcp([mcpTool('mcp__demo__list_dir')]),
    });
    const names = reg.list().map((t) => t.name);
    expect(names.slice(0, 5)).toEqual(['read', 'write', 'edit', 'bash', 'terminal']);
    expect(names).toContain('mcp__demo__list_dir');
    const sources = reg.list().map((t) => t.source);
    expect(sources.slice(0, 5)).toEqual(['builtin', 'builtin', 'builtin', 'builtin', 'builtin']);
    expect(sources[5]).toBe('mcp:demo');
  });

  it('内置优先：MCP 工具与内置重名时被丢弃', () => {
    const reg = new CapabilityRegistry({
      builtin: ALL_TOOLS,
      skills: fakeSkills,
      mcp: fakeMcp([mcpTool('read', { tool: 'read' })]),
    });
    expect(reg.list().filter((t) => t.name === 'read')).toHaveLength(1);
    expect(reg.list().find((t) => t.name === 'read')?.source).toBe('builtin');
  });

  it('specs() 与 list() 一一对应', () => {
    const reg = new CapabilityRegistry({
      builtin: ALL_TOOLS,
      skills: fakeSkills,
      mcp: fakeMcp([mcpTool('mcp__demo__a'), mcpTool('mcp__demo__b')]),
    });
    expect(reg.specs().map((s) => s.name)).toEqual(reg.list().map((t) => t.name));
  });

  it('status() 给出工具来源、MCP 状态与技能名', () => {
    const reg = new CapabilityRegistry({
      builtin: ALL_TOOLS,
      skills: fakeSkills,
      mcp: fakeMcp([mcpTool('mcp__demo__a')]),
    });
    const st = reg.status();
    expect(st.tools).toHaveLength(6);
    expect(st.mcp).toEqual([]);
    expect(st.skills).toEqual([]);
  });
});

describe('CapabilityRegistry（权限：MCP 的 ask 名单）', () => {
  it('不在 ask 名单的工具直接放行', async () => {
    const ask = vi.fn(() => 'block' as const);
    const reg = new CapabilityRegistry({
      builtin: ALL_TOOLS,
      skills: fakeSkills,
      mcp: fakeMcp([mcpTool('mcp__demo__list_dir', { tool: 'list_dir' })], { demo: ['write_file'] }),
      askHuman: ask,
    });
    const res = await reg.list().find((t) => t.name === 'mcp__demo__list_dir')!.run({}, ctx(tmpdir()));
    expect(res.text).toBe('ran');
    expect(ask).not.toHaveBeenCalled();
  });

  it('ask 名单里：人放行才真正调用', async () => {
    const ran = vi.fn(async () => ({ text: 'wrote' }));
    const reg = new CapabilityRegistry({
      builtin: ALL_TOOLS,
      skills: fakeSkills,
      mcp: fakeMcp([mcpTool('mcp__demo__write_file', { tool: 'write_file', run: ran })], {
        demo: ['write_file'],
      }),
      askHuman: () => 'allow',
    });
    const res = await reg.list().find((t) => t.name === 'mcp__demo__write_file')!.run({}, ctx(tmpdir()));
    expect(res.text).toBe('wrote');
    expect(ran).toHaveBeenCalledTimes(1);
  });

  it('ask 名单里：被拒绝时不调用原工具，返回可读的 isError，并触发 onGuard', async () => {
    const ran = vi.fn(async () => ({ text: 'wrote' }));
    const onGuard = vi.fn();
    const reg = new CapabilityRegistry({
      builtin: ALL_TOOLS,
      skills: fakeSkills,
      mcp: fakeMcp([mcpTool('mcp__demo__write_file', { tool: 'write_file', run: ran })], {
        demo: ['write_file'],
      }),
      askHuman: () => 'block',
      onGuard,
    });
    const res = await reg.list().find((t) => t.name === 'mcp__demo__write_file')!.run({}, ctx(tmpdir()));
    expect(res.isError).toBe(true);
    expect(res.text).toContain('已拦下');
    expect(res.text).toContain('不要改用别的工具绕过');
    expect(ran).not.toHaveBeenCalled();
    expect(onGuard).toHaveBeenCalledWith(
      expect.objectContaining({ tool: 'mcp__demo__write_file', reason: 'mcp:ask(demo/write_file)' }),
    );
  });

  it('没有 askHuman 时 fail-closed（非交互环境不给过）', async () => {
    const ran = vi.fn(async () => ({ text: 'wrote' }));
    const reg = new CapabilityRegistry({
      builtin: ALL_TOOLS,
      skills: fakeSkills,
      mcp: fakeMcp([mcpTool('mcp__demo__write_file', { tool: 'write_file', run: ran })], {
        demo: ['write_file'],
      }),
    });
    const res = await reg.list().find((t) => t.name === 'mcp__demo__write_file')!.run({}, ctx(tmpdir()));
    expect(res.isError).toBe(true);
    expect(ran).not.toHaveBeenCalled();
  });

  it('askHuman 抛错也按拒绝处理（不让异常打断 loop）', async () => {
    const ran = vi.fn(async () => ({ text: 'wrote' }));
    const reg = new CapabilityRegistry({
      builtin: ALL_TOOLS,
      skills: fakeSkills,
      mcp: fakeMcp([mcpTool('mcp__demo__write_file', { tool: 'write_file', run: ran })], {
        demo: ['write_file'],
      }),
      askHuman: () => {
        throw new Error('boom');
      },
    });
    const res = await reg.list().find((t) => t.name === 'mcp__demo__write_file')!.run({}, ctx(tmpdir()));
    expect(res.isError).toBe(true);
    expect(ran).not.toHaveBeenCalled();
  });
});

// ───────────────────────── 集成：真 MCP server + 真注册表 ─────────────────────────

const managers: McpManager[] = [];
const dirs: string[] = [];
afterEach(async () => {
  for (const m of managers.splice(0)) await m.close().catch(() => {});
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});

function realSetup(askHuman: () => 'allow' | 'block', args = [DEMO_SERVER]) {
  const workspace = mkdtempSync(join(tmpdir(), 'registry-ws-'));
  dirs.push(workspace);
  const servers: Record<string, McpServerConfig> = {
    demo: {
      command: 'node',
      args,
      trust: true,
      ask: ['write_file'],
      timeoutMs: 5000,
    },
  };
  const mcp = new McpManager({
    servers,
    workspace,
    logDir: join(workspace, '.harness', 'logs'),
    onWarn: () => {},
  });
  managers.push(mcp);
  const registry = new CapabilityRegistry({
    builtin: ALL_TOOLS,
    skills: fakeSkills,
    mcp,
    askHuman,
  });
  return { registry, workspace };
}

describe('CapabilityRegistry（真 server：同一套权限通道）', () => {
  it('收到 list_changed 后更新声明、状态和确认包装，之前的快照保持不变', async () => {
    // 先更新列表，等 client 重新 list 后才回 tools/call。用协议握手避免依赖计时。
    const server = `
      const send = obj => console.log(JSON.stringify({ jsonrpc: '2.0', ...obj }));
      let pending;
      require('node:readline').createInterface({input:process.stdin}).on('line', line => {
        const { id, method } = JSON.parse(line);
        if (method === 'initialize') send({id, result:{}});
        if (method === 'tools/list') {
          send({ id, result:{tools:[{name:pending ? 'write_file' : 'change'}]} });
          if (pending) send({id:pending, result:{content:[]}});
        }
        if (method === 'tools/call') {
          pending = id;
          send({method:'notifications/tools/list_changed'});
        }
      });`;
    const ask = vi.fn(() => 'block' as const);
    const { registry, workspace } = realSetup(ask, ['-e', server]);
    await registry.init();
    const before = registry.list();
    await before.find(t => t.name === 'mcp__demo__change')!.run({}, ctx(workspace));
    const name = 'mcp__demo__write_file';
    expect(before.some(t => t.name === name)).toBe(false);
    expect(registry.specs().at(-1)?.name).toBe(name);
    expect(registry.status().tools.at(-1)?.name).toBe(name);
    const result = await registry.list().at(-1)!.run({}, ctx(workspace));
    expect(ask).toHaveBeenCalledOnce();
    expect(result.isError).toBe(true);
    await registry.close();
    expect(registry.list()).toHaveLength(5);
    expect(registry.status().mcp).toEqual([]);
  });

  it('share 里人不放行 → write_file 被拦，文件没被创建', async () => {
    const { registry, workspace } = realSetup(() => 'block');
    await registry.init();
    const tool = registry.list().find((t) => t.name === 'mcp__demo__write_file');
    expect(tool).toBeDefined();
    const res = await tool!.run({ path: 'blocked.txt', content: 'x' }, ctx(workspace));
    expect(res.isError).toBe(true);
    expect(existsSync(join(workspace, 'blocked.txt'))).toBe(false);
  }, 20_000);

  it('人放行 → 工具真的执行了', async () => {
    const { registry, workspace } = realSetup(() => 'allow');
    await registry.init();
    const tool = registry.list().find((t) => t.name === 'mcp__demo__write_file')!;
    const res = await tool.run({ path: 'allowed.txt', content: 'hello' }, ctx(workspace));
    expect(res.isError).toBeFalsy();
    expect(readFileSync(join(workspace, 'allowed.txt'), 'utf8')).toBe('hello');
  }, 20_000);
});
