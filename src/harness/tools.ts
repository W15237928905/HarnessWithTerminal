/**
 * 工具面：只给模型四个工具（见 docs/06-tool-surface.md）。
 *
 *   read / write / edit / bash
 *
 * 原则：shell 能干的事不做成工具；能用 read 解决的也不做成工具。
 * `bash` 是唯一接触终端层的工具，而且它的底座是「共享 PTY」，不是 spawn 子进程。
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

import type { TerminalSession } from '../terminal/session.js';
import type { ToolSpec } from './provider/types.js';

export interface ToolContext {
  cwd: string;
  term: TerminalSession;
  /** 输出落盘目录（bash 的完整输出写这里，模型可用 read 回看） */
  logDir: string;
  sessionId: string;
}

export interface ToolResult {
  text: string;
  isError?: boolean;
}

export interface ToolDef {
  name: string;
  description: string;
  schema: Record<string, unknown>;
  run(input: Record<string, unknown>, ctx: ToolContext): Promise<ToolResult>;
}

// ───────────────────────── 路径安全 ─────────────────────────

/** 把相对/绝对路径解析成工作区内的绝对路径；越界直接拒绝。 */
export function resolveInside(cwd: string, p: string): string {
  const abs = isAbsolute(p) ? resolve(p) : resolve(cwd, p);
  const rel = abs.startsWith(cwd.endsWith(sep) ? cwd : cwd + sep) || abs === cwd ? null : abs;
  if (rel !== null) throw new Error(`路径越界（必须在工作区内）：${p}`);
  return abs;
}

// ───────────────────────── read ─────────────────────────

const readTool: ToolDef = {
  name: 'read',
  description:
    '读取文件内容，返回带行号的文本。大文件用 offset/limit 分段读。也可用于读取 bash 落盘的 output_log。',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string', description: '文件路径（相对工作区或绝对，必须在工作区内）' },
      offset: { type: 'number', description: '起始行（1 起，默认 1）' },
      limit: { type: 'number', description: '最多读多少行（默认 200，上限 2000）' },
    },
    required: ['path'],
  },
  async run(input, ctx) {
    const p = resolveInside(ctx.cwd, String(input['path'] ?? ''));
    if (!existsSync(p)) return { text: `文件不存在：${input['path']}`, isError: true };
    if (statSync(p).isDirectory()) return { text: `这是一个目录，不是文件：${input['path']}`, isError: true };

    const content = readFileSync(p, 'utf8');
    const all = content.split(/\r?\n/);
    const offset = Math.max(1, Number(input['offset'] ?? 1));
    const limit = Math.min(2000, Math.max(1, Number(input['limit'] ?? 200)));
    const slice = all.slice(offset - 1, offset - 1 + limit);
    const width = String(offset + slice.length - 1).length;
    const numbered = slice.map((l, i) => `${String(offset + i).padStart(width)}| ${l}`).join('\n');
    const truncated = offset - 1 + slice.length < all.length;
    return {
      text: `${numbered}${truncated ? `\n…（共 ${all.length} 行，已截断；用 offset=${offset + limit} 继续）` : ''}`,
    };
  },
};

// ───────────────────────── write ─────────────────────────

const writeTool: ToolDef = {
  name: 'write',
  description: '写入文件（整文件覆盖），会自动创建父目录。要改已有文件的小片段时优先用 edit。',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      content: { type: 'string' },
    },
    required: ['path', 'content'],
  },
  async run(input, ctx) {
    const p = resolveInside(ctx.cwd, String(input['path'] ?? ''));
    const content = String(input['content'] ?? '');
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, content, 'utf8');
    return { text: `已写入 ${input['path']}（${content.length} 字符，${content.split(/\r?\n/).length} 行）` };
  },
};

// ───────────────────────── edit ─────────────────────────

const editTool: ToolDef = {
  name: 'edit',
  description:
    '在文件里做精确字符串替换。old 必须在文件中恰好出现一次，否则报错（这是为了逼模型给出足够具体的上下文）。',
  schema: {
    type: 'object',
    properties: {
      path: { type: 'string' },
      old: { type: 'string', description: '要被替换的原文（含足够上下文，保证唯一）' },
      new: { type: 'string', description: '替换成的新文本' },
    },
    required: ['path', 'old', 'new'],
  },
  async run(input, ctx) {
    const p = resolveInside(ctx.cwd, String(input['path'] ?? ''));
    if (!existsSync(p)) return { text: `文件不存在：${input['path']}`, isError: true };
    const oldText = String(input['old'] ?? '');
    const newText = String(input['new'] ?? '');
    if (oldText === '') return { text: 'old 不能为空', isError: true };

    const content = readFileSync(p, 'utf8');
    const first = content.indexOf(oldText);
    if (first < 0) return { text: '未找到要替换的文本（old 不匹配）', isError: true };
    if (content.indexOf(oldText, first + 1) >= 0) {
      return { text: 'old 在文件中出现多次，请提供更长的上下文使其唯一', isError: true };
    }
    writeFileSync(p, content.slice(0, first) + newText + content.slice(first + oldText.length), 'utf8');
    return { text: `已替换 ${input['path']}（-${oldText.length} +${newText.length} 字符）` };
  },
};

// ───────────────────────── bash ─────────────────────────

const bashTool: ToolDef = {
  name: 'bash',
  description:
    '在用户与 agent 共享的终端里键入一行并回车，等待结果。' +
    '注意：状态跨调用保持（cwd、环境变量）。若返回 state=running 且 waiting_for_input=true，' +
    '说明进程在等输入，再调用一次 bash 传入要输入的内容即可。输出过长时把完整日志写到 output_log，可用 read 回看。',
  schema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: '要键入终端的一行命令或输入' },
      timeout_ms: { type: 'number', description: '最长等待毫秒数，默认 30000，上限 120000' },
    },
    required: ['command'],
  },
  async run(input, ctx) {
    const command = String(input['command'] ?? '');
    const timeout = Math.min(120_000, Math.max(1_000, Number(input['timeout_ms'] ?? 30_000)));

    const snap = await ctx.term.run(command, { maxWaitMs: timeout, idleMs: 700 });

    // 完整输出落盘，模型需要时可 read
    const logPath = join(ctx.logDir, `${ctx.sessionId}-${Date.now()}.log`);
    try {
      mkdirSync(ctx.logDir, { recursive: true });
      appendFileSync(logPath, snap.text + '\n', 'utf8');
    } catch {
      /* 落盘失败不影响主流程 */
    }

    const tail = snap.lines.slice(-120).join('\n');
    const head = [
      `state=${snap.state}`,
      `exit_code=${snap.exitCode ?? 'null'}`,
      `waiting_for_input=${snap.waitingForInput}`,
      `cwd=${snap.cwd ?? '?'}`,
      `output_log=${logPath}`,
    ].join('  ');

    const body = tail === '' ? '(无输出)' : tail;
    return {
      text: `${head}\n--- output ---\n${body}`,
      ...(snap.exitCode !== undefined && snap.exitCode !== 0 ? { isError: true } : {}),
    };
  },
};

// ───────────────────────── 注册表 ─────────────────────────

export const ALL_TOOLS: ToolDef[] = [readTool, writeTool, editTool, bashTool];

export function toSpecs(tools: ToolDef[] = ALL_TOOLS): ToolSpec[] {
  return tools.map((t) => ({ name: t.name, description: t.description, schema: t.schema }));
}

export function findTool(name: string, tools: ToolDef[] = ALL_TOOLS): ToolDef | undefined {
  return tools.find((t) => t.name === name);
}
