/**
 * 工具面：五个工具（见 docs/06-tool-surface.md）。
 *
 *   read / write / edit      文件
 *   bash                     执行：在某个终端会话里键入一行并等待
 *   terminal                 生命周期：create / list / read / keys / kill
 *
 * 原则：shell 能干的事不做成工具；执行与生命周期是两件事，分成两个工具。
 *
 * 注意：Agent 是终端的主要使用者（大量执行命令），人只是轻度介入（看一眼、敲一条、Ctrl+C）。
 * 所以默认会话是「懒创建 + 常驻」，而 `terminal` 工具让 Agent 能自己开隔离会话跑长任务。
 */

import { existsSync, mkdirSync, readFileSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, isAbsolute, join, resolve, sep } from 'node:path';

import type { TerminalManager, TerminalSession } from '../terminal/index.js';
import type { ToolSpec } from './provider/types.js';

export interface ToolContext {
  signal?: AbortSignal;
  onActive?: (session: TerminalSession) => void;
  cwd: string;
  terminals: TerminalManager;
  /** 输出落盘目录（bash 的完整输出写这里，模型可用 read 回看） */
  logDir: string;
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
  const prefix = cwd.endsWith(sep) ? cwd : cwd + sep;
  if (abs !== cwd && !abs.startsWith(prefix)) {
    throw new Error(`路径越界（必须在工作区内）：${p}`);
  }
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

/** 把 CRLF 归一化成 LF（用于跨平台匹配）。 */
function toLf(s: string): string {
  return s.replace(/\r\n/g, '\n');
}

/** 把 LF 文本转成目标文件的换行风格。 */
function withEol(text: string, crlf: boolean): string {
  const lf = toLf(text);
  return crlf ? lf.replace(/\n/g, '\r\n') : lf;
}

/**
 * 在 content 中定位 oldText，**容忍行尾差异**（文件是 CRLF、模型给的是 LF）。
 *
 * 为什么需要：`read` 按 `/\r?\n/` 拆行，模型看到的是 LF；而工作区文件在
 * `core.autocrlf=true` 的 Windows 上是 CRLF。若直接 `indexOf` 精确匹配，
 * `edit` 必然失败（实测缺陷）。
 *
 * 返回原文中的 `[start, end)`；找不到返回 null。
 */
function locateOld(content: string, oldText: string): { start: number; end: number } | null {
  const exact = content.indexOf(oldText);
  if (exact >= 0) return { start: exact, end: exact + oldText.length };

  const normContent = toLf(content);
  const normOld = toLf(oldText);
  const idx = normContent.indexOf(normOld);
  if (idx < 0) return null;

  // 归一化下标 → 原文下标（跳过 CRLF 里的 CR）
  const map: number[] = [];
  for (let i = 0; i < content.length; i++) {
    if (content[i] === '\r' && content[i + 1] === '\n') continue;
    map.push(i);
  }
  map.push(content.length);

  return { start: map[idx]!, end: map[idx + normOld.length - 1]! + 1 };
}

const editTool: ToolDef = {
  name: 'edit',
  description:
    '在文件里做精确字符串替换。old 必须在文件中恰好出现一次，否则报错（这是为了逼模型给出足够具体的上下文）。行尾差异（CRLF/LF）会被容忍。',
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
    const normContent = toLf(content);
    const normOld = toLf(oldText);

    const firstNorm = normContent.indexOf(normOld);
    if (firstNorm < 0) {
      return { text: '未找到要替换的文本（old 不匹配；已忽略 CRLF/LF 差异）', isError: true };
    }
    if (normContent.indexOf(normOld, firstNorm + 1) >= 0) {
      return { text: 'old 在文件中出现多次，请提供更长的上下文使其唯一', isError: true };
    }

    const located = locateOld(content, oldText);
    if (!located) return { text: '未找到要替换的文本（old 不匹配）', isError: true };

    const crlf = content.includes('\r\n');
    const replacement = withEol(newText, crlf);
    writeFileSync(p, content.slice(0, located.start) + replacement + content.slice(located.end), 'utf8');
    return {
      text: `已替换 ${input['path']}（-${oldText.length} +${newText.length} 字符${crlf ? '，CRLF 已保持' : ''}）`,
    };
  },
};

// ───────────────────────── bash ─────────────────────────

