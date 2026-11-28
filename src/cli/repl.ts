/**
 * REPL：把已有的机制、策略、终端资源接上键盘。
 *
 * 交互规格见 docs/04。这里的职责只有三件：
 *   1. 读一行 → 是斜杠命令就执行，否则发给 agent；
 *   2. `Ctrl+T` / `/take` 进入接管（passthrough），`Ctrl+]` 退出并**交还控制权**；
 *   3. 把 agent 的流式输出、工具调用、控制权事件按「三类块」打印出来。
 */

import { loadConfig, describeConfig } from '../config.js';
import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { AnthropicProvider } from '../harness/provider/anthropic.js';
import { buildSystemPrompt, runAgent } from '../harness/loop.js';
import { ALL_TOOLS, resolveKeySequence } from '../harness/tools.js';
import { SkillRegistry } from '../harness/capability/skill.js';
import { McpManager, loadMcpConfig } from '../harness/capability/mcp.js';
import { CapabilityRegistry } from '../harness/capability/registry.js';
import { Policy, MODE_PROFILES, type Mode } from '../harness/policy.js';
import { SessionStore, type SessionMeta } from '../harness/store.js';
import { compactMessages, mergeTurnDelta } from '../harness/context.js';
import { makeTaskTool } from '../harness/subagent.js';
import { RecordingProvider, ReplayProvider } from '../harness/provider/recorder.js';
import { TerminalManager } from '../terminal/manager.js';
import type { TerminalSession } from '../terminal/session.js';
import type { TermEvent } from '../terminal/index.js';
import type { Message, Provider } from '../harness/provider/types.js';
import * as out from './print.js';
import { C } from './print.js';
import { Prompt } from './prompt.js';
import { InputRouter } from './input-router.js';

const HELP = [
  '命令：',
  '  /run <命令>      在默认终端执行一条命令',
  '  /take           进入接管（等价 Ctrl+T）；Ctrl+] 退出并交还控制权',
  '  /screen [n]     打印当前终端快照',
  '  /term [id]      列出终端 / 切换当前终端',
  '  /skill [name]   列出可用技能；给名字则打印该技能正文',
  '  /mcp [restart|stderr <name>]  查看 MCP server 状态 / 重连 / 看它的 stderr',
  '  /tools          列出当前生效的工具面（内置 / mcp 来源）',
  '  /mode [name]    查看或切换协作模式（delegate/share/propose/observe）',
  '  /send <文本>     向当前终端键入文本（不回车）',
  '  /key <name>     发送特殊键（ctrl+c / enter / tab / up / down …）',
  '  /abort          向当前终端发 SIGINT（中断正在跑的命令）',
  '  /help           显示本帮助',
  '  /quit           退出',
  '普通文字 = 发给 agent。',
];

export interface ReplOptions {
  mode?: Mode;
  events?: boolean;
  maxTurns?: number;
  /** agent 的工作区（默认：在项目根目录跑时自动用 ./sandbox） */
  workspace?: string;
  /** 恢复会话：'latest' 或 id 前缀（M3/T14） */
  resume?: string;
  /** 录制模型事件到 `<workspace>/.harness/records/<name>.jsonl`（M3/T17） */
  record?: string;
  /** 用录制文件回放：不联网、不需要 key（M3/T17） */
  replay?: string;
  /** 注册 `task` 工具（默认不注册；M3/T16） */
  subagents?: boolean;
}

type AskResult = { kind: 'line'; value: string } | { kind: 'takeover' } | { kind: 'eof' };

/** @internal 测试用：待注入的「人工介入」通知；version 是本轮读取时的快照。 */
export interface InterventionNotice {
  terminalId: string;
  version: number;
  closed: boolean;
}

interface InterventionState {
  version: number;
  notifiedVersion: number;
  closed: boolean;
  notifiedClosed: boolean;
}

