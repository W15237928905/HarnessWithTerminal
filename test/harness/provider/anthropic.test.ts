import { afterEach, describe, expect, it, vi } from 'vitest';
import { AnthropicProvider } from '../../../src/harness/provider/anthropic.js';

afterEach(() => vi.unstubAllGlobals());

async function receive(frames: unknown[]) {
  const data = frames.map(frame => 'data: ' + JSON.stringify(frame) + '\r\n\r\n').join('');
  vi.stubGlobal('fetch', async () => new Response(data));
  const provider = new AnthropicProvider({
    apiKey: '', model: 'fixture', endpoint: '', baseUrl: '', temperature: 0, maxTokens: 100,
  });
  const events = [];
  for await (const event of provider.stream({ system: '', tools: [], messages: [] })) events.push(event);
  return events;
}

const start = { type: 'content_block_start', content_block: { type: 'tool_use', id: 'a', name: 'bash' } };
const delta = (value: string) => ({ type: 'content_block_delta', delta: { type: 'input_json_delta', partial_json: value } });
const end = { type: 'content_block_stop' };
const stop = { type: 'message_delta', delta: { stop_reason: 'tool_use' } };

describe('流式工具调用完整性', () => {
  it('分片参数合并后再发布', async () => {
    expect(await receive([start, delta('{"command":'), delta('"echo hi"}'), end, stop])).toEqual([
      { type: 'tool_use', id: 'a', name: 'bash', input: { command: 'echo hi' } },
      { type: 'stop', reason: 'tool_use' },
    ]);
  });

  it('损坏的 JSON、非对象参数、没有闭合的工具块均中止', async () => {
    await expect(receive([start, delta('{'), end, stop])).rejects.toThrow('完整的 JSON');
    await expect(receive([start, delta('[]'), end, stop])).rejects.toThrow('必须是对象');
    await expect(receive([start, stop])).rejects.toThrow('不完整');
  });
});
