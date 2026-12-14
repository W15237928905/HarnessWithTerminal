import { describe, expect, it } from 'vitest';

import { InterventionTracker, formatInterventionPrompt, type InterventionNotice } from '../../src/harness/intervention.js';
import type { TerminalManager, TerminalSession, TermEvent } from '../../src/terminal/index.js';

let seq = 0;
const ev = (stream: string, type: TermEvent['type'], payload?: unknown): TermEvent => ({
  seq: ++seq,
  at: seq,
  stream,
  type,
  ...(payload !== undefined ? { payload } : {}),
});

const handback = (id: string, reason?: string): TermEvent =>
  ev(id, 'floor', { type: 'handback', owner: 'none', ...(reason !== undefined ? { reason } : {}) });
const preempt = (id: string): TermEvent => ev(id, 'floor', { type: 'preempted', owner: 'human' });
const keys = (id: string, src: 'human' | 'agent'): TermEvent => ev(id, 'keys', { src, key: 'ctrl+c' });
const interrupt = (id: string, src: 'human' | 'agent'): TermEvent =>
  ev(id, 'interrupt', { src, signal: 'SIGINT' });
const closed = (id: string): TermEvent => ev('__manager__', 'session_closed', { id });

describe('InterventionTracker（G2 v1）', () => {
  it('只按明确的 human handback reason 计数；preempt / setup / unknown / released 不计', () => {
    const t = new InterventionTracker();
    t.record(preempt('s1'));
    t.record(handback('s1', 'setup'));
    t.record(handback('s1', 'agent-release'));
    t.record(ev('s1', 'floor', { type: 'released', owner: 'none', leaseId: 'l_1' }));
    expect(t.pending()).toEqual([]);

    for (const reason of ['handback', 'cli-run', 'cli-send', 'passthrough-exit']) {
      const one = new InterventionTracker();
      one.record(handback('s1', reason));
      expect(one.pending(), reason).toEqual([{ terminalId: 's1', version: 1, closed: false }]);
    }
  });

  it('human keys 增加；agent keys 不增加；cli-key 的紧随 handback 不重复计数', () => {
    const t = new InterventionTracker();
    t.record(keys('s1', 'agent'));
    expect(t.pending()).toEqual([]);
    t.record(keys('s1', 'human'));
    t.record(handback('s1', 'cli-key'));
    expect(t.pending()).toEqual([{ terminalId: 's1', version: 1, closed: false }]);
  });

  it('human interrupt 增加；agent interrupt 不增加', () => {
    const t = new InterventionTracker();
    t.record(interrupt('s1', 'agent'));
    expect(t.pending()).toEqual([]);
    t.record(interrupt('s1', 'human'));
    expect(t.pending()).toEqual([{ terminalId: 's1', version: 1, closed: false }]);
  });

  it('同一终端多次介入累积版本；confirm 只消费本轮快照', () => {
    const t = new InterventionTracker();
    t.record(handback('s1'));
    t.record(keys('s1', 'human'));
    expect(t.pending()).toEqual([{ terminalId: 's1', version: 2, closed: false }]);

    const snapshot: InterventionNotice[] = [{ terminalId: 's1', version: 1, closed: false }];
    t.confirm(snapshot);
    expect(t.pending()).toEqual([{ terminalId: 's1', version: 2, closed: false }]);

    t.confirm(t.pending());
    expect(t.pending()).toEqual([]);
  });

  it('多终端隔离', () => {
    const t = new InterventionTracker();
    t.record(handback('a'));
    t.record(handback('b'));
    expect(t.pending().map((n) => n.terminalId)).toEqual(['a', 'b']);

    t.confirm([{ terminalId: 'a', version: 1, closed: false }]);
    expect(t.pending().map((n) => n.terminalId)).toEqual(['b']);
  });

  it('session_closed：无 pending 清理；有 pending 保留并标记 closed', () => {
    const t = new InterventionTracker();
    t.record(closed('no-pending'));
    expect(t.pending()).toEqual([]);

    t.record(handback('pending'));
    t.record(closed('pending'));
    expect(t.pending()).toEqual([{ terminalId: 'pending', version: 1, closed: true }]);

    t.confirm(t.pending());
    expect(t.pending()).toEqual([]);

    // closed 通知已确认后，晚到的 keys/handback（例如对已死终端 /run）不再重复制造通知
    t.record(keys('pending', 'human'));
    t.record(handback('pending', 'cli-run'));
    expect(t.pending()).toEqual([]);
  });

  it('通知期间终端关闭：本轮 confirm 后仍保留 closed pending', () => {
    const t = new InterventionTracker();
    t.record(handback('s1'));
    const snapshot = t.pending(); // closed:false
    t.record(closed('s1'));
    t.confirm(snapshot);
    expect(t.pending()).toEqual([{ terminalId: 's1', version: 1, closed: true }]);
    t.confirm(t.pending());
    expect(t.pending()).toEqual([]);
  });

  it('终端先关闭、handback 晚到：仍生成 closed 通知（/run exit 路径）', () => {
    const t = new InterventionTracker();
    t.record(closed('s1'));
    t.record(handback('s1', 'cli-run'));
    expect(t.pending()).toEqual([{ terminalId: 's1', version: 1, closed: true }]);
    t.confirm(t.pending());
    expect(t.pending()).toEqual([]);
  });
});