// 明确的 human handback reason。`setup`（配置重放）与 `cli-key`（keys 已单独计数）不在其中；
// 未知 reason 也不计入，避免把程序化/agent 路径误判为人工介入。
const HUMAN_HANDBACK_REASONS = new Set(['handback', 'cli-run', 'cli-send', 'passthrough-exit']);

/**
 * @internal 仅用于测试与 CLI 内部；不是包级公共 API。
 * G2 v1：每个终端独立的「人工介入」版本记录。
 *
 * 只记录事实，不解释人类做了什么；不保存 session，不调用模型。
 * 事件来源由 `TerminalManager.watch()` 提供（终端事件流里的 `stream` 就是终端 id）。
 */
export class InterventionTracker {
  private readonly states = new Map<string, InterventionState>();
  // 终端关闭后仍可能收到一条晚到的 handback（例如 /run exit：先 exit、后 handback）。
  // 只记 id，不保留 Session；晚到事件据此生成“已关闭”通知。
  private readonly closedIds = new Set<string>();

  // 已经生成并确认过 closed 通知的终端：后续晚到/误操作事件不再重复制造 pending。
  private readonly closedDoneIds = new Set<string>();

  /** 吃一条终端/管理器事件；只认 human 的 handback / keys / interrupt。 */
  record(e: TermEvent): void {
    const p = (e.payload ?? {}) as Record<string, unknown>;

    if (e.stream === '__manager__') {
      if (e.type === 'session_closed' && typeof p['id'] === 'string') this.close(p['id']);
      return;
    }

    if (e.type === 'floor') {
      // 只按明确的 human handback reason 归属；agent 的释放走 `released`，不在这里。
      const reason = typeof p['reason'] === 'string' ? p['reason'] : 'handback';
      if (p['type'] === 'handback' && HUMAN_HANDBACK_REASONS.has(reason)) {
        this.mark(e.stream);
      }
      return;
    }

    if (e.type === 'keys' && p['src'] === 'human') {
      this.mark(e.stream);
      return;
    }

    if (e.type === 'interrupt' && p['src'] === 'human') {
      this.mark(e.stream);
    }
  }

  /** 取当前所有未通知的终端快照；closed 表示终端已关闭。 */
  pending(): InterventionNotice[] {
    const out: InterventionNotice[] = [];
    for (const [terminalId, s] of this.states) {
      const versionPending = s.version > s.notifiedVersion;
      const closePending = s.closed && !s.notifiedClosed;
      if (!versionPending && !closePending) continue;
      out.push({ terminalId, version: s.version, closed: s.closed });
    }
    return out.sort((a, b) => a.terminalId.localeCompare(b.terminalId));
  }

  /**
   * 本轮通知成功持久化后调用。
   * 只确认**本轮读取时的 version 快照**；期间新增的介入保留为 pending。
   */
  confirm(notices: InterventionNotice[]): void {
    for (const n of notices) {
      const s = this.states.get(n.terminalId);
      if (!s) continue;
      s.notifiedVersion = Math.max(s.notifiedVersion, n.version);
      if (n.closed) s.notifiedClosed = true;
      if (s.closed && s.notifiedClosed && s.version <= s.notifiedVersion) {
        this.states.delete(n.terminalId);
        this.closedDoneIds.add(n.terminalId);
      }
    }
  }

  private mark(terminalId: string): void {
    if (this.closedDoneIds.has(terminalId)) return;
    const closed = this.closedIds.has(terminalId);
    const s = this.states.get(terminalId) ?? {
      version: 0,
      notifiedVersion: 0,
      closed,
      notifiedClosed: false,
    };
    if (closed) s.closed = true;
    s.version += 1;
    this.states.set(terminalId, s);
  }

  private close(terminalId: string): void {
    this.closedIds.add(terminalId);
    const s = this.states.get(terminalId);
    if (!s) return;
    const pending = s.version > s.notifiedVersion || (s.closed && !s.notifiedClosed);
    if (!pending) {
      this.states.delete(terminalId);
      return;
    }
    s.closed = true;
  }
}

