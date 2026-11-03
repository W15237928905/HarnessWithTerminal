import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import { SessionStore, type SessionMeta } from '../../src/harness/store.js';
import type { Message } from '../../src/harness/provider/types.js';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
});

function mk(keep?: number): { store: SessionStore; ws: string } {
  const ws = mkdtempSync(join(tmpdir(), 'store-'));
  dirs.push(ws);
  return { store: new SessionStore({ workspace: ws, ...(keep !== undefined ? { keep } : {}) }), ws };
}

const meta = (id: string): SessionMeta => ({ v: 1, id, createdAt: Date.now(), workspace: 'ws', model: 'm' });
const turn = (text: string): Message[] => [
  { role: 'user', content: [{ type: 'text', text }] },
  { role: 'assistant', content: [{ type: 'text', text: `re:${text}` }] },
];

describe('SessionStore（会话记忆）', () => {
  it('newId 可读且带随机后缀', () => {
    const { store } = mk();
    const id = store.newId();
    expect(id).toMatch(/^\d{8}-\d{6}-[0-9a-f]{4}$/);
    expect(store.newId()).not.toBe(id);
  });

  it('ensure + appendTurn → 文件是 meta + 每轮一行；load 给出最后一轮', () => {
    const { store } = mk();
    const id = store.newId();
    store.ensure(meta(id));
    store.appendTurn(id, turn('第一轮'));
    store.appendTurn(id, turn('第二轮'));

    const file = join(store.dir, `${id}.jsonl`);
    const lines = readFileSync(file, 'utf8').trim().split('\n');
    expect(lines).toHaveLength(3);
    expect(JSON.parse(lines[0]!).type).toBe('meta');

    const loaded = store.load(id);
    expect(loaded?.turns).toBe(2);
    expect(loaded?.meta.id).toBe(id);
    // 恢复的是「最后一轮结束时的完整 messages」
    expect(loaded?.messages).toHaveLength(2);
    expect(JSON.stringify(loaded?.messages)).toContain('第二轮');
  });

  it('不写 id 时取最新会话（按 mtime）', async () => {
    const { store } = mk();
    const a = store.newId();
    store.ensure(meta(a));
    store.appendTurn(a, turn('a'));
    await new Promise((r) => setTimeout(r, 15));
    const b = store.newId();
    store.ensure(meta(b));
    store.appendTurn(b, turn('b'));

    expect(store.load('latest')?.meta.id).toBe(b);
    expect(store.load()?.meta.id).toBe(b);
  });

  it('支持 id 前缀匹配', () => {
    const { store } = mk();
    const id = store.newId();
    store.ensure(meta(id));
    store.appendTurn(id, turn('x'));
    expect(store.load(id.slice(0, 8))?.meta.id).toBe(id);
    expect(store.load('nope')).toBeUndefined();
  });

  it('坏行被跳过，不影响其它轮', () => {
    const { store } = mk();
    const id = store.newId();
    store.ensure(meta(id));
    store.appendTurn(id, turn('好的一轮'));
    writeFileSync(join(store.dir, `${id}.jsonl`), '这不是 JSON\n', { flag: 'a', encoding: 'utf8' });

    const loaded = store.load(id);
    expect(loaded?.turns).toBe(1);
    expect(JSON.stringify(loaded?.messages)).toContain('好的一轮');
  });

  it('prune 只保留最近 keep 个会话', async () => {
    const { store } = mk(2);
    const ids: string[] = [];
    for (const name of ['a', 'b', 'c']) {
      const id = store.newId();
      ids.push(id);
      store.ensure(meta(id));
      store.appendTurn(id, turn(name));
      await new Promise((r) => setTimeout(r, 15));
    }
    expect(store.list()).toHaveLength(2);
    expect(store.load(ids[0]!)).toBeUndefined();
    expect(store.load(ids[2]!)?.turns).toBe(1);
  });
});
