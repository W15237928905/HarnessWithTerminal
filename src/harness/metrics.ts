/**
 * 指标导出（M4 / T19）——**离线解析**，不改运行时（决策 D2）。
 *
 * 数据源：
 *   - `<workspace>/.harness/events/*.jsonl`  ← 终端事件流（EventLog 的 dirSink）
 *   - `<workspace>/.harness/sessions/*.jsonl`← 会话记忆（meta + 每轮消息）
 *   - 可选 `<workspace>/.harness/records/*.jsonl` ← 录像里的 usage 事件（只用于 token 汇总）
 *
 * 为什么离线：可重算、可对历史数据出表、答辩现场跑完 demo 一条命令出 CSV；
 * 而且**不往产品路径塞评估代码**。
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

import type { TermEvent } from '../terminal/index.js';
import { UsageCounter } from './provider/usage.js';
import type { Message } from './provider/types.js';

export interface MetricsRow {
  sessionId: string;
  workspace: string;
  model: string;
  start: number;
  end: number;
  durationS: number;
  turns: number;
  toolCalls: number;
  tokensIn?: number;
  tokensOut?: number;
  events: number;
  humanWrites: number;
  humanSubmits: number;
  humanKeys: number;
  humanInterrupts: number;
  takeovers: number;
  handbacks: number;
  handbackTotalMs: number;
  handbackMedianMs: number;
  agentRecoveryTotalMs: number;
  blocked: number;
  rewrites: number;
}

export interface MetricsTotals {
  sessions: number;
  events: number;
  humanWrites: number;
  humanSubmits: number;
  humanKeys: number;
  humanInterrupts: number;
  takeovers: number;
  blocked: number;
  rewrites: number;
  tokensIn: number;
  tokensOut: number;
}

export interface MetricsOptions {
  eventsDir: string;
  sessionsDir: string;
  recordsDir?: string;
}

// ───────────────────────── 事件 ─────────────────────────

export function readTermEvents(dir: string): TermEvent[] {
  if (!existsSync(dir)) return [];
  const out: TermEvent[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    const raw = readFileSync(join(dir, f), 'utf8');
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue;
      try {
        const ev = JSON.parse(line) as TermEvent;
        if (typeof ev.type === 'string' && typeof ev.at === 'number') out.push(ev);
      } catch {
        /* 坏行跳过 */
      }
    }
  }
  return out;
}

interface EventSummary {
  events: number;
  humanWrites: number;
  humanSubmits: number;
  humanKeys: number;
  humanInterrupts: number;
  takeovers: number;
  handbacks: number;
  handbackTotalMs: number;
  handbackMedianMs: number;
  agentRecoveryTotalMs: number;
  blocked: number;
  rewrites: number;
}

/** 从事件流里数「人机交互」指标；floor 事件在 `payload.type` 上。 */
export function summarizeEvents(events: TermEvent[]): EventSummary {
  const sorted = [...events].sort((a, b) => a.at - b.at);
  let humanWrites = 0;
  let humanSubmits = 0;
  let humanKeys = 0;
  let humanInterrupts = 0;
  let takeovers = 0;
  let handbacks = 0;
  let blocked = 0;
  let rewrites = 0;
  const handbackDurations: number[] = [];
  const preempted = new Map<string, number>();
  const handedBack = new Map<string, number>();
  let recoveryTotal = 0;

  for (const ev of sorted) {
    const p = (ev.payload ?? {}) as Record<string, unknown>;
    switch (ev.type) {
      case 'write':
        if (p['src'] === 'human') humanWrites += 1;
        break;
      case 'submit':
        if (p['src'] === 'human') humanSubmits += 1;
        if (p['src'] === 'agent') {
          const since = handedBack.get(ev.stream);
          if (since !== undefined) recoveryTotal += ev.at - since;
          handedBack.delete(ev.stream);
        }
        break;
      case 'keys':
        if (p['src'] === 'human') humanKeys += 1;
        break;
      case 'interrupt':
        if (p['src'] === 'human') humanInterrupts += 1;
        break;
      case 'guard':
        if (p['action'] === 'block') blocked += 1;
        if (p['action'] === 'rewrite') rewrites += 1;
        break;
      case 'floor': {
        const type = p['type'];
        if (type === 'preempted') {
          takeovers += 1;
          preempted.set(ev.stream, ev.at);
          handedBack.delete(ev.stream);
        } else if (type === 'handback') {
          handbacks += 1;
          const since = preempted.get(ev.stream);
          if (since !== undefined) handbackDurations.push(ev.at - since);
          preempted.delete(ev.stream);
          handedBack.set(ev.stream, ev.at);
        }
        break;
      }
      default:
        break;
    }
  }

  return {
    events: sorted.length,
    humanWrites,
    humanSubmits,
    humanKeys,
    humanInterrupts,
    takeovers,
    handbacks,
    handbackTotalMs: handbackDurations.reduce((a, b) => a + b, 0),
    handbackMedianMs: median(handbackDurations),
    agentRecoveryTotalMs: recoveryTotal,
    blocked,
    rewrites,
  };
}

// ───────────────────────── 会话 ─────────────────────────

export interface SessionSummary {
  sessionId: string;
  workspace: string;
  model: string;
  start: number;
  end: number;
  turns: number;
  toolCalls: number;
  toolCallsByName: Record<string, number>;
}

