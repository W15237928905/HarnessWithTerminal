/**
 * CLI 输出层：三类块 + 状态行。
 *
 * 铁律（docs/usage/guide.md）：**对话流里永不出现原始 ANSI**——终端内容一定先过 ScreenModel
 * 变成纯文本再进这里。
 */

export const C = {
  reset: '\x1b[0m',
  dim: '\x1b[2m',
  bold: '\x1b[1m',
  red: '\x1b[31m',
  green: '\x1b[32m',
  yellow: '\x1b[33m',
  blue: '\x1b[34m',
  magenta: '\x1b[35m',
  cyan: '\x1b[36m',
} as const;

const W = 72;

export function screenLines(lines: string[]): void {
  for (const line of lines) console.log(`  ${line}`);
}

export function banner(lines: string[]): void {
  for (const l of lines) console.log(`${C.dim}${l}${C.reset}`);
}

/** 对话块：`● 助手` + 缩进正文。 */
export function assistantStart(): void {
  console.log(`\n${C.green}● 助手${C.reset}`);
}

export function assistantDelta(delta: string): void {
  process.stdout.write(delta.replace(/\n/g, '\n  '));
}

/** 工具调用头。 */
export function toolCall(name: string, brief: string): void {
  process.stdout.write(`\n${C.cyan}▸ ${name}${C.reset} ${C.dim}${brief.slice(0, 200)}${C.reset}\n`);
}

/** 工具结果（默认只显示前几行，避免刷屏）。 */
export function toolResult(text: string, isError: boolean, maxLines = 8): void {
  const color = isError ? C.red : C.yellow;
  const lines = text.split('\n');
  const head = lines.slice(0, maxLines).map((l) => `  │ ${l}`).join('\n');
  const more = lines.length > maxLines ? `\n  │ ${C.dim}…（还有 ${lines.length - maxLines} 行）${C.reset}` : '';
  console.log(`${color}${head}${C.reset}${more}`);
}

/** 事件块：人的动作、控制权变化。 */
export function event(text: string): void {
  console.log(`\n${C.magenta}⚡ ${text}${C.reset}`);
}

/** 系统提示（命令反馈、错误）。 */
export function info(text: string): void {
  console.log(`${C.dim}${text}${C.reset}`);
}

export function warn(text: string): void {
  console.log(`${C.yellow}⚠ ${text}${C.reset}`);
}

export function error(text: string): void {
  console.log(`${C.red}✗ ${text}${C.reset}`);
}

/** 命令块：`[tid] $ cmd` + 输出尾部 + exit code。 */
export function commandBlock(info: {
  terminalId: string;
  command: string;
  output: string;
  exitCode?: number;
  durationMs?: number;
  state?: string;
  /** 被拦截时的原因（`guard:danger.rm-rf` / `floor:human-owns` / `mode:propose`） */
  reason?: string;
}): void {
  const name = info.terminalId.slice(0, 12);
  console.log(`\n${C.dim}┌─[${name}]${'─'.repeat(Math.max(0, W - name.length - 6))}${C.reset}`);
  console.log(`${C.bold} $ ${info.command}${C.reset}`);
  const lines = info.output.split('\n').filter((l) => l.trim() !== '');
  const shown = lines.slice(-12);
  if (lines.length > shown.length) console.log(`${C.dim} （省略 ${lines.length - shown.length} 行，/screen 查看）${C.reset}`);
  for (const l of shown) console.log(` ${l}`);
  const meta = [
    info.exitCode !== undefined ? `exit ${info.exitCode}` : `state=${info.state ?? '?'}`,
    info.reason ? `reason=${info.reason}` : '',
    info.durationMs !== undefined ? `${(info.durationMs / 1000).toFixed(1)}s` : '',
  ]
    .filter(Boolean)
    .join(' · ');
  console.log(`${C.dim}└─ ${meta}${C.reset}`);
}

/** 状态行（单行，用 \r 覆盖）。 */
export function statusLine(text: string): void {
  process.stdout.write(`\r\x1b[K${C.dim}${text}${C.reset}`);
}

export function clearStatusLine(): void {
  process.stdout.write('\r\x1b[K');
}

export function hr(): void {
  console.log(`${C.dim}${'─'.repeat(W)}${C.reset}`);
}
