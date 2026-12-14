import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import {
  EventLog,
  dirSink,
  memorySink,
  mergeLogs,
  timelineToJSONL,
} from '../../src/terminal/events.js';
import { TerminalManager } from '../../src/terminal/manager.js';

// ───────────────────────── 纯逻辑 ─────────────────────────

describe('EventLog', () => {
  it('seq 从 1 单调递增，并带上 stream 与时间', () => {
    let t = 1000;
    const log = new EventLog({ stream: 's_a', now: () => ++t });
    const a = log.emit('write', { text: 'ls' });
    const b = log.emit('submit', { text: 'ls' }, 'h1');

    expect(a.seq).toBe(1);
    expect(b.seq).toBe(2);
    expect(a.stream).toBe('s_a');
    expect(b.screenHash).toBe('h1');
    expect(b.at).toBeGreaterThan(a.at);
    expect(log.lastSeq).toBe(2);
  });

  it('since 返回该 seq 之后的事件', () => {
    const log = new EventLog({ stream: 's', now: () => 1 });
    log.emit('data');
    log.emit('write');
    log.emit('submit');
    expect(log.since(1).map((e) => e.type)).toEqual(['write', 'submit']);
    expect(log.since(99)).toEqual([]);
    expect(log.since(0)).toHaveLength(3);
  });

  it('内存缓冲有上限，超出丢最旧', () => {
    const log = new EventLog({ stream: 's', maxBuffer: 3, now: () => 1 });
    for (let i = 0; i < 5; i++) log.emit('data', { i });
    expect(log.size).toBe(3);
    expect(log.all().map((e) => (e.payload as { i: number }).i)).toEqual([2, 3, 4]);
    // seq 仍然连续递增，不因丢弃而回退
    expect(log.lastSeq).toBe(5);
  });

  it('JSONL 往返：写出再解析得到等价事件', () => {
    const log = new EventLog({ stream: 's', now: () => 42 });
    log.emit('session_created', { id: 's' });
    log.emit('osc', { kind: 'command_end', exitCode: 0 }, 'abc');
    const parsed = EventLog.parseJSONL(log.toJSONL());
    expect(parsed).toEqual([...log.all()]);
  });

  it('parseJSONL 跳过坏行', () => {
    const text = '{"seq":1,"at":1,"stream":"s","type":"data"}\nnot-json\n{"seq":2,"at":2,"stream":"s","type":"exit"}';
    expect(EventLog.parseJSONL(text)).toHaveLength(2);
  });

  it('sink 失败不影响 emit，监听器异常也不影响', () => {
    const log = new EventLog({
      stream: 's',
      now: () => 1,
      sinks: [
        () => {
          throw new Error('sink boom');
        },
      ],
    });
    log.on(() => {
      throw new Error('listener boom');
    });
    expect(() => log.emit('data')).not.toThrow();
    expect(log.lastSeq).toBe(1);
  });
});

describe('mergeLogs / timelineToJSONL', () => {
  it('按时间合并多条流', () => {
    let t = 0;
    const a = new EventLog({ stream: 'a', now: () => ++t });
    const b = new EventLog({ stream: 'b', now: () => ++t });
    a.emit('write');
    b.emit('write');
    a.emit('submit');
    const merged = mergeLogs([a, b]);
    expect(merged.map((e) => e.stream)).toEqual(['a', 'b', 'a']);
    expect(timelineToJSONL(merged).split('\n')).toHaveLength(3);
  });
});

describe('dirSink', () => {
  it('按 stream 分文件落盘', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hx-events-'));
    const sink = dirSink(dir);
    sink({ seq: 1, at: 1, stream: 's_x', type: 'write' });
    sink({ seq: 2, at: 2, stream: 's_x', type: 'submit' });
    sink({ seq: 1, at: 3, stream: '__manager__', type: 'session_created' });

    const x = join(dir, 's_x.jsonl');
    const m = join(dir, '__manager__.jsonl');
    expect(existsSync(x)).toBe(true);
    expect(existsSync(m)).toBe(true);
    expect(readFileSync(x, 'utf8').trim().split('\n')).toHaveLength(2);
    expect(readFileSync(m, 'utf8').trim().split('\n')).toHaveLength(1);
  });
});

