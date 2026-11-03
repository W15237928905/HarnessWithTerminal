import { describe, expect, it } from 'vitest';

import { runAgent } from '../../src/harness/loop.js';
import type { Provider, ProviderEvent, ProviderRequest } from '../../src/harness/provider/types.js';
import type { ToolContext, ToolDef } from '../../src/harness/tools.js';

/**
 * 缺陷 #4 的回归：一轮里模型可能发出**多个** bash 调用，
 * `onToolResult` 必须拿到「那一次调用自己的 input」，而不是最后一次的值。
 */

function fakeProvider(turns: ProviderEvent[][]): Provider {
  let i = 0;
  return {
    name: 'fake',
    model: 'fake-1',
    // eslint-disable-next-line @typescript-eslint/require-await
    async *stream(_req: ProviderRequest): AsyncGenerator<ProviderEvent> {
      const events = turns[i++] ?? [];
      for (const e of events) yield e;
    },
  };
}

const echoTool: ToolDef = {
  name: 'bash',
  description: 'fake bash',
  schema: { type: 'object', properties: { command: { type: 'string' } } },
  async run(input) {
    return { text: `ran: ${String(input['command'] ?? '')}` };
  },
};

describe('AgentLoop 工具回调配对', () => {
  it('同一轮两个工具调用：onToolResult 拿到各自的 input', async () => {
    const provider = fakeProvider([
      [
        { type: 'tool_use', id: 'call_a', name: 'bash', input: { command: 'echo A' } },
        { type: 'tool_use', id: 'call_b', name: 'bash', input: { command: 'echo B' } },
        { type: 'stop', reason: 'tool_use' },
      ],
      [{ type: 'text', delta: 'done' }, { type: 'stop', reason: 'end_turn' }],
    ]);

    const calls: string[] = [];
    const results: Array<{ name: string; command: string }> = [];

    await runAgent({
      provider,
      system: 's',
      prompt: 'p',
      ctx: {} as ToolContext,
      tools: [echoTool],
      maxTurns: 4,
      callbacks: {
        onToolCall: (name, input) => {
          const args = (input ?? {}) as Record<string, unknown>;
          calls.push(`${name}:${String(args['command'] ?? '')}`);
        },
        onToolResult: (name, _res, input) => {
          const args = (input ?? {}) as Record<string, unknown>;
          results.push({ name, command: String(args['command'] ?? '') });
        },
      },
    });

    expect(calls).toEqual(['bash:echo A', 'bash:echo B']);
    // 关键断言：第二条结果不能串成第一条的命令
    expect(results).toEqual([
      { name: 'bash', command: 'echo A' },
      { name: 'bash', command: 'echo B' },
    ]);
  });

  it('工具抛异常时回调仍能拿到对应 input', async () => {
    const provider = fakeProvider([
      [
        { type: 'tool_use', id: 'c1', name: 'bash', input: { command: 'boom' } },
        { type: 'stop', reason: 'tool_use' },
      ],
      [{ type: 'text', delta: 'ok' }, { type: 'stop', reason: 'end_turn' }],
    ]);
    const failing: ToolDef = {
      ...echoTool,
      async run() {
        throw new Error('爆炸');
      },
    };

    const results: Array<{ command: string; isError: boolean }> = [];
    await runAgent({
      provider,
      system: 's',
      prompt: 'p',
      ctx: {} as ToolContext,
      tools: [failing],
      maxTurns: 4,
      callbacks: {
        onToolResult: (_name, res, input) => {
          const args = (input ?? {}) as Record<string, unknown>;
          results.push({ command: String(args['command'] ?? ''), isError: res.isError === true });
        },
      },
    });

    expect(results).toEqual([{ command: 'boom', isError: true }]);
  });
});