/** @internal 测试用：中性通知；只说明发生过介入，不描述过程、不要求具体动作。 */
export function formatInterventionPrompt(text: string, notices: InterventionNotice[]): string {
  if (notices.length === 0) return text;
  const blocks = notices.map((n) => {
    const lines = [
      '[Human Intervention]',
      '',
      `There has been human intervention on terminal ${n.terminalId}.`,
      'The terminal state may have changed.',
    ];
    if (n.closed) lines.push('That terminal has been closed since then.');
    return lines.join('\n');
  });
  return `${blocks.join('\n\n')}\n\n${text}`;
}

/** 读 package.json 判断当前目录是不是本项目的仓库根。 */
function isHarnessRepo(dir: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string };
    return pkg.name === 'harness-with-terminal';
  } catch {
    return false;
  }
}

/**
 * 决定 agent 的工作区。
 *
 * 安全默认：在项目根目录直接 `npm run dev` 时，**不让 agent 在源码里乱动**——
 * 自动落到 `./sandbox`；如果 sandbox 不存在就创建它。要指向别处就用 `--dir=<dir>`。
 */
function resolveWorkspace(explicit?: string): string {
  if (explicit) return resolve(explicit);
  const cwd = process.cwd();
  if (isHarnessRepo(cwd)) {
    const sandbox = join(cwd, 'sandbox');
    mkdirSync(sandbox, { recursive: true });
    return sandbox;
  }
  return cwd;
}

