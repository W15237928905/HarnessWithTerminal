/**
 * Anthropic Messages 协议的 Provider（手写 fetch + SSE，不引 SDK）。
 *
 * 只做一件事：把厂商的 SSE 事件翻译成 ProviderEvent。
 * 上层（loop / tools / ui）完全不知道 Anthropic 的存在。
 */

import type { AnthropicConfig } from '../../config.js';
import type { Message, Provider, ProviderEvent, ProviderRequest, ToolSpec } from './types.js';

interface ToolAcc {
  id: string;
  name: string;
  json: string;
  closed: boolean;
}

function toAnthropicMessages(messages: Message[]): unknown[] {
  return messages.map((m) => ({
    role: m.role,
    content: m.content.map((b) => {
      switch (b.type) {
        case 'text':
          return { type: 'text', text: b.text };
        case 'tool_use':
          return { type: 'tool_use', id: b.id, name: b.name, input: b.input };
        case 'tool_result': {
          const block: Record<string, unknown> = {
            type: 'tool_result',
            tool_use_id: b.tool_use_id,
            content: b.content,
          };
          if (b.is_error) block['is_error'] = true;
          return block;
        }
      }
    }),
  }));
}

function toAnthropicTools(tools: ToolSpec[]): unknown[] {
  return tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }));
}

/** 解析 SSE：兼容带/不带 `event:` 行的实现。 */
async function* readSse(body: ReadableStream<Uint8Array>): AsyncGenerator<{ event?: string; data: string }> {
  const reader = body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  let evName: string | undefined;

  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });

    let idx: number;
    while ((idx = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, idx).replace(/\r$/, '');
      buf = buf.slice(idx + 1);
      if (line === '') {
        evName = undefined;
        continue;
      }
      if (line.startsWith(':')) continue;
      if (line.startsWith('event:')) {
        evName = line.slice(6).trim();
        continue;
      }
      if (line.startsWith('data:')) {
        yield { event: evName, data: line.slice(5).trim() };
      }
    }
  }
}

export class AnthropicProvider implements Provider {
  readonly name = 'anthropic';
  readonly model: string;
  private readonly cfg: AnthropicConfig;

  constructor(cfg: AnthropicConfig) {
    this.cfg = cfg;
    this.model = cfg.model;
  }

  async *stream(req: ProviderRequest): AsyncGenerator<ProviderEvent> {
    const body = {
      model: this.cfg.model,
      max_tokens: req.maxTokens ?? this.cfg.maxTokens,
      temperature: req.temperature ?? this.cfg.temperature,
      system: req.system,
      messages: toAnthropicMessages(req.messages),
      ...(req.tools.length > 0 ? { tools: toAnthropicTools(req.tools) } : {}),
      stream: true,
    };

    const res = await fetch(this.cfg.endpoint, {
      method: 'POST',
      signal: req.signal,
      headers: {
        'content-type': 'application/json',
        'x-api-key': this.cfg.apiKey,
        authorization: `Bearer ${this.cfg.apiKey}`,
        'anthropic-version': '2023-06-01',
      },
      body: JSON.stringify(body),
    });

    if (!res.ok || !res.body) {
      const text = await res.text().catch(() => '');
      throw new Error(`Anthropic API ${res.status} ${res.statusText}\n${text.slice(0, 1200)}`);
    }

    const tools = new Map<number, ToolAcc>();
    let stopReason: ProviderEvent & { type: 'stop' } = { type: 'stop', reason: 'other' };

    for await (const { data } of readSse(res.body)) {
      if (data === '[DONE]') break;
      let ev: any;
      try {
        ev = JSON.parse(data);
      } catch {
        throw new Error('模型返回的 SSE 数据无法解析，本轮已中止');
      }

      switch (ev.type) {
        case 'message_start': {
          const u = ev.message?.usage;
          if (u) {
            yield {
              type: 'usage',
              inputTokens: u.input_tokens ?? 0,
              outputTokens: u.output_tokens ?? 0,
            };
          }
          break;
        }
        case 'content_block_start': {
          const block = ev.content_block;
          if (block?.type === 'tool_use') {
            tools.set(ev.index ?? 0, { id: block.id, name: block.name, json: '', closed: false });
          }
          break;
        }
        case 'content_block_delta': {
          const d = ev.delta;
          if (d?.type === 'text_delta' && typeof d.text === 'string') {
            yield { type: 'text', delta: d.text };
          } else if (d?.type === 'input_json_delta' && typeof d.partial_json === 'string') {
            const acc = tools.get(ev.index ?? 0);
            if (acc) acc.json += d.partial_json;
          }
          break;
        }
        case 'content_block_stop': {
          const acc = tools.get(ev.index ?? 0);
          if (acc && !acc.closed) {
            acc.closed = true;
            let input: unknown = {};
            const raw = acc.json.trim();
            if (raw) {
              try {
                input = JSON.parse(raw);
              } catch {
                throw new Error(`工具 ${acc.name} 的参数不是完整的 JSON，本轮已中止`);
              }
            }
            if (!input || typeof input !== 'object' || Array.isArray(input)) {
              throw new Error(`工具 ${acc.name} 的参数必须是对象`);
            }
            yield { type: 'tool_use', id: acc.id, name: acc.name, input };
          }
          break;
        }
        case 'message_delta': {
          const u = ev.usage;
          if (u) {
            yield {
              type: 'usage',
              inputTokens: u.input_tokens ?? 0,
              outputTokens: u.output_tokens ?? 0,
            };
          }
          const r = ev.delta?.stop_reason;
          stopReason = {
            type: 'stop',
            reason: r === 'tool_use' ? 'tool_use' : r === 'max_tokens' ? 'max_tokens' : r === 'end_turn' ? 'end_turn' : 'other',
          };
          break;
        }
        case 'error': {
          throw new Error(`Anthropic stream error: ${JSON.stringify(ev.error ?? ev)}`);
        }
        default:
          break;
      }
    }

    if ([...tools.values()].some(t => !t.closed) || stopReason.reason === 'tool_use' && tools.size === 0) {
      throw new Error('模型返回的工具调用不完整，本轮已中止');
    }
    yield stopReason;
  }
}
