/**
 * 演示路径自检（M4 / T18）——**不调模型**，只验「演示时会用到的机制」还在。
 *
 * 与 `npm test` 的分工：单测测逻辑与契约；这里测**演示路径的关键 marker**，
 * 一条命令跑完（约 10s），适合作答辩前 1 分钟的仪式。
 */

import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { TerminalManager } from '../src/terminal/manager.js';
import { SessionStore, type SessionMeta } from '../src/harness/store.js';
import { RecordingProvider, ReplayProvider } from '../src/harness/provider/recorder.js';
import { ALL_TOOLS } from '../src/harness/tools.js';
import { SUBAGENT_TOOL_NAMES, makeTaskTool } from '../src/harness/subagent.js';
import type { Provider, ProviderEvent, ProviderRequest } from '../src/harness/provider/types.js';
import type { Message } from '../src/harness/provider/types.js';

type Result = { name: string; ok: boolean; detail: string };
const results: Result[] = [];

async function check(name: string, fn: () => Promise<string> | string): Promise<void> {
  process.stdout.write(`  … ${name}\n`);
  try {
    const detail = await fn();
    results.push({ name, ok: true, detail });
  } catch (e) {
    results.push({ name, ok: false, detail: e instanceof Error ? e.message : String(e) });
  }
}

function fakeProvider(turns: ProviderEvent[][]): Provider {
  let i = 0;
  return {
    name: 'fake',
    model: 'fake',
    async *stream(_req: ProviderRequest): AsyncGenerator<ProviderEvent> {
      const evs = turns[i] ?? [];
      i += 1;
      for (const ev of evs) yield ev;
    },
  };
}

async function main(): Promise<void> {
  const tmp = mkdtempSync(join(tmpdir(), 'demo-check-'));
  const managers: TerminalManager[] = [];
  try {
    await check('terminal: 真实 PTY 能提交命令并拿到 exit code / OSC 检测', async () => {
      const mgr = new TerminalManager({ cols: 100, rows: 30, cwd: tmp });
      managers.push(mgr);
      const s = await mgr.default();
      const { submit: r, snapshot: snap } = await s.run('echo demo-check-ok', { idleMs: 500, maxWaitMs: 15_000 });
      if (r.status !== 'submitted') throw new Error(`submit=${r.status}`);
      if (!snap.lines.some(line => line.trim() === 'demo-check-ok')) throw new Error('屏幕里没看到 echo 输出');
      if (s.status().exitCode !== 0) throw new Error(`exitCode=${String(s.status().exitCode)}`);
      return `detectedBy=${s.status().detectedBy} exit=0`;
    });

    await check('floor: 人写入自动抢占，agent 提交被拦，handback 后恢复', async () => {
      const mgr = new TerminalManager({ cols: 100, rows: 30, cwd: tmp });
      managers.push(mgr);
      const s = await mgr.default();
      // 人提交空行，交还时没有残留草稿。
      s.write('human', '\r');
      const blocked = await s.submit('agent', 'echo should-be-blocked');
      const owner = s.floor.owner;
      s.floor.handback('demo-check');
      const { submit: after, snapshot } = await s.run('echo after-handback', { maxWaitMs: 15_000 });
      if (blocked.status !== 'blocked') throw new Error(`blocked=${blocked.status}`);
      if (owner !== 'human') throw new Error(`owner=${owner}`);
      if (after.status !== 'submitted') throw new Error(`after=${after.status}`);
      if (snapshot.exitCode !== 0 || !snapshot.lines.some(line => line.trim() === 'after-handback')) {
        throw new Error('交还后未看到预期的执行结果');
      }
      return 'preempted→blocked→handback→submitted→exit=0';
    });

    await check('memory: SessionStore 写入后能按 latest 恢复完整 messages', () => {
      const store = new SessionStore({ workspace: tmp });
      const id = store.newId();
      const meta: SessionMeta = { v: 1, id, createdAt: Date.now(), workspace: tmp, model: 'fake' };
      const messages: Message[] = [
        { role: 'user', content: [{ type: 'text', text: '记住：demo-check' }] },
        { role: 'assistant', content: [{ type: 'text', text: '好' }] },
      ];
      store.ensure(meta);
      store.appendTurn(id, messages);
      const loaded = store.load('latest');
      if (loaded?.turns !== 1) throw new Error(`turns=${String(loaded?.turns)}`);
      if (!JSON.stringify(loaded.messages).includes('demo-check')) throw new Error('恢复内容不对');
      return `turns=1 id=${id.slice(-4)}`;
    });

    await check('replay: 录制 ProviderEvent 后能离线回放（不带网络/key）', async () => {
      const file = join(tmp, 'demo-check.jsonl');
      const rec = new RecordingProvider(
        fakeProvider([[{ type: 'text', delta: 'hi' }, { type: 'stop', reason: 'end_turn' }]]),
        file,
      );
      const recorded: ProviderEvent[] = [];
      for await (const ev of rec.stream({ system: '', messages: [], tools: [] })) recorded.push(ev);
      const replay = new ReplayProvider(file);
      const replayed: ProviderEvent[] = [];
      for await (const ev of replay.stream({ system: '', messages: [], tools: [] })) replayed.push(ev);
      if (JSON.stringify(replayed) !== JSON.stringify(recorded)) throw new Error('回放事件与录制不一致');
      return `${replayed.length} events`;
    });

    await check('tool surface: 固定 5 个 + task 默认不注册（可 --subagents 打开）', () => {
      if (ALL_TOOLS.length !== 5) throw new Error(`ALL_TOOLS=${ALL_TOOLS.length}`);
      if (ALL_TOOLS.some((t) => t.name === 'task')) throw new Error('task 不该在默认工具面');
      if ((SUBAGENT_TOOL_NAMES as readonly string[]).includes('task')) throw new Error('子代理不可递归');
      const tool = makeTaskTool({
        provider: fakeProvider([]),
        workspace: tmp,
        logDir: tmp,
        cols: 80,
        rows: 24,
      });
      if (tool.name !== 'task') throw new Error('task 工具名不对');
      return '5 + task(optional)';
    });
  } finally {
    for (const m of managers) {
      await m.killAll().catch(() => {});
    }
    rmSync(tmp, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }

  console.log('');
  console.log('demo-check（不调模型）');
  for (const r of results) {
    console.log(`  ${r.ok ? 'PASS' : 'FAIL'}  ${r.name}  —  ${r.detail}`);
  }
  const failed = results.filter((r) => !r.ok).length;
  console.log('');
  console.log(failed === 0 ? `ALL PASS（${results.length}/${results.length}）` : `FAILED ${failed}/${results.length}`);
  process.exit(failed === 0 ? 0 : 1);
}

void main();