describe('交还后的事实', () => {
  it('只描述观测到的变化，区分原命令结束和新命令启动，不复述输入、不重复注入', async () => {
    const tracker = new InterventionTracker();
    const events = [
      ev('s1', 'write', { src: 'human', text: 'private', interrupt: true }),
      ev('s1', 'osc', { kind: 'command_end', exitCode: 1 }),
    ];
    const session = {
      events: { since: () => events },
      snapshot: () => ({ cwd: '/old', hash: 'old' }),
      observe: async () => ({ cwd: '/new', hash: 'new', text: 'private', state: 'prompt', exitCode: 1, detectedBy: 'osc' }),
      humanDraft: false,
    } as unknown as TerminalSession;
    const manager = { get: () => session } as unknown as TerminalManager;
    tracker.record(preempt('s1'), session);
    tracker.record(handback('s1', 'passthrough-exit'));
    const seen: InterventionNotice[] = [];
    const summary = await tracker.describe(manager, seen);
    expect(summary).not.toContain('private');
    expect(JSON.parse(seen[0]!.facts!)).toMatchObject({
      human_input: true, interrupt_sent: true, command_starts: 0, command_ends: 1,
      previous_cwd: '/old', cwd: '/new', screen_changed: true, last_exit_code: 1, human_draft: false,
    });
    expect(await tracker.describe(manager, seen)).toBe('');
    tracker.record(handback('s1'));
    expect(await tracker.describe(manager, seen)).toContain('[Human Intervention]');
    tracker.confirm(seen);
    expect(tracker.pending()).toEqual([]);
  });
});

describe('formatInterventionPrompt', () => {
  it('无 pending 时原样返回', () => {
    expect(formatInterventionPrompt('task', [])).toBe('task');
  });

  it('中性通知：说明可能变化，不指挥模型、不描述人类命令', () => {
    const text = formatInterventionPrompt('task', [{ terminalId: 's1', version: 1, closed: false }]);
    expect(text).toContain('[Human Intervention]');
    expect(text).toContain('terminal s1');
    expect(text).toContain('may have changed');
    expect(text).not.toContain('terminal read');
    expect(text).not.toContain('Inspect');
    expect(text).not.toContain('you must');
    expect(text.endsWith('task')).toBe(true);
  });

  it('多终端 + 已关闭终端：每个终端一条，关闭状态明确', () => {
    const text = formatInterventionPrompt('task', [
      { terminalId: 'a', version: 1, closed: false },
      { terminalId: 'b', version: 2, closed: true },
    ]);
    expect(text.match(/\[Human Intervention\]/g)).toHaveLength(2);
    expect(text).toContain('terminal a');
    expect(text).toContain('terminal b');
    expect(text).toContain('closed since then');
  });
});
