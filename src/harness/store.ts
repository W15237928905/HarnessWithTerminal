/**
 * 会话持久化（M3 / T14）——最小版。
 *
 * 位置：`<workspace>/.harness/sessions/<id>.jsonl`
 *   **工作区级**：不同工作区就是不同会话，与代码仓库解耦（决策 D1，用户定）。
 *
 * 格式（append-only，坏了只坏最后一行）：
 *   {"type":"meta","v":1,"id":"…","createdAt":…,"workspace":"…","model":"…"}
 *   {"type":"turn","at":…,"messages":[…]}      ← 每轮结束追加**完整** messages 快照
 *   {"type":"turn",…}
 *
 * 刻意不做：增量 diff、索引、会话树、终端进程恢复（PTY 跨进程不可恢复，见 T14 文档）。
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

import type { Message } from './provider/types.js';

export interface SessionMeta {
  v: 1;
  id: string;
  createdAt: number;
  workspace: string;
  model: string;
}

export interface LoadedSession {
  meta: SessionMeta;
  /** 最近一轮的完整 messages（= 恢复出来的对话历史） */
  messages: Message[];
  /** 文件里有效 turn 的条数 */
  turns: number;
}

const DEFAULT_KEEP = 10;

export class SessionStore {
  readonly dir: string;
  private readonly keep: number;

  constructor(opts: { workspace: string; keep?: number }) {
    this.dir = join(opts.workspace, '.harness', 'sessions');
    this.keep = opts.keep ?? DEFAULT_KEEP;
  }

  /** 时间戳 + 4 位随机 hex，目录里可读、可排序。 */
  newId(): string {
    const d = new Date();
    const p = (n: number): string => String(n).padStart(2, '0');
    const ts =
      `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}` +
      `-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
    return `${ts}-${Math.random().toString(16).slice(2, 6)}`;
  }

  /** 写 meta 行；文件已存在则不动（重复 resume 不会清空历史）。 */
  ensure(meta: SessionMeta): void {
    mkdirSync(this.dir, { recursive: true });
    const file = this.fileOf(meta.id);
    if (existsSync(file)) return;
    writeFileSync(file, `${JSON.stringify({ type: 'meta', ...meta })}\n`, 'utf8');
    this.prune();
  }

  /** 追加一轮（整份 messages 快照）。 */
  appendTurn(id: string, messages: Message[]): void {
    mkdirSync(this.dir, { recursive: true });
    appendFileSync(this.fileOf(id), `${JSON.stringify({ type: 'turn', at: Date.now(), messages })}\n`, 'utf8');
  }

  /** `ref` 为空或 'latest' → 最新会话；否则按 id 前缀匹配。 */
  load(ref?: string): LoadedSession | undefined {
    const id = ref === undefined || ref === 'latest' ? this.latestId() : this.resolveId(ref);
    if (id === undefined) return undefined;

    let raw: string;
    try {
      raw = readFileSync(this.fileOf(id), 'utf8');
    } catch {
      return undefined;
    }

    let meta: SessionMeta | undefined;
    let lastMessages: Message[] | undefined;
    let turns = 0;
    for (const line of raw.split('\n')) {
      if (line.trim() === '') continue;
      let parsed: Record<string, unknown>;
      try {
        parsed = JSON.parse(line) as Record<string, unknown>;
      } catch {
        continue; // 坏行（写到一半被杀）→ 跳过，不影响其它行
      }
      if (parsed['type'] === 'meta') meta = parsed as unknown as SessionMeta;
      if (parsed['type'] === 'turn' && Array.isArray(parsed['messages'])) {
        lastMessages = parsed['messages'] as Message[];
        turns += 1;
      }
    }
    if (meta === undefined || lastMessages === undefined) return undefined;
    return { meta, messages: lastMessages, turns };
  }

  /** 目录里的会话（新→旧），只读文件头，不解析整份历史。 */
  list(): Array<{ id: string; createdAt: number; bytes: number }> {
    if (!existsSync(this.dir)) return [];
    const files = readdirSync(this.dir).filter((f) => f.endsWith('.jsonl'));
    const out = files.map((f) => {
      const full = join(this.dir, f);
      const st = statSync(full);
      return { id: f.slice(0, -'.jsonl'.length), createdAt: st.mtimeMs, bytes: st.size };
    });
    return out.sort((a, b) => b.createdAt - a.createdAt);
  }

  /** 只保留最近 `keep` 个会话文件（写新会话时调用）。 */
  prune(): number {
    const files = this.list();
    let removed = 0;
    for (const item of files.slice(this.keep)) {
      try {
        rmSync(join(this.dir, `${item.id}.jsonl`));
        removed += 1;
      } catch {
        /* 删不掉就算了，不影响主流程 */
      }
    }
    return removed;
  }

  // ───────── 内部 ─────────

  private fileOf(id: string): string {
    return join(this.dir, `${id}.jsonl`);
  }

  private latestId(): string | undefined {
    return this.list()[0]?.id;
  }

  private resolveId(ref: string): string | undefined {
    if (existsSync(this.fileOf(ref))) return ref;
    return this.list().find((i) => i.id.startsWith(ref))?.id;
  }
}
