/** 会话模型与 Provider 契约。上层只认这些类型，不认任何厂商格式。 */

export type ContentBlock =
  | { type: 'text'; text: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'tool_result'; tool_use_id: string; content: string; is_error?: boolean };

export interface Message {
  role: 'user' | 'assistant';
  content: ContentBlock[];
}

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema（object 根） */
  schema: Record<string, unknown>;
}

/** 归一化事件：换 API 格式不影响上层，也不影响已录制的回放数据。 */
export type ProviderEvent =
  | { type: 'text'; delta: string }
  | { type: 'tool_use'; id: string; name: string; input: unknown }
  | { type: 'usage'; inputTokens: number; outputTokens: number }
  | { type: 'stop'; reason: 'end_turn' | 'tool_use' | 'max_tokens' | 'other' };

export interface ProviderRequest {
  signal?: AbortSignal;
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  maxTokens?: number;
  temperature?: number;
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  stream(req: ProviderRequest): AsyncGenerator<ProviderEvent>;
}
