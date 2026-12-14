import { RunControl } from '../../src/harness/control.js';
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
  it('按完成的请求计轮数，usage 在请求内去重、跨请求累加', async () => {
    const provider = fakeProvider([
      [
        { type: 'usage', inputTokens: 10, outputTokens: 1 },
        { type: 'tool_use', id: 'a', name: 'bash', input: {} },
        { type: 'usage', inputTokens: 0, outputTokens: 5 },
        { type: 'stop', reason: 'tool_use' },
      ],
      [
        { type: 'usage', inputTokens: 20, outputTokens: 2 },
        { type: 'text', delta: 'done' },
        { type: 'stop', reason: 'end_turn' },
      ],
    ]);
    const result = await runAgent({ provider, system: '', prompt: 'test', ctx: {} as ToolContext, tools: [echoTool] });
    expect(result.turns).toBe(2);
    expect(result.usage).toEqual({ inputTokens: 30, outputTokens: 7 });
  });

  it('没有完成信号的工具调用不得执行', async () => {
    const provider = fakeProvider([[{ type: 'tool_use', id: 'a', name: 'bash', input: {} }]]);
    let called = false;
    const tool = { ...echoTool, run: async () => { called = true; return { text: 'ran' }; } };
    await expect(runAgent({ provider, system: '', prompt: 'test', ctx: {} as ToolContext, tools: [tool] }))
      .rejects.toThrow('未确认工具调用');
    expect(called).toBe(false);
  });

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

describe('执行中接管', () => {
  const calls: ProviderEvent[] = ['a', 'b', 'c'].map(id => ({ type: 'tool_use', id, name: 'bash', input: { id } }));
  const stop: ProviderEvent = { type: 'stop', reason: 'tool_use' };
  const done: ProviderEvent[] = [{ type: 'text', delta: '重新判断' }, { type: 'stop', reason: 'end_turn' }];
  const opts = { system: '', prompt: '原任务', ctx: {} as ToolContext };

  it('流式生成中止后整条丢弃，即使收到迟到的工具和 stop 也不提交', async () => {
    const control = new RunControl();
    let streams = 0;
    const provider: Provider = {
      ...fakeProvider([]),
      async *stream(req) {
        if (++streams === 1) {
          yield calls[0]!;
          control.pause();
          expect(req.signal?.aborted).toBe(true);
          control.resume();
          yield stop;
        } else {
          expect(req.signal?.aborted).toBe(false);
          yield* done;
        }
      },
    };
    const result = await runAgent({ ...opts, control, provider, tools: [echoTool] });
    expect(result.messages).toHaveLength(2);
    expect(result.finalText).toBe('重新判断');
  });

  it('前一个结果保留，已开始的调用如实回填，未开始的废弃，直到交还才请求新计划', async () => {
    const control = new RunControl();
    const ran: string[] = [];
    const tool: ToolDef = { ...echoTool, async run(input) {
      const id = String(input['id']);
      ran.push(id);
      if (id === 'b') control.pause();
      return { text: id + ' 完成' };
    } };
    const provider = fakeProvider([[...calls, stop], done]);
    const task = runAgent({ ...opts, provider, control, tools: [tool] });
    const old = control.signal;
    await new Promise<void>(resolve => old.addEventListener('abort', () => resolve()));
    await Promise.resolve();
    expect(ran).toEqual(['a', 'b']);
    control.resume();
    control.pause();
    control.resume();
    const result = await task;
    expect(result.messages[2]?.content).toMatchObject([
      { tool_use_id: 'a', content: 'a 完成' },
      { tool_use_id: 'b', content: 'b 完成' },
      { tool_use_id: 'c', is_error: true, content: expect.stringContaining('未执行') },
    ]);
    expect(old.aborted).toBe(true);
    expect(result.turns).toBe(2);
    expect(ran).toEqual(['a', 'b']);
  });

  it('多次交接在同一任务内追加新事实，保留完整工具配对和原目标', async () => {
    const control = new RunControl();
    let version = 0;
    const tool = { ...echoTool, async run() {
      control.pause();
      version++;
      control.resume();
      return { text: '已提交，结果未知', isError: true };
    } };
    const provider = fakeProvider([[calls[0]!, calls[1]!, stop], [calls[2]!, stop], done]);
    const result = await runAgent({
      ...opts, provider, control, tools: [tool],
      recover: async () => version ? '现场' + version : '',
    });
    expect(result.messages.map(m => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user', 'assistant']);
    expect(result.messages[0]?.content).toEqual([{ type: 'text', text: '原任务' }]);
    expect(result.messages[2]?.content).toMatchObject([
      { tool_use_id: 'a' }, { tool_use_id: 'b', is_error: true }, { type: 'text', text: '现场1' },
    ]);
    expect(result.messages[4]?.content).toMatchObject([{ tool_use_id: 'c' }, { type: 'text', text: '现场2' }]);
    expect(version).toBe(2);
  });

  it('上级取消时子循环停止，不能独自重新规划', async () => {
    const parent = new AbortController();
    const provider: Provider = { ...fakeProvider([]), async *stream() {
      parent.abort();
      throw new Error('cancelled');
    } };
    const res = await runAgent({ ...opts, provider, ctx: { ...opts.ctx, signal: parent.signal } });
    expect(res.turns).toBe(0);
  });
});
