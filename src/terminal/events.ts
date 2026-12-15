/**
 * 事件流：终端层的一切状态变化都产出带 `seq` 的事件。
 *
 * 为什么需要它（见 docs/architecture/collaboration.md）：
 *  1. **可回放**：没有事件流，「人接管过」「命令被拦过」就无法在事后重建。
 *  2. **可测试**：事件是纯数据，断言的粒度比屏幕文本细。
 *  3. **可进上下文**：人类动作要作为事件回流给模型，而不是让模型看屏幕猜。
 *
 * 设计取舍：
 *  - `data` 只记字节数，不记内容（一次命令可能几百 KB，记下来日志会爆）。
 *    屏幕内容通过 `state` / `snapshot` 事件上的 `screenHash` 与 `tail` 表达。
 *  - `seq` 由每个 log 自己从 1 递增；跨 stream 的全局顺序由 `at` 时间戳表达。
 */

import { appendFileSync, mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export type TermEventType =
  | 'session_created'
  | 'session_closed'
  | 'data'
  | 'write'
  | 'submit'
  | 'keys'
  | 'interrupt'
  | 'osc'
  | 'state'
  | 'snapshot'
  | 'floor'
  | 'guard'
  | 'exit'
  | 'error';

export interface TermEvent {
  /** 该 stream 内单调递增，从 1 开始 */
  seq: number;
  /** 毫秒时间戳 */
  at: number;
  /** 事件所属流：终端 id，或 '__manager__' */
  stream: string;
  /** 可选的落盘分组标识，由上层指定。同一组可包含多个终端流。 */
  group?: string;
  type: TermEventType;
  payload?: unknown;
  /** 变化后的屏幕指纹（对 state / osc / snapshot 有意义） */
  screenHash?: string;
}

export interface EventLogOptions {
  stream: string;
  /** 每条事件的落盘回调（可多个） */
  sinks?: Array<(e: TermEvent) => void>;
  /** 内存缓冲上限，超出丢最旧。默认 10000 */
  maxBuffer?: number;
  /** 便于测试注入时间 */
  now?: () => number;
}

export class EventLog {
  readonly stream: string;
  private seq = 0;
  private readonly buf: TermEvent[] = [];
  private readonly listeners = new Set<(e: TermEvent) => void>();
  private readonly sinks: Array<(e: TermEvent) => void>;
  private readonly maxBuffer: number;
  private readonly now: () => number;

  constructor(opts: EventLogOptions) {
    this.stream = opts.stream;
    this.sinks = opts.sinks ?? [];
    this.maxBuffer = opts.maxBuffer ?? 10_000;
    this.now = opts.now ?? Date.now;
  }

  emit(type: TermEventType, payload?: unknown, screenHash?: string): TermEvent {
    const ev: TermEvent = { seq: ++this.seq, at: this.now(), stream: this.stream, type };
    if (payload !== undefined) ev.payload = payload;
    if (screenHash !== undefined) ev.screenHash = screenHash;

    this.buf.push(ev);
    if (this.buf.length > this.maxBuffer) this.buf.shift();

    for (const sink of this.sinks) {
      try {
        sink(ev);
      } catch {
        /* 落盘失败不能影响主流程 */
      }
    }
    for (const fn of this.listeners) {
      try {
        fn(ev);
      } catch {
        /* 监听器异常不能影响主流程 */
      }
    }
    return ev;
  }

  get lastSeq(): number {
    return this.seq;
  }

  get size(): number {
    return this.buf.length;
  }

  all(): readonly TermEvent[] {
    return this.buf;
  }

  /** 取 seq 之后的事件（不含该 seq）。 */
  since(seq: number): TermEvent[] {
    if (seq <= 0) return [...this.buf];
    const i = this.buf.findIndex((e) => e.seq > seq);
    return i < 0 ? [] : this.buf.slice(i);
  }

  on(fn: (e: TermEvent) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  clear(): void {
    this.buf.length = 0;
  }

  toJSONL(): string {
    return this.buf.map((e) => JSON.stringify(e)).join('\n');
  }

  /** 解析 JSONL；坏行会被跳过而不是抛错（回放要尽量宽容）。 */
  static parseJSONL(text: string): TermEvent[] {
    const out: TermEvent[] = [];
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (t === '') continue;
      try {
        const e = JSON.parse(t) as TermEvent;
        if (typeof e.seq === 'number' && typeof e.type === 'string') out.push(e);
      } catch {
        /* 跳过坏行 */
      }
    }
    return out;
  }
}

/** 把事件追加写到文件（每行一个 JSON）。目录不存在会自动创建。 */
export function fileSink(path: string): (e: TermEvent) => void {
  let ready = false;
  return (e: TermEvent) => {
    if (!ready) {
      mkdirSync(dirname(path), { recursive: true });
      ready = true;
    }
    appendFileSync(path, JSON.stringify(e) + '\n', 'utf8');
  };
}

/** 收进数组的 sink，测试与调试用。 */
export function memorySink(): { sink: (e: TermEvent) => void; events: TermEvent[] } {
  const events: TermEvent[] = [];
  return { sink: (e) => events.push(e), events };
}

/**
 * 按 stream 分文件的 sink：每个流写 `<dir>/<stream>.jsonl`。
 * 会话 id 在创建时才确定，所以不能用固定的 fileSink。
 */
export function dirSink(dir: string, group?: string): (e: TermEvent) => void {
  const cache = new Map<string, (e: TermEvent) => void>();
  return (e: TermEvent) => {
    let sink = cache.get(e.stream);
    if (!sink) {
      sink = fileSink(`${dir}/${e.stream}.jsonl`);
      cache.set(e.stream, sink);
    }
    sink(group === undefined ? e : { ...e, group });
  };
}

/** 把多个 log 的事件合成一条时间线（按 at 排序），用于导出与回放。 */
export function mergeLogs(logs: EventLog[]): TermEvent[] {
  return logs
    .flatMap((l) => [...l.all()])
    .sort((a, b) => a.at - b.at || a.stream.localeCompare(b.stream) || a.seq - b.seq);
}

/** 把一条时间线写成 JSONL。 */
export function timelineToJSONL(events: TermEvent[]): string {
  return events.map((e) => JSON.stringify(e)).join('\n');
}
