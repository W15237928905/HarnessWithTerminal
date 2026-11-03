#!/usr/bin/env node
/**
 * 演示用的最小 MCP server（**fixture**，也是验收演示的主件）。
 *
 *   node scripts/mcp-demo-server.mjs                 # 手动跑：会往 stderr 打一行“就绪”
 *   node scripts/mcp-demo-server.mjs --emit-list-changed
 *
 * 为什么自己写一个：
 *   - 现场断网时 `npx @modelcontextprotocol/server-filesystem` 一定起不来；
 *   - 自动测试需要一个**确定性、可注入故障**的 server（`crash` / `sleep` 就是为此准备的）。
 *
 * 只实现 tools 能力，协议范围与我们的 client 对齐（19 §2.2）。
 * 传输：stdio + 换行分隔 JSON-RPC 2.0。
 */

import { readFileSync, readdirSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';

const EMIT_LIST_CHANGED = process.argv.includes('--emit-list-changed');
const ROOT = process.cwd();
const PROTOCOL_VERSION = '2025-06-18';

/** 工具调用次数（`crash` 之前的统计用得上） */
let calls = 0;

const TOOLS = [
  {
    name: 'list_dir',
    description: '列出某个目录下的条目（默认工作区根）。只读。',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: '相对工作区的目录路径，默认 "."' } },
    },
  },
  {
    name: 'read_file',
    description: '读取一个文本文件的前 4000 字符。只读。',
    inputSchema: {
      type: 'object',
      properties: { path: { type: 'string', description: '相对工作区的文件路径' } },
      required: ['path'],
    },
  },
  {
    name: 'write_file',
    description: '写入/覆盖一个文本文件（需要人确认，见 mcp.json 的 ask 名单）。',
    inputSchema: {
      type: 'object',
      properties: {
        path: { type: 'string', description: '相对工作区的文件路径' },
        content: { type: 'string', description: '文件内容' },
      },
      required: ['path', 'content'],
    },
  },
  {
    name: 'big_output',
    description: '返回很长的文本，用来验证「大结果落盘 + 截断」。',
    inputSchema: {
      type: 'object',
      properties: { lines: { type: 'number', description: '行数，默认 300' } },
    },
  },
  {
    name: 'sleep',
    description: '睡眠若干毫秒后返回，用来验证调用超时。',
    inputSchema: {
      type: 'object',
      properties: { ms: { type: 'number', description: '毫秒，默认 1000' } },
    },
  },
  {
    name: 'crash',
    description: '让 server 直接退出，用来验证「崩溃后工具被摘除」。',
    inputSchema: { type: 'object', properties: {} },
  },
];

function safePath(p) {
  const abs = isAbsolute(p) ? resolve(p) : resolve(ROOT, p);
  const rel = relative(ROOT, abs);
  if (rel.startsWith('..') || isAbsolute(rel)) throw new Error(`路径越界（必须在工作区内）：${p}`);
  return abs;
}

function text(content) {
  return { content: [{ type: 'text', text: String(content) }] };
}

function toolError(message) {
  return { content: [{ type: 'text', text: message }], isError: true };
}

async function callTool(name, args) {
  calls += 1;
  switch (name) {
    case 'list_dir': {
      const dir = safePath(typeof args.path === 'string' ? args.path : '.');
      const entries = readdirSync(dir, { withFileTypes: true })
        .map((e) => (e.isDirectory() ? `${e.name}/` : e.name))
        .sort((a, b) => a.localeCompare(b));
      return text(`目录 ${dir}\n${entries.join('\n') || '(空)'}`);
    }
    case 'read_file': {
      const file = safePath(String(args.path ?? ''));
      const content = readFileSync(file, 'utf8');
      return text(content.length > 4000 ? `${content.slice(0, 4000)}\n…（已截断）` : content);
    }
    case 'write_file': {
      const file = safePath(String(args.path ?? ''));
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, String(args.content ?? ''), 'utf8');
      return text(`已写入 ${file}（${String(args.content ?? '').length} 字符）`);
    }
    case 'big_output': {
      const n = Math.max(1, Math.min(5000, Number(args.lines ?? 300)));
      const lines = Array.from({ length: n }, (_, i) => `line ${String(i + 1).padStart(4, '0')} · ${'x'.repeat(60)}`);
      return text(lines.join('\n'));
    }
    case 'sleep': {
      const ms = Math.max(0, Math.min(10_000, Number(args.ms ?? 1000)));
      await new Promise((r) => setTimeout(r, ms));
      return text(`睡了 ${ms}ms`);
    }
    case 'crash': {
      process.stderr.write('[mcp-demo] crash 工具被调用，主动退出\n');
      process.exit(3);
    }
    default:
      return toolError(`未知工具：${name}`);
  }
}

function reply(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function replyError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function send(msg) {
  process.stdout.write(`${JSON.stringify(msg)}\n`);
}

async function handle(msg) {
  const { id, method, params } = msg;
  if (typeof method !== 'string') return;

  if (method === 'initialize') {
    reply(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: { tools: { listChanged: EMIT_LIST_CHANGED } },
      serverInfo: { name: 'mcp-demo', version: '0.1.0' },
      instructions: '这个 server 只用于演示：list_dir / read_file 只读，write_file 需要人确认。',
    });
    return;
  }

  if (method === 'notifications/initialized') {
    if (EMIT_LIST_CHANGED) {
      setTimeout(() => send({ jsonrpc: '2.0', method: 'notifications/tools/list_changed' }), 50);
    }
    return;
  }

  if (method === 'ping') {
    reply(id, {});
    return;
  }

  if (method === 'tools/list') {
    reply(id, { tools: TOOLS });
    return;
  }

  if (method === 'tools/call') {
    const name = String(params?.name ?? '');
    const args = params?.arguments ?? {};
    try {
      const result = await callTool(name, args);
      reply(id, result);
    } catch (e) {
      // 工具级错误用 isError，不用 JSON-RPC error —— 与规范一致
      reply(id, toolError(e instanceof Error ? e.message : String(e)));
    }
    return;
  }

  if (id !== undefined) replyError(id, -32601, `不支持的方法：${method}`);
}

// ── 主循环：按行读 stdin ────────────────────────────────

let buffer = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', (chunk) => {
  buffer += chunk;
  const parts = buffer.split('\n');
  buffer = parts.pop() ?? '';
  for (const raw of parts) {
    const line = raw.endsWith('\r') ? raw.slice(0, -1) : raw;
    if (line.trim() === '') continue;
    let msg;
    try {
      msg = JSON.parse(line);
    } catch {
      // 非协议输入：只记 stderr，不污染 stdout
      process.stderr.write(`[mcp-demo] 收到非 JSON 行：${line.slice(0, 80)}\n`);
      continue;
    }
    void handle(msg);
  }
});

process.stdin.on('end', () => process.exit(0));

process.stderr.write(`[mcp-demo] 就绪 root=${ROOT} tools=${TOOLS.length}${EMIT_LIST_CHANGED ? ' listChanged=on' : ''}\n`);
