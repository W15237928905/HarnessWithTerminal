/**
 * 端到端演示：真实模型 + 真实共享终端。
 *
 *   npm run agent -- "帮我看看这个项目有多少个 ts 文件"
 *
 * 这是整个项目的第一处「哇」：模型通过 bash 在**用户能看见的同一个终端**里干活。
 */

import { loadConfig, describeConfig } from '../src/config.js';
import { AnthropicProvider } from '../src/harness/provider/anthropic.js';
import { buildSystemPrompt, runAgent } from '../src/harness/loop.js';
import { ALL_TOOLS } from '../src/harness/tools.js';
import { TerminalSession } from '../src/terminal/session.js';

const PROMPT =
  process.argv.slice(2).join(' ').trim() ||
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

  const term = await TerminalSession.start({ cols: 120, rows: 30 });
  console.log(`${DIM}终端会话 ${term.id} · shell=${term.shell.file}${RESET}`);
  console.log(`${DIM}（这个 shell 就在你面前，你可以随时接管）${RESET}\n`);

  const provider = new AnthropicProvider(cfg);
  const system = buildSystemPrompt({
    cwd: process.cwd(),
    shell: term.shell.file,
    platform: process.platform,
  });

  let inTextBlock = false;
  let currentTool: string | null = null;

  try {
    const result = await runAgent({
      provider,
      system,
      prompt: PROMPT,
      tools: ALL_TOOLS,
      ctx: {
        cwd: process.cwd(),
        term,
        logDir: '.harness/logs',
        sessionId: term.id,
      },
      maxTurns: 16,
      callbacks: {
        onText: (delta) => {
          if (!inTextBlock) {
            process.stdout.write(`\n${GREEN}● 助手${RESET}\n  `);
            inTextBlock = true;
          }
          process.stdout.write(delta.replace(/\n/g, '\n  '));
        },
        onToolCall: (name, input) => {
          if (currentTool !== null) process.stdout.write('\n');
          inTextBlock = false;
          currentTool = name;
          const arg =
            name === 'bash'
              ? String((input as { command?: string }).command ?? '')
              : JSON.stringify(input);
          process.stdout.write(`\n${CYAN}▸ ${name}${RESET} ${DIM}${arg.slice(0, 160)}${RESET}\n`);
        },
        onToolResult: (_name, result) => {
          const color = result.isError ? RED : YELLOW;
          const head = result.text.split('\n').slice(0, 6).join('\n');
          process.stdout.write(`${color}${indent(head, '  │ ')}${RESET}\n`);
        },
      },
    });

    console.log(`\n\n${DIM}──── 结束 ────${RESET}`);
    console.log(`${DIM}turns=${result.turns} stop=${result.stopReason} tokens=${result.usage.inputTokens}/${result.usage.outputTokens}${RESET}`);
    const st = term.status();
    console.log(`${DIM}终端最终状态: state=${st.state} detectedBy=${st.detectedBy} 命令数=${result.messages.filter((m) => m.content.some((c) => c.type === 'tool_use')).length}${RESET}`);
  } finally {
    term.dispose();
  }
}

main()
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    console.error('\n失败：', e instanceof Error ? e.message : e);
    process.exit(1);
  });
