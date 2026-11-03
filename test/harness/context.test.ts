import { describe, expect, it } from 'vitest';

import { compactMessages, mergeTurnDelta } from '../../src/harness/context.js';
import type { Message } from '../../src/harness/provider/types.js';

/** 造一轮：user(text) → assistant(tool_use) → user(tool_result) → assistant(text) */
function turn(n: number): Message[] {
  return [
    { role: 'user', content: [{ type: 'text', text: `问题${n}` }] },
    { role: 'assistant', content: [{ type: 'tool_use', id: `t${n}`, name: 'bash', input: { command: 'x' } }] },
    { role: 'user', content: [{ type: 'tool_result', tool_use_id: `t${n}`, content: `结果${n}` }] },
    { role: 'assistant', content: [{ type: 'text', text: `回答${n}` }] },
  ];
}

const build = (turns: number): Message[] => Array.from({ length: turns }, (_, i) => turn(i)).flat();

describe('compactMessages（确定性截断）', () => {
  it('没超阈值时原样返回', () => {
    const messages = build(5); // 20 条
    const r = compactMessages(messages, { maxMessages: 60, keepRecent: 40 });
    expect(r.dropped).toBe(0);
    expect(r.messages).toBe(messages);
  });

  it('超阈值时保留尾部，并在首条消息前加省略说明', () => {
    const messages = build(20); // 80 条
    const r = compactMessages(messages, { maxMessages: 60, keepRecent: 40 });
    expect(r.dropped).toBe(40);
    expect(r.messages).toHaveLength(40);
    const first = r.messages[0]!;
    expect(first.role).toBe('user');
    const firstBlock = first.content[0]!;
    expect(firstBlock.type).toBe('text');
    expect((firstBlock as { text: string }).text).toContain('已省略 40 条');
    // 尾部与原序列一致
    expect(r.messages[r.messages.length - 1]).toEqual(messages[messages.length - 1]);
  });

  it('裁剪边界落在「纯文本 user」上，不会拆开 tool_use / tool_result 对', () => {
    const messages = build(20);
    const r = compactMessages(messages, { maxMessages: 60, keepRecent: 39 }); // 39 → 必须往后找边界
    const first = r.messages[0]!;
    expect(first.role).toBe('user');
    expect(first.content.some((b) => b.type === 'tool_result')).toBe(false);
    // 首条之后紧跟的若出现 tool_result，必须能找到它对应的 tool_use（在保留区内）
    const kept = r.messages;
    for (let i = 0; i < kept.length; i++) {
      const m = kept[i]!;
      const results = m.content.filter((b) => b.type === 'tool_result');
      for (const res of results) {
        const id = (res as { tool_use_id: string }).tool_use_id;
        const found = kept
          .slice(0, i)
          .some((prev) => prev.content.some((b) => b.type === 'tool_use' && b.id === id));
        expect(found).toBe(true);
      }
    }
  });

  it('找不到安全边界时宁可不压（不产生非法历史）', () => {
    const messages: Message[] = Array.from({ length: 80 }, (_, i) => ({
      role: (i % 2 === 0 ? 'user' : 'assistant') as 'user' | 'assistant',
      content:
        i % 2 === 0
          ? [{ type: 'tool_result' as const, tool_use_id: `t${i}`, content: 'x' }]
          : [{ type: 'tool_use' as const, id: `t${i - 1}`, name: 'bash', input: {} }],
    }));
    const r = compactMessages(messages, { maxMessages: 10, keepRecent: 5 });
    expect(r.dropped).toBe(0);
    expect(r.messages).toBe(messages);
  });
});

describe('mergeTurnDelta（D1 回归：压缩不得泄漏进全量历史）', () => {
  it('压缩后拼回：历史保持全量、省略提示不进历史、本轮增量正确追加', () => {
    const history = build(20); // 80 条
    const forModel = compactMessages(history, { maxMessages: 60, keepRecent: 40 }).messages;
    expect(forModel.length).toBe(40);
    expect(JSON.stringify(forModel)).toContain('已省略');

    const ask: Message = { role: 'user', content: [{ type: 'text', text: '新问题' }] };
    const reply: Message = { role: 'assistant', content: [{ type: 'text', text: '回答' }] };
    const merged = mergeTurnDelta(history, forModel, [...forModel, ask, reply]);

    expect(merged).toHaveLength(82); // 全量 80 + 本轮 2
    expect(merged.slice(0, 80)).toEqual(history); // 早期轮次一条不少
    expect(merged[80]).toEqual(ask);
    expect(merged[81]).toEqual(reply);
    expect(JSON.stringify(merged)).not.toContain('已省略'); // 压缩提示不会写进历史
  });

  it('没压缩时行为不变（forModel 与 history 同一份）', () => {
    const history = build(3); // 12 条
    const forModel = compactMessages(history).messages;
    expect(forModel).toBe(history);

    const ask: Message = { role: 'user', content: [{ type: 'text', text: 'q' }] };
    const merged = mergeTurnDelta(history, forModel, [...forModel, ask]);
    expect(merged).toHaveLength(13);
    expect(merged.slice(0, 12)).toEqual(history);
  });
});