// ───────────────────────── 与会话/管理器集成 ─────────────────────────

const mk = (opts: { eventDir?: string; eventGroup?: string } = {}): TerminalManager =>
  new TerminalManager({ shellIntegration: false, cols: 100, rows: 24, ...opts });

describe('会话事件（真实 shell）', () => {
  it('submit 与 state 变化会进入事件流', async () => {
    const m = mk();
    try {
      const s = await m.create({ name: 'e1' });
      const before = s.events.lastSeq;

      await s.submit('agent', 'echo hi');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });

      const kinds = s.events.since(before).map((e) => e.type);
      expect(kinds).toContain('submit');
      expect(kinds).toContain('data');
      expect(s.events.all().some((e) => e.type === 'state')).toBe(true);
      expect(s.events.all().every((e) => e.stream === s.id)).toBe(true);
    } finally {
      await m.killAll();
    }
  }, 40_000);

  it('keys 事件把 Ctrl-C 记成人可读的名字，并区分 human / agent', async () => {
    const m = mk();
    try {
      const s = await m.create({ name: 'e2' });
      s.keys('human', '\x03');
      s.keys('agent', '\x03');
      const keys = s.events.all().filter((e) => e.type === 'keys');
      expect(keys).toHaveLength(2);
      expect(keys[0]?.payload).toMatchObject({ src: 'human', key: 'ctrl+c' });
      expect(keys[1]?.payload).toMatchObject({ src: 'agent', key: 'ctrl+c' });
    } finally {
      await m.killAll();
    }
  }, 40_000);

  it('interrupt 事件与 keys 分开：记录 SIGINT 与来源', async () => {
    const m = mk();
    try {
      const s = await m.create({ name: 'e2b' });
      s.interrupt('human');
      const ev = s.events.all().find((e) => e.type === 'interrupt');
      expect(ev?.payload).toMatchObject({ src: 'human', signal: 'SIGINT' });
      // 不伪装成按键事件
      expect(s.events.all().some((e) => e.type === 'keys')).toBe(false);
    } finally {
      await m.killAll();
    }
  }, 40_000);

  it('manager.watch 能收到管理器事件与会话事件（合流）', async () => {
    const m = mk();
    const seen: string[] = [];
    const off = m.watch((e) => seen.push(e.type));
    try {
      const s = await m.create({ name: 'e3' });
      await s.submit('agent', 'echo hi');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });
      expect(seen).toContain('session_created');
      expect(seen).toContain('submit');
      expect(m.events.all().map((e) => e.type)).toContain('session_created');
    } finally {
      await m.killAll();
      expect(seen).toContain('session_closed');
      off();
    }
  }, 40_000);

  it('eventDir 会把会话事件落成 JSONL', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'hx-managed-'));
    const m = mk({ eventDir: dir, eventGroup: 'run-1' });
    try {
      const s = await m.create({ name: 'e4' });
      await s.submit('agent', 'echo hi');
      await s.read({ until: 'prompt', maxWaitMs: 10_000 });

      expect(existsSync(join(dir, `${s.id}.jsonl`))).toBe(true);
      expect(existsSync(join(dir, '__manager__.jsonl'))).toBe(true);

      const parsed = EventLog.parseJSONL(readFileSync(join(dir, `${s.id}.jsonl`), 'utf8'));
      expect(parsed.length).toBeGreaterThan(0);
      expect(parsed.every(e => e.group === 'run-1')).toBe(true);
      expect(EventLog.parseJSONL(readFileSync(join(dir, '__manager__.jsonl'), 'utf8'))[0]?.group).toBe('run-1');
      expect(parsed.map((e) => e.seq)).toEqual([...parsed.map((e) => e.seq)].sort((a, b) => a - b));
    } finally {
      await m.killAll();
    }
  }, 40_000);

  it('memorySink 可用来在测试里收集事件', () => {
    const { sink, events } = memorySink();
    const log = new EventLog({ stream: 's', sinks: [sink], now: () => 1 });
    log.emit('write', { text: 'x' });
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe('write');
  });
});
