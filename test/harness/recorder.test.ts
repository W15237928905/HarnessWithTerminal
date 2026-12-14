import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { RecordingProvider, ReplayProvider } from '../../src/harness/provider/recorder.js';
import type { Provider, ProviderEvent, ProviderRequest } from '../../src/harness/provider/types.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});

function tmpDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'rec-'));
  dirs.push(d);
  return d;
}

const req = (): ProviderRequest => ({ system: 'sys', messages: [], tools: [] });

const TURN1: ProviderEvent[] = [
  { type: 'text', delta: '我来跑一下' },
  { type: 'tool_use', id: 't1', name: 'bash', input: { command: 'echo hi' } },
  { type: 'stop', reason: 'tool_use' },
];
const TURN2: ProviderEvent[] = [
  { type: 'text', delta: '完成了' },
  { type: 'stop', reason: 'end_turn' },
];

function fake(turns: ProviderEvent[][]): Provider {
  let i = 0;
  return {
    name: 'fake',
    model: 'fake-model',
    async *stream(_r: ProviderRequest): AsyncGenerator<ProviderEvent> {
      const events = turns[i] ?? [];
      i += 1;
      for (const ev of events) yield ev;
    },
  };
}

async function collect(p: Provider, request = req()): Promise<ProviderEvent[]> {
  const out: ProviderEvent[] = [];
  for await (const ev of p.stream(request)) out.push(ev);
  return out;
}

describe('录制（RecordingProvider）', () => {
  it('落盘：每个 turn 一行分隔 + 逐条事件；上层拿到的流不被改变', async () => {
    const file = join(tmpDir(), 'rec.jsonl');
    const provider = new RecordingProvider(fake([TURN1, TURN2]), file);

    expect(await collect(provider)).toEqual(TURN1);
    expect(await collect(provider)).toEqual(TURN2);

    const lines = readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(1 + TURN1.length + 1 + TURN2.length);
    expect(lines.filter((l) => l.includes('__request'))).toHaveLength(2);
    expect(provider.name).toContain('record');
  });
});

describe('回放（ReplayProvider）', () => {
  it('发生接管的录像不能重新执行被取消的计划，普通旧录像不受影响', async () => {
    const file = join(tmpDir(), 'run.jsonl');
    const recorder = new RecordingProvider(fake([TURN1, TURN2]), file);
    const plan = new AbortController();
    const opts = { ...req(), signal: plan.signal };
    await collect(recorder, opts);
    const replay = new ReplayProvider(file);
    expect(await collect(replay, opts)).toEqual(TURN1);
    plan.abort();
    expect(() => new ReplayProvider(file)).toThrow('接管');
    await expect(collect(replay)).rejects.toThrow('接管');
  });

  it('按轮吐回录制的事件；放完后给干净的 stop', async () => {
    const file = join(tmpDir(), 'rec.jsonl');
    const recorder = new RecordingProvider(fake([TURN1, TURN2]), file);
    await collect(recorder);
    await collect(recorder);

    const replay = new ReplayProvider(file);
    expect(await collect(replay)).toEqual(TURN1);
    expect(await collect(replay)).toEqual(TURN2);
    // 录像放完：不联网、不空转
    expect(await collect(replay)).toEqual([{ type: 'stop', reason: 'end_turn' }]);
  });

  it('文件不存在 → 可读错误', () => {
    expect(() => new ReplayProvider(join(tmpDir(), 'nope.jsonl'))).toThrow(/找不到录像文件/);
  });
});
