/**
 * 上下文压缩（M3 / T15）——最小版：**确定性截断，不调模型**。
 *
 * 为什么不做 LLM 摘要：多一次调用 = 多一份不确定性（费用、延迟、摘要抽风）。
 * 最小版的行为完全可预测、可单测，答辩时也不怕「摘要模型突然胡说」。
 *
 * 关键安全规则：**裁剪边界必须落在「纯文本 user 消息」上**。
 * 否则可能把 `assistant(tool_use)` 和它对应的 `user(tool_result)` 拆开 ——
 * 那对模型来说是非法历史（tool_result 找不到对应的 tool_use）。
 */

import type { ContentBlock, Message } from './provider/types.js';

export interface CompactOptions {
  /** 超过多少条才压（默认 60） */
  maxMessages?: number;
  /** 压的时候保留最近多少条（默认 40） */
  keepRecent?: number;
}

export interface CompactResult {
  messages: Message[];
  /** 被省略的条数；0 = 没压 */
  dropped: number;
}

/** 这一条是不是「一轮的开头」：user 角色、有文本、且不是 tool_result。 */
function isPlainUserText(m: Message): boolean {
  if (m.role !== 'user') return false;
  const hasText = m.content.some((b) => b.type === 'text');
  const hasToolResult = m.content.some((b) => b.type === 'tool_result');
  return hasText && !hasToolResult;
}

/**
 * 把本轮新增的消息拼回**全量**历史（D1 修复用）。
 *
 * 为什么需要它：`runAgent` 返回的 `messages` 是在**传进去的那份**（可能是压缩版）后面追加的，
 * 直接 `history = result.messages` 会让压缩结果泄漏进持久化历史（违反 D9）。
 * 这里只取「本轮新增」的尾巴，拼回全量 `history`：
 *   - 没压缩时 `forModel === history`（同一引用），slice 取增量，行为不变；
 *   - 压缩时 `history` 保留全量，落盘与 `--resume` 都不丢早期轮次。
 */
export function mergeTurnDelta(
  history: Message[],
  forModel: Message[],
  resultMessages: Message[],
): Message[] {
  return [...history, ...resultMessages.slice(forModel.length)];
}
export function compactMessages(messages: Message[], opts: CompactOptions = {}): CompactResult {
  const maxMessages = opts.maxMessages ?? 60;
  const keepRecent = opts.keepRecent ?? 40;

  if (messages.length <= maxMessages) return { messages, dropped: 0 };

  let start = Math.max(1, messages.length - keepRecent);
  while (start < messages.length && !isPlainUserText(messages[start]!)) start += 1;
  if (start >= messages.length) return { messages, dropped: 0 };

  const dropped = start;
  const kept = messages.slice(start);
  const first = kept[0]!;
  const note: ContentBlock = {
    type: 'text',
    text: `[已省略 ${dropped} 条较早的对话（上下文压缩）；完整历史保存在 .harness/sessions/ 里]`,
  };
  // 合并进第一条保留消息（它是纯文本 user），避免出现连续两条 user 消息
  kept[0] = { ...first, content: [note, ...first.content] };
  return { messages: kept, dropped };
}