/** 解析 bash 的目标终端：省略→默认；'new'→新建；否则按 id/name 查。 */
async function resolveTarget(
  ctx: ToolContext,
  ref: unknown,
): Promise<{ session: TerminalSession } | { error: string }> {
  if (ref === 'new') {
    const session = await ctx.terminals.create();
    return { session };
  }
  if (typeof ref === 'string' && ref !== '') {
    const found = ctx.terminals.get(ref);
    if (!found) {
      const names = ctx.terminals.list().map((t) => t.name ?? t.id).join(', ') || '(没有终端)';
      return { error: `找不到终端：${ref}。现有：${names}` };
    }
    return { session: found };
  }
  return { session: await ctx.terminals.default() };
}

const bashTool: ToolDef = {
  name: 'bash',
  description:
    '在终端里键入一行并回车，等待结果。默认使用「默认终端」；传 terminal:"new" 可新开一个隔离终端，' +
    '传 terminal:"<id|name>" 可指定。终端是有状态的：cwd 与环境变量跨调用保持，不要写 `cd x && y`。' +
    'state=running 表示可能仍在执行，waiting_for_input 是提示，先核实前台程序再发送输入。' +
    '输出过长时完整日志在 output_log 里，用 read 回看。',
  schema: {
    type: 'object',
    properties: {
      command: { type: 'string', description: '要键入终端的一行命令或输入' },
      terminal: {
        type: 'string',
        description: '目标终端：省略=默认终端；"new"=新建一个；或已有终端的 id/name',
      },
      timeout_ms: { type: 'number', description: '最长等待毫秒数，默认 30000，上限 120000' },
    },
    required: ['command'],
  },
  async run(input, ctx) {
    const command = String(input['command'] ?? '');
    const requested = Number(input['timeout_ms']);
    const timeout = Number.isFinite(requested) ? Math.min(120_000, Math.max(1_000, requested)) : 30_000;

    const target = await resolveTarget(ctx, input['terminal']);
    if ('error' in target) return { text: target.error, isError: true };
    const session = target.session;
    if (ctx.signal?.aborted) return { text: '人工介入，命令未提交。', isError: true };
    ctx.onActive?.(session);

    const { submit, snapshot: snap } = await session.run(command, { maxWaitMs: timeout, idleMs: 700, signal: ctx.signal });
    if (ctx.signal?.aborted) {
      const status = submit.status === 'submitted' ? '命令已提交，结果未知，请先核实，勿直接重跑' : '命令未提交';
      return { text: `terminal_id=${session.id}  state=interrupted\n人工介入，${status}。`, isError: true };
    }

    // 被控制权或策略拦截：不执行，把原因如实回给模型
    if (submit.status === 'blocked') {
      const reason = submit.reason;
      // 实测缺陷 #2：模型被 guard 拦住后会「拆成等价命令」绕过（如 Remove-Item 去掉 -Recurse）。
      // 机制上没有完美办法（规则是字面匹配），这里至少把「不许绕」写成硬约束，并给出申诉路径。
      const hint = reason === 'floor:human-draft'
        ? '人可能留下了未提交的输入。请提醒用户接管处理，不要代按回车或重试。'
        : reason.startsWith('guard:')
        ? '（命令未执行：被安全策略拦截。**不要用等价改写绕过**——拆分命令、换用别的命令或脚本、改路径写法来达成同一效果都不允许。' +
          '如确需执行，请让用户接管终端（Ctrl+T / 人自己运行）或切换协作模式。）'
        : reason === 'mode:propose'
          ? '（命令未执行：已作为**提案**交给用户——它会出现在用户的输入行里，等待用户确认或修改后执行。' +
            '不要重试同一条命令，也不要改用等价命令；本轮可以先结束，等用户处理。）'
          : reason.startsWith('mode:')
            ? '（命令未执行：当前模式不允许 agent 提交命令（观察模式）。可以继续用 read / terminal 工具查看现状，或把动作交给用户。）'
            : '（命令未执行：终端控制权不在 agent 手上。等用户交还，或用 terminal read 查看终端现状。）';
      return {
        text: `terminal_id=${session.id}  state=blocked  reason=${reason}\n${hint}`,
        isError: true,
      };
    }

    const logPath = join(ctx.logDir, `${session.id}-${Date.now()}.log`);
    try {
      mkdirSync(ctx.logDir, { recursive: true });
      appendFileSync(logPath, snap.text + '\n', 'utf8');
    } catch {
      /* 落盘失败不影响主流程 */
    }

    const tail = snap.lines.slice(-120).join('\n');
    const head = [
      `terminal_id=${session.id}`,
      ...(session.name ? [`terminal_name=${session.name}`] : []),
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

// ───────────────────────── terminal ─────────────────────────

const KEY_MAP: Record<string, string> = {
  'ctrl+c': '\x03',
  'ctrl+d': '\x04',
  'ctrl+z': '\x1a',
  'ctrl+l': '\x0c',
  enter: '\r',
  tab: '\t',
  esc: '\x1b',
  up: '\x1b[A',
  down: '\x1b[B',
  right: '\x1b[C',
  left: '\x1b[D',
  home: '\x1b[H',
  end: '\x1b[F',
};

export function resolveKeySequence(name: string): string | null {
  const key = name.trim().toLowerCase();
  return Object.hasOwn(KEY_MAP, key) ? KEY_MAP[key]! : null;
}

const terminalTool: ToolDef = {
  name: 'terminal',
  description:
    '管理终端会话（只管生命周期，执行命令请用 bash）。' +
    'action=create 新建（可给 name/cwd；也可给 profile/setup/env 换环境）；list 列出所有终端；' +
    'read 读取某个终端的屏幕快照；' +
    'keys 发送特殊键（ctrl+c / enter / tab / up / down / esc 等）；kill 销毁。' +
    '终端名或 id 都可以用来指定；省略 id 时作用于默认终端。',
  schema: {
    type: 'object',
    properties: {
      action: { type: 'string', enum: ['create', 'list', 'read', 'keys', 'kill'] },
      id: { type: 'string', description: '终端 id 或 name；省略时用默认终端（list/create 除外）' },
      name: { type: 'string', description: 'create 时给终端起个短名字，如 build / server' },
      cwd: { type: 'string', description: 'create 时的初始目录（省略则继承默认终端当前目录）' },
      profile: {
        type: 'string',
        description: 'create 时使用 .harness/env.json 里声明的命名环境（如 py / node20）',
      },
      setup: {
        type: 'string',
        description: 'create 后重放一次的命令（如 "source .venv/bin/activate"）；失败会在返回值里说明',
      },
      env: {
        type: 'object',
        description: 'create 时覆盖的环境变量（键值都是字符串），只对这一台终端生效',
      },
      lines: { type: 'number', description: 'read 时返回多少行，默认 60' },
      keys: { type: 'string', description: 'keys 时发送哪个键，如 ctrl+c' },
    },
    required: ['action'],
  },
  async run(input, ctx) {
    const action = String(input['action'] ?? '');
    const idArg = typeof input['id'] === 'string' && input['id'] !== '' ? String(input['id']) : undefined;

    const pickSession = async (): Promise<{ session: TerminalSession } | { error: string }> => {
      if (idArg) {
        const s = ctx.terminals.get(idArg);
        return s ? { session: s } : { error: `找不到终端：${idArg}` };
      }
      const s = await ctx.terminals.default();
      return { session: s };
    };

    switch (action) {
      case 'create': {
        const name = typeof input['name'] === 'string' ? String(input['name']) : undefined;
        const cwd = typeof input['cwd'] === 'string' ? String(input['cwd']) : undefined;
        const profile =
          typeof input['profile'] === 'string' && input['profile'] !== ''
            ? String(input['profile'])
            : undefined;
        const setup =
          typeof input['setup'] === 'string' && input['setup'] !== '' ? String(input['setup']) : undefined;
        const envRaw = input['env'];
        const env =
          envRaw !== null && typeof envRaw === 'object' && !Array.isArray(envRaw)
            ? Object.fromEntries(
                Object.entries(envRaw as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
              )
            : undefined;

        const { session: created, setupError } = await ctx.terminals.createWithSetup({
          ...(name !== undefined ? { name } : {}),
          ...(cwd !== undefined ? { cwd } : {}),
          ...(profile !== undefined ? { profile } : {}),
          ...(setup !== undefined ? { setup } : {}),
          ...(env !== undefined ? { env } : {}),
        }, 'agent', ctx.signal, ctx.onActive);
        const info = ctx.terminals.list().find((t) => t.id === created.id);
        const bits = [
          `已创建终端 id=${created.id}`,
          name !== undefined ? `name=${name}` : '',
          `shell=${created.shell.file}`,
          profile !== undefined ? `profile=${profile}` : '',
          `env_fingerprint=${info?.envFingerprint ?? '?'}`,
          // 用 manager 的 info（OSC 没报 cwd 时回退到创建时的 cwd），不要回读 status().cwd——
          // 那是异步上报的，刚 spawn 完经常还没有（M2 手工测试 D1/D3 复现过）。
          info?.cwd !== undefined ? `cwd=${info.cwd}` : '',
        ].filter(Boolean);
        if (setupError) return { text: `${bits.join('  ')}\n${setupError}`, isError: true };
        return { text: bits.join('  ') };
      }
      case 'list': {
        const items = ctx.terminals.list();
        if (items.length === 0) return { text: '当前没有任何终端（第一次用 bash 时会自动创建默认终端）' };
        const lines = items.map((t) => {
          const bits = [
            `${t.isDefault ? '*' : ' '} ${t.id}`,
            t.name ? `name=${t.name}` : '',
            `state=${t.state}`,
            t.command ? `cmd=${t.command.slice(0, 40)}` : '',
            t.cwd ? `cwd=${t.cwd}` : '',
            `via=${t.detectedBy}`,
          ].filter(Boolean);
          return bits.join('  ');
        });
        return { text: `共 ${items.length} 个终端：\n${lines.join('\n')}` };
      }
      case 'read': {
        const picked = await pickSession();
        if ('error' in picked) return { text: picked.error, isError: true };
        if (picked.session.humanDraft) return { text: '人可能留有未提交的输入，暂不展示屏幕，请用户先接管处理。', isError: true };
        const n = Math.min(500, Math.max(1, Number(input['lines'] ?? 60)));
        if (ctx.signal?.aborted) return { text: '已取消读取。', isError: true };
        ctx.onActive?.(picked.session);
        const snap = await picked.session.observe(n);
        if (ctx.signal?.aborted) return { text: '已取消读取。', isError: true };
        // OSC cwd 是异步上报的；未上报时回退到 manager 记录的创建目录
        const info = ctx.terminals.list().find((t) => t.id === picked.session.id);
        const cwd = snap.cwd ?? info?.cwd ?? '?';
        return {
          text: `terminal_id=${picked.session.id}  state=${snap.state}  waiting_for_input=${snap.waitingForInput}  exit_code=${snap.exitCode ?? 'null'}  cwd=${cwd}\n--- screen ---\n${snap.lines.join('\n') || '(空屏)'}`,
        };
      }
      case 'keys': {
        const picked = await pickSession();
        if ('error' in picked) return { text: picked.error, isError: true };
        if (ctx.signal?.aborted) return { text: '人工介入，按键未发送。', isError: true };
        ctx.onActive?.(picked.session);
        const keyName = String(input['keys'] ?? '');
        const seq = resolveKeySequence(keyName);
        if (seq === null) {
          return { text: `不认识的键：${keyName}。可用：${Object.keys(KEY_MAP).join(', ')}`, isError: true };
        }
        try {
          picked.session.keys('agent', seq);
        } catch (e) {
          return { text: `按键未发送：${e instanceof Error ? e.message : String(e)}`, isError: true };
        }
        return { text: `已向 ${picked.session.id} 发送 ${keyName}` };
      }
      case 'kill': {
        if (!idArg) return { text: 'kill 需要显式指定 id（避免误杀默认终端）', isError: true };
        if (ctx.terminals.get(idArg)?.humanDraft) return { text: '终端可能有人工草稿，不能关闭。', isError: true };
        const ok = await ctx.terminals.kill(idArg);
        return ok ? { text: `已销毁终端 ${idArg}` } : { text: `找不到终端：${idArg}`, isError: true };
      }
      default:
        return { text: `未知 action：${action}`, isError: true };
    }
  },
};

// ───────────────────────── 注册表 ─────────────────────────

export const ALL_TOOLS: ToolDef[] = [readTool, writeTool, editTool, bashTool, terminalTool];

export function toSpecs(tools: ToolDef[] = ALL_TOOLS): ToolSpec[] {
  return tools.map((t) => ({ name: t.name, description: t.description, schema: t.schema }));
}

export function findTool(name: string, tools: ToolDef[] = ALL_TOOLS): ToolDef | undefined {
  return tools.find((t) => t.name === name);
}