export async function startRepl(opts: ReplOptions = {}): Promise<void> {
  const workspace = resolveWorkspace(opts.workspace);
  const logDir = join(workspace, '.harness', 'logs');

  // 回放：不联网、不需要 key（决策 D14）；正常启动仍然要求完整配置
  const replayFile =
    opts.replay !== undefined ? join(workspace, '.harness', 'records', `${opts.replay}.jsonl`) : undefined;
  let cfg: ReturnType<typeof loadConfig> | undefined;
  try {
    cfg = loadConfig();
  } catch (e) {
    if (replayFile === undefined) throw e;
  }

  let provider: Provider =
    replayFile !== undefined ? new ReplayProvider(replayFile) : new AnthropicProvider(cfg!);
  const recordFile =
    opts.record !== undefined ? join(workspace, '.harness', 'records', `${opts.record}.jsonl`) : undefined;
  if (recordFile !== undefined) provider = new RecordingProvider(provider, recordFile);

  // 会话记忆（M3/T14）：工作区级；--resume 只恢复对话，终端是新开的（决策 D5）
  const store = new SessionStore({ workspace });
  const resumed = opts.resume !== undefined ? store.load(opts.resume) : undefined;
  if (opts.resume !== undefined && resumed === undefined) {
    out.warn(`没有找到可恢复的会话（${opts.resume}），将以新会话继续`);
  }
  const sessionId = resumed?.meta.id ?? store.newId();
  const sessionMeta: SessionMeta = {
    v: 1,
    id: sessionId,
    createdAt: resumed?.meta.createdAt ?? Date.now(),
    workspace,
    model: provider.model,
  };
  store.ensure(sessionMeta);

  // 技能：只扫描目录、只把「名字 + 一句话 + 路径」塞进系统提示。
  // 正文与目录里的代码/资源**不进内存**，由模型自己 read / bash —— 这就是「skill 不是工具」。
  const skills = new SkillRegistry({
    workspace,
    onWarn: (m) => out.warn(`skill: ${m}`),
  });

  // MCP：client 在这里连上（每个 server 一个子进程）；工具由 registry 统一组装（见下）。
  const mcpCfg = loadMcpConfig(workspace);
  for (const w of mcpCfg.warnings) out.warn(`mcp: ${w}`);
  const mcp = new McpManager({
    servers: mcpCfg.servers,
    workspace,
    logDir: join(workspace, '.harness', 'logs'),
    onWarn: (m) => out.warn(`mcp: ${m}`),
  });

  let pendingProposal: { text: string; reason: string } | undefined;
  const policy = new Policy({
    mode: opts.mode ?? 'share',
    onPropose: (text, reason) => {
      pendingProposal = { text, reason };
    },
    onGuardEvent: (e) => {
      if (e.action === 'block') out.warn(`已拦截：${e.reason}`);
    },
    askHuman: async (r) => {
      out.warn(`需要你确认：${r.reason}\n    ${C.bold}${r.text}${C.reset}`);
      if (r.suggested) out.info(`  建议改成：${r.suggested}`);
      const ans = await askLine(`  [y] 放行 / [Enter] 拒绝 > `);
      return ans.kind === 'line' && /^y(es)?$/i.test(ans.value.trim()) ? 'allow' : 'block';
    },
  });

  // `task` 默认不注册（AGENTS §5：唯一预留的可选工具）；只有 --subagents 才进工具面
  const builtin =
    opts.subagents === true
      ? [
          ...ALL_TOOLS,
          makeTaskTool({
            provider,
            workspace,
            logDir,
            cols: process.stdout.columns ?? 120,
            rows: process.stdout.rows ?? 30,
            attachPolicy: (s) => policy.attach(s),
            maxTurns: opts.maxTurns ?? 12,
          }),
        ]
      : ALL_TOOLS;

  // 工具面的**唯一组装点**：内置 5 个 + MCP 动态工具，且 MCP 的 `ask` 名单走 policy（同一套确认通道）。
  const registry = new CapabilityRegistry({
    builtin,
    skills,
    mcp,
    askHuman: (r) => policy.confirmTool({ tool: r.tool, reason: r.reason }),
    onGuard: (info) => out.warn(`已拦截工具调用：${info.tool}（${info.reason}）`),
  });
  const mcpStatuses = await registry.init();

  // 宿主窗口真实尺寸：PTY 必须与之一致，否则 ConPTY 的退格/擦除会按 120 列坐标系错位（缺陷 #8）
  const hostCols = (): number => process.stdout.columns ?? 120;
  const hostRows = (): number => process.stdout.rows ?? 30;

  const terminals = new TerminalManager({
    cols: hostCols(),
    rows: hostRows(),
    cwd: workspace,
    onCreate: (s) => policy.attach(s),
    onWarn: (m) => out.warn(m),
    ...(opts.events ? { eventDir: join(workspace, '.harness', 'events') } : {}),
  });

  const onHostResize = (): void => {
    terminals.resizeAll(hostCols(), hostRows());
  };
  process.stdout.on('resize', onHostResize);

  // G2 v1：记录每个终端的人工介入；通知在 runTurn 开头注入，持久化成功后才确认消费。
  const interventions = new InterventionTracker();
  terminals.watch((e) => interventions.record(e));

  let current = await terminals.default();
  let history: Message[] = resumed?.messages ?? [];
  let exitResolve: (() => void) | undefined;

  const router = new InputRouter({
    getSession: () => current,
    onExit: () => exitResolve?.(),
  });

  // ── 输入 ───────────────────────────────────────────────

  // chat 阶段只有一个长期存活的 Prompt（保证多行粘贴不丢行）；
  // 进入 passthrough 前必须关掉它（raw mode 与 readline 不能共存）。
  let prompt: Prompt | null = null;
  let takeoverRequested = false;

  function ensurePrompt(): Prompt {
    if (!prompt || prompt.isClosed) {
      prompt = new Prompt('❯ ', {
        onKeypress: (_s, k) => {
          if (k.ctrl && k.name === 't') {
            takeoverRequested = true;
            prompt?.close();
          }
        },
        onSigint: () => {
          current.interrupt('human');
          out.info('已向终端发送 SIGINT（Ctrl+C）');
        },
      });
    }
    return prompt;
  }

  function closePrompt(): void {
    const p: Prompt | null = prompt;
    if (p) p.close();
    prompt = null;
  }

  async function askLine(promptText: string, prefill?: string): Promise<AskResult> {
    takeoverRequested = false;
    const p = ensurePrompt();
    const v = await p.ask({
      promptText,
      ...(prefill !== undefined ? { prefill } : {}),
    });
    if (takeoverRequested) {
      prompt = null;
      return { kind: 'takeover' };
    }
    if (v === null) return { kind: 'eof' };
    return { kind: 'line', value: v };
  }

  /** 人以自己身份操作完之后，把控制权还给 agent（human 的 floor 没有租约，不 handback 会永久占着）。 */
  function handbackToAgent(reason: string): void {
    if (current.floor.owner === 'human') {
      current.floor.handback(reason);
      out.info('（控制权已交还 agent）');
    }
  }

  async function takeOver(): Promise<void> {
    closePrompt();
    if (current.floor.owner !== 'human') current.floor.preempt('cli-takeover');
    // 接管前同步尺寸：窗口可能在会话期间被拖动过。
    // 注意 ConPTY 的 resize 会触发**整屏重绘**（ESC[H），所以：
    //   1) 只在尺寸真的变化时才 resize（resizeAll 内部判断）；
    //   2) 真变化了就先等重绘落地，再清屏+回放+横幅，避免横幅被重绘覆盖（缺陷 #9）。
    if (terminals.resizeAll(hostCols(), hostRows())) {
      await new Promise((r) => setTimeout(r, 120));
    }

    // 清屏 + 回放当前屏幕，让人一眼看到「接管后从哪继续」。
    // 代理信息放**窗口标题**，不占屏幕行：PTY 用绝对行号重绘，屏幕多出额外行就会错位（缺陷 #10）。
    process.stdout.write(`\x1b]0;已接管 ${current.id} · Ctrl+] 交还\x07`);
    process.stdout.write('\x1b[2J\x1b[H');
    const snap = current.snapshot(60);
    if (snap.lines.length > 0) process.stdout.write(snap.lines.join('\n'));
    // 把宿主光标对齐到 PTY 认为的位置，后续绝对定位重绘才会落在正确的行
    const cur = current.cursor();
    process.stdout.write(`\x1b[${cur.y + 1};${cur.x + 1}H`);

    await new Promise<void>((resolve) => {
      exitResolve = resolve;
      router.enter();
    });
    process.stdout.write('\x1b]0;HARNESS\x07');
    out.hr();
    out.event(`你把控制权交还了（${current.id}）`);
  }

  // ── 输出 ───────────────────────────────────────────────

  async function runTurn(text: string): Promise<void> {
    out.assistantStart();
    let started = false;

    // 压缩只作用于「喂给模型」的这一份；落盘（appendTurn）始终是全量历史（决策 D9）
    const forModel = compactMessages(history).messages;
    // G2：在 runTurn 开头取 pending 快照；通知前缀进 prompt，随 user message 持久化。
    const pending = interventions.pending();
    const prompt = formatInterventionPrompt(text, pending);
    const result = await runAgent({
      provider,
      system: buildSystemPrompt({
        cwd: workspace,
        shell: current.shell.file,
        platform: process.platform,
        skillsText: skills.promptSection(),
        mcpText: mcp.instructionsText(),
      }),
      prompt,
      messages: forModel,
      tools: registry.list(),
      ctx: { cwd: workspace, terminals, logDir: join(workspace, '.harness', 'logs') },
      maxTurns: opts.maxTurns ?? 24,
      callbacks: {
        onText: (delta) => {
          if (!started) {
            process.stdout.write('  ');
            started = true;
          }
          out.assistantDelta(delta);
        },
        onToolCall: (name, input) => {
          const args = (input ?? {}) as Record<string, unknown>;
          const brief =
            name === 'bash'
              ? `${String(args['command'] ?? '')}${args['terminal'] ? `  [${String(args['terminal'])}]` : ''}`
              : JSON.stringify(input);
          out.toolCall(name, brief);
        },
        onToolResult: (name, res, input) => {
          // 注意：模型可能在一轮里发出**多个** bash 调用，流式回调会把 onToolCall 全部先触发，
          // 再逐条触发 onToolResult。用「最近一次」的变量会把前一条命令显示错（缺陷 #4），
          // 所以这里直接用该次调用的 input 取命令。
          const args = (input ?? {}) as Record<string, unknown>;
          if (name === 'bash' && res.text.startsWith('terminal_id=')) {
            const head = res.text.split('\n')[0] ?? '';
            const get = (k: string): string | undefined => new RegExp(`${k}=([^ ]+)`).exec(head)?.[1];
            const exitRaw = get('exit_code');
            const body = res.text.split('--- output ---')[1]?.trim() ?? '';
            out.commandBlock({
              terminalId: get('terminal_id') ?? current.id,
              command: String(args['command'] ?? ''),
              output: body,
              ...(exitRaw && exitRaw !== 'null' ? { exitCode: Number(exitRaw) } : {}),
              ...(get('state') ? { state: get('state')! } : {}),
              ...(get('reason') ? { reason: get('reason')! } : {}),
            });
          } else {
            out.toolResult(res.text, res.isError === true);
          }
        },
      },
    });

    // D1 修复：把「本轮新增」拼回**全量**历史，避免压缩结果泄漏进落盘 / --resume
    history = mergeTurnDelta(history, forModel, result.messages);
    store.appendTurn(sessionId, history);
    // 只有 appendTurn 成功返回后才确认消费；失败时 pending 留到下一轮。
    interventions.confirm(pending);
    process.stdout.write('\n');
    out.info(
      `turns=${result.turns} stop=${result.stopReason} tokens=${result.usage.inputTokens}/${result.usage.outputTokens}`,
    );
  }

  // ── 命令 ───────────────────────────────────────────────

  async function handle(raw: string): Promise<boolean> {
    const [cmd, ...rest] = raw.trim().split(/\s+/);
    const arg = rest.join(' ');
    switch (cmd) {
      case '/quit':
      case '/exit':
        return false;
      case '/help':
        for (const l of HELP) out.info(l);
        return true;
      case '/take':
        await takeOver();
        return true;
      case '/mode': {
        if (!arg) {
          out.info(policy.describe());
          out.info(`可选：${Object.keys(MODE_PROFILES).join(' / ')}`);
          return true;
        }
        if (!(arg in MODE_PROFILES)) {
          out.error(`未知模式：${arg}`);
          return true;
        }
        policy.setMode(arg as Mode);
        policy.attach(current);
        out.event(`模式切换为 ${arg}（${MODE_PROFILES[arg as Mode].label}）`);
        return true;
      }
      case '/term': {
        if (!arg) {
          const list = terminals.list();
          if (list.length === 0) out.info('没有终端');
          for (const t of list) {
            // ▶ = 当前操作的终端；* = 默认终端（两个标记分开，避免切换后误以为没切成功）
            const cur = t.id === current.id ? '▶' : ' ';
            const def = t.isDefault ? '*' : ' ';
            out.info(`${cur}${def} ${t.id} ${t.name ?? ''} state=${t.state} ${t.command ?? ''}`);
          }
          out.info('  ▶ = 当前终端   * = 默认终端');
          return true;
        }
        const found = terminals.get(arg);
        if (!found) {
          out.error(`找不到终端：${arg}`);
          return true;
        }
        current = found;
        policy.attach(current);
        out.event(`当前终端切换为 ${current.id}`);
        return true;
      }
      case '/skill': {
        // 每次先 refresh：会话期间新写的技能立刻可见（不用重启）
        const list = skills.refresh();
        if (!arg) {
          if (list.length === 0) {
            out.info('没有技能。放一个 .harness/skills/<name>/SKILL.md 就会出现。');
            return true;
          }
          for (const s of list) {
            const lines = readFileSync(s.entry, 'utf8').split(/\r?\n/).length;
            const tools =
              s.allowedTools !== undefined ? `  allowed-tools=${s.allowedTools.join(',')}` : '';
            out.info(`${s.name}  (${lines} 行)${tools}`);
            out.info(`   ${s.description}`);
            out.info(`   ${s.entry}`);
            if (s.locals.length > 0) out.info(`   目录内还有：${s.locals.join(', ')}`);
          }
          out.info('（正文由模型自己 read；这里只列目录）');
          return true;
        }
        const one = skills.get(arg);
        if (!one) {
          out.error(`没有技能：${arg}`);
          return true;
        }
        out.info(`${one.name} → ${one.entry}`);
        for (const l of readFileSync(one.entry, 'utf8').split(/\r?\n/).slice(0, 80)) {
          out.info(`  ${l}`);
        }
        return true;
      }
      case '/mcp': {
        const parts = arg.split(/\s+/).filter((s) => s !== '');
        const sub = parts[0] ?? '';
        if (sub === '') {
          const list = mcp.status();
          if (list.length === 0) {
            out.info('没有 MCP server。可在 .harness/mcp.json 里声明（见 docs/handoff/19 §4.3）。');
            return true;
          }
          for (const s of list) {
            if (s.state === 'connected') {
              out.info(
                `${s.name}: connected  tools=${s.tools}${s.serverInfo !== undefined ? `  ${s.serverInfo}` : ''}`,
              );
            } else {
              out.info(`${s.name}: ${s.state}  ${s.error}`);
            }
          }
          out.info('命令：/mcp restart <name>   /mcp stderr <name>');
          return true;
        }
        if (sub === 'restart') {
          const name = parts[1];
          if (name === undefined) {
            out.error('用法：/mcp restart <name>');
            return true;
          }
          try {
            const st = await mcp.restart(name);
            registry.refresh();
            if (st.state === 'connected') out.event(`mcp ${name} 已重连，${st.tools} 个工具`);
            else out.warn(`mcp ${name} 仍不可用：${st.error}`);
          } catch (e) {
            out.error(e instanceof Error ? e.message : String(e));
          }
          return true;
        }
        if (sub === 'stderr') {
          const name = parts[1];
          if (name === undefined) {
            out.error('用法：/mcp stderr <name>');
            return true;
          }
          const lines = mcp.stderrTail(name);
          if (lines.length === 0) out.info(`（${name} 没有 stderr 输出）`);
          for (const l of lines) out.info(`  ${l}`);
          return true;
        }
        out.error(`未知子命令：${sub}`);
        return true;
      }
      case '/tools': {
        const st = registry.status();
        out.info(`当前工具面：${st.tools.length} 个`);
        for (const t of st.tools) out.info(`  ${t.source === 'builtin' ? '内置 ' : 'mcp  '} ${t.name}`);
        if (st.mcp.length > 0) {
          out.info('MCP server：');
          for (const s of st.mcp) {
            out.info(
              s.state === 'connected'
                ? `  ${s.name}: connected · ${s.tools} 个工具`
                : `  ${s.name}: ${s.state} · ${s.error}`,
            );
          }
        }
        if (st.skills.length > 0) out.info(`技能（不占工具面）：${st.skills.join(', ')}`);
        out.info('MCP 的 ask 名单里的工具，在 share 模式会先问你；delegate/observe 直接拦。');
        return true;
      }
      case '/screen': {
        const n = Number(arg) || 40;
        const snap = current.snapshot(n);
        out.info(`[${current.id}] state=${snap.state} exit=${snap.exitCode ?? '-'}`);
        for (const l of snap.lines) console.log(`  ${l}`);
        return true;
      }
      case '/run': {
        if (!arg) {
          out.error('用法：/run <命令>');
          return true;
        }
        if (current.status().state === 'exited') {
          out.warn('当前终端已关闭；请用 /term 切回可用终端。');
          return true;
        }
        // 人主动敲的命令，走 human 提交（绕过策略），与 agent 的 bash 区分开
        const { submit, snapshot } = await current.submitAndRead('human', arg, { maxWaitMs: 60_000 });
        if (submit.status === 'blocked') {
          out.warn(`未执行：${submit.reason}`);
          return true;
        }
        out.commandBlock({
          terminalId: current.id,
          command: submit.text,
          output: snapshot.lines.join('\n'),
          ...(snapshot.exitCode !== undefined ? { exitCode: snapshot.exitCode } : {}),
          ...(snapshot.state ? { state: snapshot.state } : {}),
        });
        // 人自己跑完后必须交还控制权：human 的 floor 没有租约、不会过期，
        // 忘了 handback 会让 agent 之后每一步都被 floor:human-owns 拦住（缺陷 #5）。
        handbackToAgent('cli-run');
        return true;
      }
      case '/send': {
        current.write('human', arg);
        out.event(`已向终端键入：${arg}`);
        handbackToAgent('cli-send');
        return true;
      }
      case '/key': {
        const seq = resolveKeySequence(arg);
        if (seq === null) {
          out.error(`不认识的键：${arg}`);
          return true;
        }
        current.keys('human', seq);
        out.event(`已发送按键 ${arg}`);
        handbackToAgent('cli-key');
        return true;
      }
      case '/abort': {
        current.interrupt('human');
        out.event('已向终端发送 SIGINT');
        return true;
      }
      default:
        out.error(`未知命令：${cmd}（/help 查看）`);
        return true;
    }
  }

  // ── 主循环 ─────────────────────────────────────────────

  out.hr();
  if (cfg !== undefined) out.info(describeConfig(cfg));
  out.info(`工作区：${workspace}${isHarnessRepo(workspace) ? '  ⚠ 这是项目源码目录，agent 可能改到自己的代码' : ''}`);
  out.info(`终端 ${current.id} · shell=${current.shell.file}`);
  out.info(
    resumed !== undefined
      ? `会话 ${sessionId}（已恢复 ${resumed.turns} 轮；记忆在 .harness/sessions/）`
      : `会话 ${sessionId}（记忆在 .harness/sessions/）`,
  );
  if (recordFile !== undefined) out.info(`录制：${recordFile}`);
  if (replayFile !== undefined) out.info(`回放：${replayFile}（模型不联网，工具仍真执行）`);
  if (opts.subagents === true) out.info('子代理：已启用（task 工具在工具面里）');
  out.info(policy.describe());
  for (const s of mcpStatuses) {
    out.info(
      s.state === 'connected'
        ? `mcp ${s.name}: connected · ${s.tools} 个工具${s.serverInfo !== undefined ? ` · ${s.serverInfo}` : ''}`
        : `mcp ${s.name}: ${s.state} · ${s.error}`,
    );
  }
  out.info('输入 /help 看命令；Ctrl+T 或 /take 接管终端。');
  out.hr();

  try {
    for (;;) {
      const proposal = pendingProposal;
      pendingProposal = undefined;
      if (proposal) {
        out.event(`agent 提议执行：${proposal.text}`);
        out.info('  已填入输入行：回车 = 以你的身份执行；可以直接编辑；改成别的内容则作为对话发给 agent。');
      }
      const ans = await askLine(
        proposal ? `${C.cyan}❯ ${C.reset}` : '❯ ',
        proposal ? `/run ${proposal.text}` : undefined,
      );

      if (ans.kind === 'eof') break;
      if (ans.kind === 'takeover') {
        await takeOver();
        continue;
      }

      const text = ans.value.trim();
      if (text === '') continue;

      if (text.startsWith('/')) {
        const keep = await handle(text);
        if (!keep) break;
        continue;
      }

      try {
        await runTurn(text);
      } catch (e) {
        out.error(`这一轮失败：${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } finally {
    if (router.currentMode === 'passthrough') router.exit();
    process.stdout.removeListener('resize', onHostResize);
    closePrompt();
    await registry.close();
    await terminals.killAll();
    out.info('已退出。');
  }
}
