/**
 * 录制回放（M3 / T17）——最小版。
 *
 * 目的（详见 `docs/harness/23-record-replay.md`）：
 *   1. **答辩兜底**：断网 / 限流 / 额度用尽时，仍能完整演示（模型是录像，终端与工具是真的）；
 *   2. **可复现**：同一段录像可以重跑，验证「同样的模型输出下，系统行为是否一致」；
 *   3. **不花 token 地调试**：bug 只在高频调用下出现时，录一次就能稳定复现。
 *
 * 只录 `ProviderEvent`——它本来就是唯一归一化层（AGENTS §5.6），
 * 所以「换 API 格式不会让已录数据失效」这条承诺在这里兑现。
 *
 * 文件格式（一行一个事件，`{"__request":true}` 是一轮的起点）：
 *   {"__request":true}
 *   {"type":"text","delta":"…"}
 *   {"type":"tool_use","id":"…","name":"bash","input":{…}}
 *   {"type":"stop","reason":"tool_use"}
 *   {"__request":true}
 *   …
 */

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';

import type { Provider, ProviderEvent, ProviderRequest } from './types.js';

const MARK = '__request';
const INTERRUPTED = '{"__interrupted":true}';

/** 包一层：事件原样透传给上层，同时落盘。 */
export class RecordingProvider implements Provider {
  readonly name: string;
  readonly model: string;
  private readonly markInterrupted = (): void => {
    try {
      appendFileSync(this.file, INTERRUPTED + '\n');
    } catch {
      // 事件回调中抛错会终止进程。将错误带回下一次请求。
      this.failed = true;
    }
  };
  private failed = false;
  private readonly inner: Provider;
  private readonly file: string;

  constructor(inner: Provider, file: string) {
    this.inner = inner;
    this.file = file;
    this.name = `record(${inner.name})`;
    this.model = inner.model;
  }

  async *stream(req: ProviderRequest): AsyncGenerator<ProviderEvent> {
    mkdirSync(dirname(this.file), { recursive: true });
    // 已录下的工具可能因接管而跳过。原样回放会把这些旧操作真的执行一遍。
    if (this.failed) throw new Error('无法标记录像中断，请勿回放该文件');
    req.signal?.addEventListener('abort', this.markInterrupted, { once: true });
    appendFileSync(this.file, `${JSON.stringify({ [MARK]: true })}\n`, 'utf8');
    for await (const ev of this.inner.stream(req)) {
      appendFileSync(this.file, `${JSON.stringify(ev)}\n`, 'utf8');
      yield ev;
    }
  }
}

/**
 * 回放：按顺序吐出录制的 `ProviderEvent`，不联网、不需要 key。
 * 录像放完后补一个 `stop(end_turn)`，让 loop 正常收尾。
 */
export class ReplayProvider implements Provider {
  readonly name = 'replay';
  readonly model = 'replay';
  private readonly lines: string[];
  private cursor = 0;
  private interrupted = false;
  private readonly stop = (): void => { this.interrupted = true; };

  constructor(file: string) {
    if (!existsSync(file)) throw new Error(`找不到录像文件：${file}`);
    this.lines = readFileSync(file, 'utf8')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l !== '');
    if (this.lines.includes(INTERRUPTED)) throw new Error('录像包含任务中途接管，无法安全重放旧计划');
  }

  /** 还剩多少条事件没放（给 CLI 显示用）。 */
  get remaining(): number {
    return this.lines.length - this.cursor;
  }

  async *stream(req: ProviderRequest): AsyncGenerator<ProviderEvent> {
    if (this.interrupted) throw new Error('接管后录像已与现场不符，请结束回放。');
    req.signal?.addEventListener('abort', this.stop, { once: true });
    // 跳过本轮起点分隔行
    while (this.cursor < this.lines.length && isMark(this.lines[this.cursor]!)) this.cursor += 1;

    let emitted = 0;
    while (this.cursor < this.lines.length) {
      const line = this.lines[this.cursor]!;
      if (isMark(line)) break; // 下一轮的起点，留给下一次 stream()
      this.cursor += 1;
      try {
        yield JSON.parse(line) as ProviderEvent;
        emitted += 1;
      } catch {
        /* 坏行跳过 */
      }
    }

    if (emitted === 0) {
      // 录像已放完（或这一轮是空的）：给一个干净的收尾，避免 loop 空转
      yield { type: 'stop', reason: 'end_turn' };
    }
  }
}

function isMark(line: string): boolean {
  return line.includes(`"${MARK}"`) && line.includes('true');
}
