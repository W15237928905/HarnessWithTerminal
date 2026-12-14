/**
 * 子代理（M3 / T16）——最小版：`task` 工具。
 *
 * 约束（决策 D7/D8，来自 AGENTS §5 的预留位）：
 *   - **默认不注册**，`--subagents` 才进工具面；不加时工具面严格是 5 + MCP；
 *   - 子代理有**独立 messages** 和**独立 TerminalManager**（独立 PTY，不跟主会话抢终端）；
 *   - 工具面裁剪为 read / write / edit / bash —— **不含 task 本身，所以不可递归**；
 *   - 只返回最终文本（不回完整轨迹），失败也返回可读原因而不抛穿 loop；
 *   - 复用**同一个 Policy 实例**（通过 attachPolicy 注入），delegate 下照样拦危险命令。
 */

import type { Provider } from './provider/types.js';
import { buildSystemPrompt, runAgent } from './loop.js';
import { ALL_TOOLS, type ToolDef } from './tools.js';
import { TerminalManager, type TerminalSession } from '../terminal/index.js';

/** 子代理能用的工具（不含 terminal：它交给自己的 TerminalManager 管；也不含 task：不可递归） */
export const SUBAGENT_TOOL_NAMES = ['read', 'write', 'edit', 'bash'] as const;

const SUB_TOOLS: ToolDef[] = ALL_TOOLS.filter((t) =>
  (SUBAGENT_TOOL_NAMES as readonly string[]).includes(t.name),
);

export interface TaskToolDeps {
  provider: Provider;
  workspace: string;
  logDir: string;
  cols: number;
  rows: number;
  /** 给子代理的每个终端装策略钩子（CLI 传 `(s) => policy.attach(s)`） */
  attachPolicy?: (session: TerminalSession) => void;
  maxTurns?: number;
}

export function makeTaskTool(deps: TaskToolDeps): ToolDef {
  return {
    name: 'task',
    description:
      '派一个子代理去做一件相对独立的事（它有独立的上下文和独立的终端，不会污染当前对话）。' +
      '适合：读一堆文件后只要结论、跑一段验证只要结果。子代理只回最终结论，不回过程。' +
      '不要在子代理里再派子代理（它没有 task 工具）。',
    schema: {
      type: 'object',
      properties: {
        description: { type: 'string', description: '一句话说明这个子任务要干什么（给人看）' },
        prompt: { type: 'string', description: '交给子代理的完整任务描述，它看不到当前对话' },
      },
      required: ['prompt'],
    },
    async run(input, ctx) {
      const prompt = String(input['prompt'] ?? '').trim();
      if (prompt === '') return { text: 'task 需要 prompt', isError: true };
      const description = typeof input['description'] === 'string' ? input['description'] : '';

      const subTerminals = new TerminalManager({
        cols: deps.cols,
        rows: deps.rows,
        cwd: deps.workspace,
        ...(deps.attachPolicy !== undefined ? { onCreate: deps.attachPolicy } : {}),
      });

      try {
        const result = await runAgent({
          provider: deps.provider,
          system:
            `${buildSystemPrompt({
              cwd: deps.workspace,
              shell: 'pwsh',
              platform: process.platform,
            })}\n\n## 你现在是子代理\n` +
            '你被主代理派来做一件独立的事，只回最终结论（控制在几行内），不要把过程贴回来。',
          prompt,
          ctx: { signal: ctx.signal, cwd: deps.workspace, terminals: subTerminals, logDir: deps.logDir },
          tools: SUB_TOOLS,
          maxTurns: deps.maxTurns ?? 12,
        });
        if (ctx.signal?.aborted) return { text: '子任务已中止，已执行的操作可能生效，请核对。', isError: true };
        const summary = result.finalText.trim();
        return {
          text: summary === '' ? '子代理没有给出文本结论' : `子代理结果${description !== '' ? `（${description}）` : ''}：\n${summary}`,
        };
      } catch (e) {
        return { text: `子代理失败：${e instanceof Error ? e.message : String(e)}`, isError: true };
      } finally {
        await subTerminals.killAll().catch(() => {});
      }
    },
  };
}
