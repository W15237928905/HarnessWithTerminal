import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { computeMetrics, readSessions, readTermEvents, summarizeEvents, toCsv } from '../../src/harness/metrics.js';
import type { TermEvent } from '../../src/terminal/events.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});

function tmp(): string {
  const d = mkdtempSync(join(tmpdir(), 'metrics-'));
  dirs.push(d);
  return d;
}

function ev(seq: number, at: number, type: TermEvent['type'], payload?: unknown): TermEvent {
  return { seq, at, stream: 's1', type, ...(payload !== undefined ? { payload } : {}) };
}

describe('指标（T19 离线解析）', () => {
  it('summarizeEvents：人机交互计数与交接延迟', () => {
    const events: TermEvent[] = [
      ev(1, 1000, 'write', { src: 'human', text: 'l' }),
      ev(2, 1100, 'submit', { src: 'human', text: 'ls' }),
      ev(3, 1200, 'floor', { type: 'preempted', owner: 'human' }),
      ev(4, 1500, 'keys', { src: 'human', key: 'ctrl+c' }),
      ev(5, 1800, 'floor', { type: 'handback', owner: 'none' }),
      ev(6, 2000, 'submit', { src: 'agent', text: 'echo hi' }),
      ev(7, 2100, 'guard', { action: 'block', reason: 'x', src: 'agent', text: 'rm -rf' }),
      ev(8, 2200, 'guard', { action: 'rewrite', from: 'a', to: 'b', src: 'agent' }),
      ev(9, 2300, 'keys', { src: 'agent', key: 'ctrl+c' }),
      ev(10, 2400, 'interrupt', { src: 'human', signal: 'SIGINT' }),
    ];
    const s = summarizeEvents(events);
    expect(s.events).toBe(10);
    expect(s.humanWrites).toBe(1);
    expect(s.humanSubmits).toBe(1);
    expect(s.humanKeys).toBe(1);
    expect(s.humanInterrupts).toBe(1);
    expect(s.takeovers).toBe(1);
    expect(s.handbacks).toBe(1);
    expect(s.handbackTotalMs).toBe(600); // 1200 → 1800
    expect(s.handbackMedianMs).toBe(600);
    expect(s.agentRecoveryTotalMs).toBe(200); // 1800 → 2000
    expect(s.blocked).toBe(1);
    expect(s.rewrites).toBe(1);
  });

  it('readTermEvents 跳过坏行；目录不存在返回空', () => {
    const d = tmp();
    writeFileSync(join(d, 'a.jsonl'), `${JSON.stringify(ev(1, 1, 'write', { src: 'human' }))}\n坏行\n`, 'utf8');
    expect(readTermEvents(d)).toHaveLength(1);
    expect(readTermEvents(join(d, 'nope'))).toEqual([]);
  });

  it('readSessions：meta + 多轮，tool_calls 取自最后一轮的 assistant tool_use', () => {
    const d = tmp();
    mkdirSync(d, { recursive: true });
    const lines = [
      JSON.stringify({ type: 'meta', v: 1, id: 'sess-1', createdAt: 1000, workspace: 'ws', model: 'm' }),
      JSON.stringify({
        type: 'turn',
        at: 2000,
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'q1' }] },
          { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'bash', input: {} }] },
        ],
      }),
      JSON.stringify({
        type: 'turn',
        at: 3000,
        messages: [
          { role: 'user', content: [{ type: 'text', text: 'q1' }] },
          { role: 'assistant', content: [{ type: 'tool_use', id: 't1', name: 'bash', input: {} }] },
          { role: 'user', content: [{ type: 'text', text: 'q2' }] },
          { role: 'assistant', content: [{ type: 'tool_use', id: 't2', name: 'read', input: {} }] },
          { role: 'assistant', content: [{ type: 'tool_use', id: 't3', name: 'bash', input: {} }] },
        ],
      }),
    ];
    writeFileSync(join(d, 'sess-1.jsonl'), `${lines.join('\n')}\n`, 'utf8');
    const sessions = readSessions(d);
    expect(sessions).toHaveLength(1);
    expect(sessions[0]!.turns).toBe(2);
    expect(sessions[0]!.start).toBe(1000);
    expect(sessions[0]!.end).toBe(3000);
    expect(sessions[0]!.toolCalls).toBe(3);
    expect(sessions[0]!.toolCallsByName).toEqual({ bash: 2, read: 1 });
  });

  it('computeMetrics + toCsv：表头固定、行数正确、空目录不炸', () => {
    const d = tmp();
    const empty = computeMetrics({ eventsDir: join(d, 'e'), sessionsDir: join(d, 's') });
    expect(empty.rows).toEqual([]);
    expect(empty.totals.sessions).toBe(0);

    mkdirSync(join(d, 's'));
    writeFileSync(
      join(d, 's', 'x.jsonl'),
      `${JSON.stringify({ type: 'meta', id: 'x', createdAt: 1, workspace: 'ws', model: 'm' })}\n${JSON.stringify({ type: 'turn', at: 2, messages: [] })}\n`,
      'utf8',
    );
    const { rows } = computeMetrics({ eventsDir: join(d, 'e'), sessionsDir: join(d, 's') });
    const csv = toCsv(rows);
    expect(csv.split('\n')).toHaveLength(2);
    expect(csv.split('\n')[0]).toContain('human_submits');
    expect(csv.split('\n')[0]).toContain('human_interrupts');
    expect(csv.split('\n')[1]).toContain('x');
  });
});