export function readSessions(dir: string): SessionSummary[] {
  if (!existsSync(dir)) return [];
  const out: SessionSummary[] = [];
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    const raw = readFileSync(join(dir, f), 'utf8');
    let meta: Record<string, unknown> | undefined;
    let turns = 0;
    let last: Message[] = [];
    let lastAt = 0;
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue;
      try {
        const parsed = JSON.parse(line) as Record<string, unknown>;
        if (parsed['type'] === 'meta') meta = parsed;
        if (parsed['type'] === 'turn' && Array.isArray(parsed['messages'])) {
          turns += 1;
          last = parsed['messages'] as Message[];
          lastAt = typeof parsed['at'] === 'number' ? parsed['at'] : lastAt;
        }
      } catch {
        /* 坏行跳过 */
      }
    }
    if (meta === undefined) continue;
    const byName: Record<string, number> = {};
    let total = 0;
    for (const m of last) {
      if (m.role !== 'assistant') continue;
      for (const b of m.content) {
        if (b.type === 'tool_use') {
          byName[b.name] = (byName[b.name] ?? 0) + 1;
          total += 1;
        }
      }
    }
    out.push({
      sessionId: String(meta['id'] ?? f.slice(0, -'.jsonl'.length)),
      workspace: String(meta['workspace'] ?? ''),
      model: String(meta['model'] ?? ''),
      start: Number(meta['createdAt'] ?? 0),
      end: lastAt,
      turns,
      toolCalls: total,
      toolCallsByName: byName,
    });
  }
  return out.sort((a, b) => a.start - b.start);
}

// ───────────────────────── 汇总 ─────────────────────────

export function computeMetrics(opts: MetricsOptions): { rows: MetricsRow[]; totals: MetricsTotals } {
  const raw = readTermEvents(opts.eventsDir);
  const events = summarizeEvents(raw);
  const sessions = readSessions(opts.sessionsDir);
  const { tokensIn, tokensOut } = sumRecordTokens(opts.recordsDir);

  // 新日志按分组精确归属，包括最后一轮结束后的人工操作。旧日志仅在时间窗唯一时归属。
  const bySession = new Map(sessions.map(s => [s.sessionId, [] as TermEvent[]]));
  for (const event of raw) {
    let id = event.group;
    if (id === undefined) {
      const matches = sessions.filter(s => s.start <= event.at && event.at <= s.end);
      if (matches.length === 1) id = matches[0]!.sessionId;
    }
    if (id !== undefined) bySession.get(id)?.push(event);
  }
  const rows: MetricsRow[] = sessions.map((s) => {
    const end = s.end > 0 ? s.end : s.start;
    return {
      sessionId: s.sessionId,
      workspace: s.workspace,
      model: s.model,
      start: s.start,
      end,
      durationS: Math.max(0, Math.round((end - s.start) / 1000)),
      turns: s.turns,
      toolCalls: s.toolCalls,
      ...summarizeEvents(bySession.get(s.sessionId) ?? []),
    };
  });

  const totals: MetricsTotals = {
    sessions: rows.length,
    events: events.events,
    humanWrites: events.humanWrites,
    humanSubmits: events.humanSubmits,
    humanKeys: events.humanKeys,
    humanInterrupts: events.humanInterrupts,
    takeovers: events.takeovers,
    blocked: events.blocked,
    rewrites: events.rewrites,
    tokensIn,
    tokensOut,
  };
  return { rows, totals };
}

export function toCsv(rows: MetricsRow[]): string {
  const header = [
    'session_id', 'workspace', 'model', 'start', 'end', 'duration_s', 'turns', 'tool_calls',
    'tokens_in', 'tokens_out', 'events', 'human_writes', 'human_submits', 'human_keys',
    'human_interrupts', 'takeovers', 'handbacks', 'handback_total_ms', 'handback_median_ms',
    'agent_recovery_total_ms', 'blocked', 'rewrites',
  ];
  const lines = rows.map((r) =>
    [
      r.sessionId, r.workspace, r.model, iso(r.start), iso(r.end), r.durationS, r.turns,
      r.toolCalls, r.tokensIn ?? '', r.tokensOut ?? '', r.events, r.humanWrites,
      r.humanSubmits, r.humanKeys, r.humanInterrupts, r.takeovers, r.handbacks, r.handbackTotalMs,
      r.handbackMedianMs, r.agentRecoveryTotalMs, r.blocked, r.rewrites,
    ]
      .map((v) => csvCell(String(v)))
      .join(','),
  );
  return [header.join(','), ...lines].join('\n');
}

// ───────────────────────── 内部 ─────────────────────────

function sumRecordTokens(dir: string | undefined): { tokensIn: number; tokensOut: number } {
  const usage = new UsageCounter();
  if (!dir || !existsSync(dir)) return { tokensIn: 0, tokensOut: 0 };
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    usage.beginRequest();
    const raw = readFileSync(join(dir, f), 'utf8');
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue;
      try {
        const ev = JSON.parse(line) as { __request?: boolean; type?: string; inputTokens?: number; outputTokens?: number };
        if (ev.__request === true || ev.type === 'stop') usage.beginRequest();
        if (ev.type === 'usage') usage.observe(ev);
      } catch {
        /* 坏行跳过 */
      }
    }
  }
  const totals = usage.totals();
  return { tokensIn: totals.inputTokens, tokensOut: totals.outputTokens };
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 === 0 ? Math.round(((s[mid - 1] ?? 0) + (s[mid] ?? 0)) / 2) : (s[mid] ?? 0);
}

function iso(ms: number): string {
  return ms > 0 ? new Date(ms).toISOString() : '';
}

function csvCell(v: string): string {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}
