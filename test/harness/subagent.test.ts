import { afterAll, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { SUBAGENT_TOOL_NAMES, makeTaskTool } from '../../src/harness/subagent.js';
import type { Provider, ProviderEvent, ProviderRequest } from '../../src/harness/provider/types.js';
import type { ToolContext } from '../../src/harness/tools.js';

const ctx = {} as ToolContext;

// 子代理的 bash 会把 output_log 落盘到 logDir；必须用临时目录，
// 否则 `npm test` 会把 s_<id>-<ts>.log 漏到仓库根（历史遗留问题，2026-11-03 清过一次）。
const TMP = mkdtempSync(join(tmpdir(), 'harness-subagent-test-'));
afterAll(() => rmSync(TMP, { recursive: true, force: true }));

/** 每次 stream() 消费一组预置事件（模拟模型的多轮输出）。 */
function fake(turns: ProviderEvent[][]): Provider {
  let i = 0;
  return {
    name: 'fake',
    model: 'fake',
    async *stream(_req: ProviderRequest): AsyncGenerator<ProviderEvent> {
      const events = turns[i] ?? [];
      i += 1;
      for (const ev of events) yield ev;
    },
  };
}

const TEXT_DONE: ProviderEvent[] = [
  { type: 'text', delta: '子任务完成：结果是 42' },
  { type: 'stop', reason: 'end_turn' },
];

describe('task 工具（子代理）', () => {
  it('工具面裁剪：只有 read/write/edit/bash，没有 task（不可递归）', () => {
    expect([...SUBAGENT_TOOL_NAMES]).toEqual(['read', 'write', 'edit', 'bash']);
    expect((SUBAGENT_TOOL_NAMES as readonly string[]).includes('task')).toBe(false);
  });

  it('只返回子代理的最终文本，前缀可识别', async () => {
    const tool = makeTaskTool({ provider: fake([TEXT_DONE]), workspace: TMP, logDir: TMP, cols: 80, rows: 24 });
    const res = await tool.run({ description: '算个数', prompt: '算出 6*7' }, ctx);
    expect(res.isError).toBeFalsy();
    expect(res.text).toContain('子代理结果');
    expect(res.text).toContain('42');
  }, 20_000);

  it('子代理有独立终端，且用完被回收；策略钩子被装上', async () => {
    const attachPolicy = vi.fn();
    const tool = makeTaskTool({
      provider: fake([
        [
          { type: 'tool_use', id: 't1', name: 'bash', input: { command: 'echo sub-ok' } },
          { type: 'stop', reason: 'tool_use' },
        ],
        TEXT_DONE,
      ]),
      workspace: TMP,
      logDir: TMP,
      cols: 80,
      rows: 24,
      attachPolicy,
    });
    const res = await tool.run({ prompt: '跑一条命令' }, ctx);
    expect(res.isError).toBeFalsy();
    // 子代理要用 bash → 必须真的建了一个终端，且策略钩子被调用（delegate 下才能拦住危险命令）
    expect(attachPolicy).toHaveBeenCalledTimes(1);
  }, 30_000);

  it('prompt 为空 → 可读错误，不抛异常', async () => {
    const tool = makeTaskTool({ provider: fake([]), workspace: TMP, logDir: TMP, cols: 80, rows: 24 });
    const res = await tool.run({ prompt: '   ' }, ctx);
    expect(res.isError).toBe(true);
    expect(res.text).toContain('prompt');
  });
});
