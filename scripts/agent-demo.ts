/**
 * 端到端演示：真实模型 + 真实终端（可多个）。
 *
 *   npm run agent -- "帮我看看这个项目有多少个 ts 文件"
 *
 * 这是整个项目的第一处「哇」：模型通过 bash 在**用户能看见的终端**里干活，
 * 并且可以自己 `terminal create` 开隔离终端跑长任务。
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import { loadConfig, describeConfig } from '../src/config.js';
import { AnthropicProvider } from '../src/harness/provider/anthropic.js';
import { buildSystemPrompt, runAgent } from '../src/harness/loop.js';
import { ALL_TOOLS } from '../src/harness/tools.js';
import { SkillRegistry } from '../src/harness/capability/skill.js';
import { McpManager, loadMcpConfig } from '../src/harness/capability/mcp.js';
import { CapabilityRegistry } from '../src/harness/capability/registry.js';
import { TerminalManager } from '../src/terminal/manager.js';
import { Policy, type Mode } from '../src/harness/policy.js';

const ARGV = process.argv.slice(2);

if (ARGV.some((a) => a === '--workspace' || a.startsWith('--workspace='))) {
  console.error('--workspace 已删除；请用 --dir=<path> 指定工作区。');
  process.exit(1);
}

/** `--name=value`；npm 11 会把自定义 flag 丢进 npm_config_<name> 环境变量，这里兜底。 */
const argOf = (name: string): string | undefined => {
  const eq = ARGV.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const env = process.env[`npm_config_${name}`];
  return env !== undefined && env !== '' && env !== 'true' ? env : undefined;
};

const WANT_EVENTS = ARGV.includes('--events') || process.env['npm_config_events'] === 'true';
const EVENT_DIR = '.harness/events';

/** `--dir=<path>` 显式指定工作区；否则按老规则推导。 */
const WORKSPACE = (() => {
  const explicit = argOf('dir');
  if (explicit !== undefined && explicit !== '') return resolve(explicit);
  const cwd = process.cwd();
  const sandbox = join(cwd, 'sandbox');
  try {
    const pkg = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8')) as { name?: string };
    if (pkg.name === 'harness-with-terminal' && existsSync(sandbox)) return sandbox;
  } catch {
    /* 不是项目根目录就用当前目录 */
  }
  return cwd;
})();
const MODE = (argOf('mode') ?? 'share') as Mode;

const PROMPT =
  ARGV.filter((a) => !a.startsWith('--')).join(' ').trim() ||
  '用 bash 看看当前目录有哪些文件，然后数一下 src 目录下有多少个 .ts 文件，最后用两句话总结。';

const DIM = '\x1b[2m';
const CYAN = '\x1b[36m';
const YELLOW = '\x1b[33m';
const GREEN = '\x1b[32m';
const RED = '\x1b[31m';
const RESET = '\x1b[0m';

function indent(text: string, prefix: string): string {
  return text
    .split('\n')
    .map((l) => prefix + l)
    .join('\n');
}

