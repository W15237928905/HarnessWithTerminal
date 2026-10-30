/**
 * AgentLoop：async generator 驱动的工具调用循环。
 *
 * 刻意保持最简：
 *   ┌─► provider.stream() ─► 文本增量 / 工具调用
 *   │                              │
 *   │                              ▼
 *   │                        执行工具
 *   │                              │
 *   └──── tool_result 回填 ◄───────┘
 *
 * 没有状态机、没有中间件、没有 hook 总线。上下文就是一个 Message 数组。
 */

import type { ContentBlock, Message, Provider } from './provider/types.js';
import { findTool, toSpecs, type ToolContext, type ToolDef, type ToolResult } from './tools.js';

export interface AgentCallbacks {
  onText?(delta: string): void;
  onToolCall?(name: string, input: unknown): void;
  onToolResult?(name: string, result: ToolResult): void;
  onTurn?(info: { turn: number; stopReason: string; toolCount: number }): void;
  onUsage?(info: { inputTokens: number; outputTokens: number }): void;
}

export interface RunAgentOptions {
  provider: Provider;
  system: string;
  prompt: string;
  ctx: ToolContext;
  tools?: ToolDef[];
  maxTurns?: number;
  callbacks?: AgentCallbacks;
}

export interface RunAgentResult {
  messages: Message[];
  finalText: string;
  turns: number;
  stopReason: string;
  usage: { inputTokens: number; outputTokens: number };
}

export async function runAgent(opts: RunAgentOptions): Promise<RunAgentResult> {
  const tools = opts.tools ?? [];
  const specs = toSpecs(tools);
  const maxTurns = opts.maxTurns ?? 24;
  const cb = opts.callbacks ?? {};

  const messages: Message[] = [{ role: 'user', content: [{ type: 'text', text: opts.prompt }] }];
  let usage = { inputTokens: 0, outputTokens: 0 };
  let turns = 0;
  let stopReason = 'other';
  let finalText = '';

  for (; turns < maxTurns; turns++) {
    const textParts: string[] = [];
    const toolUses: Array<{ type: 'tool_use'; id: string; name: string; input: unknown }> = [];
    stopReason = 'other';

    for await (const ev of opts.provider.stream({
      system: opts.system,
      messages,
      tools: specs,
    })) {
      switch (ev.type) {
        case 'text':
          textParts.push(ev.delta);
          cb.onText?.(ev.delta);
          break;
        case 'tool_use':
          toolUses.push(ev);
          cb.onToolCall?.(ev.name, ev.input);
          break;
        case 'usage':
          usage = { inputTokens: ev.inputTokens, outputTokens: ev.outputTokens };
          cb.onUsage?.(usage);
          break;
        case 'stop':
          stopReason = ev.reason;
          break;
      }
    }

    const assistantContent: ContentBlock[] = [];
    const text = textParts.join('');
    if (text !== '') assistantContent.push({ type: 'text', text });
    for (const t of toolUses) assistantContent.push(t);
    messages.push({ role: 'assistant', content: assistantContent });
    finalText = text;

    cb.onTurn?.({ turn: turns, stopReason, toolCount: toolUses.length });

    if (toolUses.length === 0) break;

    const results: ContentBlock[] = [];
    for (const call of toolUses) {
      const def = findTool(call.name, tools);
      let result: ToolResult;
      if (!def) {
        result = { text: `未知工具：${call.name}。可用工具：${tools.map((t) => t.name).join(', ')}`, isError: true };
      } else {
        try {
          result = await def.run((call.input ?? {}) as Record<string, unknown>, opts.ctx);
        } catch (e) {
          result = { text: `工具执行出错：${e instanceof Error ? e.message : String(e)}`, isError: true };
        }
      }
      cb.onToolResult?.(call.name, result);
      const block: ContentBlock = {
        type: 'tool_result',
        tool_use_id: call.id,
        content: result.text,
      };
      if (result.isError) block.is_error = true;
      results.push(block);
    }
    messages.push({ role: 'user', content: results });
  }

  return { messages, finalText, turns, stopReason, usage };
}

/** 默认系统提示。刻意短——相信模型，别用提示词把它绑死。 */
export function buildSystemPrompt(info: {
  cwd: string;
  shell: string;
  platform: NodeJS.Platform;
  mode?: string;
}): string {
  return [
    '你是一个终端原生（terminal-native）的编程助手。',
    `工作目录：${info.cwd}`,
    `平台：${info.platform}；共享终端里的 shell：${info.shell}`,
    '',
    '## 工具',
    '- read：读文件（带行号）。大文件用 offset/limit。',
    '- write：整文件覆盖写。',
    '- edit：精确字符串替换，old 必须唯一匹配。',
    '- bash：在「用户与你共享的同一个终端」里键入一行并回车，等待结果。',
    '',
    '## 关于 bash 的重要事实',
    '1. 它不是一个每次新建的子进程，而是**持续存在的 shell**：cwd 与环境变量跨调用保持，不要再写 `cd xxx && ...`。',
    '2. 用户能实时看到这个终端，也能随时接管自己敲命令。你的一次 bash 调用可能被人介入。',
    '3. 返回里 `state=running` 表示命令还没结束；`waiting_for_input=true` 表示进程在等你输入，',
    '   此时再调用一次 bash 把要输入的内容传进去即可（例如 `y` 或密码），不要傻等。',
    '4. 输出很长时完整日志写在 `output_log` 里，用 read 回看，不要重复执行命令。',
    '5. `exit_code` 来自 terminal 的真实退出码，用它判断成功失败，不要靠猜。',
    '',
    '## 风格',
    '- 先看清楚再动手；读文件确认细节，不要凭印象改代码。',
    '- 命令尽量短，一次做一件事，方便用户跟上。',
    '- 结束前用一两句话说明你做了什么、结果如何。',
  ].join('\n');
}