async function main(): Promise<void> {
  const cfg = loadConfig();
  console.log(`${DIM}${describeConfig(cfg)}${RESET}`);

  const policy = new Policy({
    mode: MODE,
    askHuman: async (r) => {
      console.log(`${YELLOW}⚠ 需要确认：${r.reason}${RESET}  ${r.text}`);
      if (r.suggested) console.log(`${DIM}  建议改成：${r.suggested}${RESET}`);
      console.log(`${DIM}  非交互模式，按拒绝处理（真实 CLI 会在这里问你）${RESET}`);
      return 'block' as const;
    },
    onPropose: (pText) => console.log(`${CYAN}▸ 提案${RESET} ${pText} ${DIM}(等待人放行)${RESET}`),
    onGuardEvent: (e) => console.log(`${RED}⚠ ${e.action}${RESET} ${DIM}${e.reason}${RESET}`),
  });

  const terminals = new TerminalManager({
    cols: 120,
    rows: 30,
    cwd: WORKSPACE,
    ...(WANT_EVENTS ? { eventDir: EVENT_DIR } : {}),
    onCreate: (s) => policy.attach(s),
  });
  const first = await terminals.default();
  console.log(`${DIM}默认终端 ${first.id} · shell=${first.shell.file}${RESET}`);
  console.log(`${DIM}${policy.describe()}${RESET}`);
  console.log(`${DIM}（终端是资源：模型可以自己 create/kill，你可以随时接管）${RESET}\n`);

  const provider = new AnthropicProvider(cfg);
  const skills = new SkillRegistry({ workspace: WORKSPACE });
  const mcpCfg = loadMcpConfig(WORKSPACE);
  const mcp = new McpManager({
    servers: mcpCfg.servers,
    workspace: WORKSPACE,
    logDir: join(WORKSPACE, '.harness', 'logs'),
  });
  // 一次性 demo 没有交互通道：MCP 的 ask 名单一律按拒绝处理（与 CLI 的 delegate 语义一致）
  const registry = new CapabilityRegistry({
    builtin: ALL_TOOLS,
    skills,
    mcp,
    askHuman: () => 'block' as const,
    onGuard: (info) => console.log(`${RED}⚠ 已拦下工具调用 ${info.tool}${RESET} ${DIM}${info.reason}${RESET}`),
  });
  const mcpStatuses = await registry.init();
  const system = buildSystemPrompt({
    cwd: WORKSPACE,
    shell: first.shell.file,
    platform: process.platform,
    skillsText: skills.promptSection(),
    mcpText: mcp.instructionsText(),
  });
  const skillNames = skills.scan().map((s) => s.name);
  if (skillNames.length > 0) {
    console.log(`${DIM}可用技能：${skillNames.join(', ')}（模型需要时会自己 read 正文）${RESET}`);
  }
  for (const s of mcpStatuses) {
    console.log(
      `${DIM}mcp ${s.name}: ${s.state}${s.state === 'connected' ? ` · ${s.tools} 个工具` : ` · ${s.error}`}${RESET}`,
    );
  }

  let inTextBlock = false;

  try {
    const result = await runAgent({
      provider,
      system,
      prompt: PROMPT,
      tools: registry.list(),
      ctx: { cwd: WORKSPACE, terminals, logDir: join(WORKSPACE, '.harness', 'logs') },
      maxTurns: 20,
      callbacks: {
        onText: (delta) => {
          if (!inTextBlock) {
            process.stdout.write(`\n${GREEN}● 助手${RESET}\n  `);
            inTextBlock = true;
          }
          process.stdout.write(delta.replace(/\n/g, '\n  '));
        },
        onToolCall: (name, input) => {
          inTextBlock = false;
          const args = input as Record<string, unknown>;
          const brief =
            name === 'bash'
              ? `${String(args['command'] ?? '')}${args['terminal'] ? `  [${String(args['terminal'])}]` : ''}`
              : JSON.stringify(input);
          process.stdout.write(`\n${CYAN}▸ ${name}${RESET} ${DIM}${brief.slice(0, 160)}${RESET}\n`);
        },
        onToolResult: (_name, result) => {
          const color = result.isError ? RED : YELLOW;
          const head = result.text.split('\n').slice(0, 6).join('\n');
          process.stdout.write(`${color}${indent(head, '  │ ')}${RESET}\n`);
        },
      },
    });

    console.log(`\n\n${DIM}──── 结束 ────${RESET}`);
    console.log(
      `${DIM}turns=${result.turns} stop=${result.stopReason} tokens=${result.usage.inputTokens}/${result.usage.outputTokens}${RESET}`,
    );
    const list = terminals.list();
    console.log(`${DIM}终端：${list.length} 个${RESET}`);
    for (const t of list) {
      console.log(
        `${DIM}  ${t.isDefault ? '*' : ' '} ${t.id}${t.name ? ` (${t.name})` : ''} state=${t.state} via=${t.detectedBy}${RESET}`,
      );
    }
    console.log(`${DIM}管理器事件：${terminals.events.lastSeq} 条${RESET}`);
    if (WANT_EVENTS) console.log(`${DIM}事件已落盘：${EVENT_DIR}/*.jsonl${RESET}`);
  } finally {
    await registry.close().catch(() => {});
    await terminals.killAll();
  }
}

main()
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    console.error('\n失败：', e instanceof Error ? e.message : e);
    process.exit(1);
  });
