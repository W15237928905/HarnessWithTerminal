import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';

import { Policy } from '../../src/harness/policy.js';
import { ALL_TOOLS } from '../../src/harness/tools.js';
import type { ToolContext } from '../../src/harness/tools.js';
import { runAgent } from '../../src/harness/loop.js';
import type { Provider, ProviderEvent } from '../../src/harness/provider/types.js';
import { TerminalManager } from '../../src/terminal/manager.js';

/**
 * 端到端剧本（T9）——用脚本化 provider + 真实 PTY 跑通三条主链路。
 *
 * 与 `docs/13` 的 26 个手工用例互补：这里不依赖真人按键与模型，可进 `npm test`。
 * 接管的前端渲染（Ctrl+T 的按键、窗口标题、退格）仍属手工项——需要真 TTY。
 */

/** 按剧本返回事件的假 provider（每次 stream 取下一幕）。 */
function scripted(turns: ProviderEvent[][]): Provider {
  let i = 0;
  return {
    name: 'scripted',
    model: 'scripted-0',
    async *stream(): AsyncGenerator<ProviderEvent> {
      const events = turns[i++] ?? [];
      for (const e of events) yield e;
    },
  };
}

const bashEchoFile = (): string =>
  process.platform === 'win32' ? 'Get-Content data.txt' : 'cat data.txt';

function tempWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'harness-e2e-'));
  mkdirSync(join(dir, '.harness', 'logs'), { recursive: true });
  return dir;
}

/**
 * Windows 上 `killAll()` 返回时 shell 进程的句柄可能还没完全释放，立刻 `rmSync` 会 EPERM。
 * 清理失败不该让断言结果变红，所以重试几次后放弃（临时目录交给系统回收）。
 */
function removeDir(dir: string): void {
  try {
    rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  } catch {
    /* 见上 */
  }
}

describe('S1 · Agent 用 read/edit/bash 完成一次「改文件」任务', () => {
  it('四个回合后文件被改、bash 看到新内容、最终文本正确', async () => {
    const dir = tempWorkspace();
    const m = new TerminalManager({ shellIntegration: false, cols: 100, rows: 24, cwd: dir });
    try {
      writeFileSync(join(dir, 'data.txt'), 'foo\n', 'utf8');
      const provider = scripted([
        [
          { type: 'tool_use', id: 't1', name: 'read', input: { path: 'data.txt' } },
          { type: 'stop', reason: 'tool_use' },
        ],
        [
          { type: 'tool_use', id: 't2', name: 'edit', input: { path: 'data.txt', old: 'foo', new: 'bar' } },
          { type: 'stop', reason: 'tool_use' },
        ],
        [
          { type: 'tool_use', id: 't3', name: 'bash', input: { command: bashEchoFile() } },
          { type: 'stop', reason: 'tool_use' },
        ],
        [{ type: 'text', delta: 'done' }, { type: 'stop', reason: 'end_turn' }],
      ]);

      const ctx: ToolContext = { cwd: dir, terminals: m, logDir: join(dir, '.harness', 'logs') };
      const result = await runAgent({
        provider,
        system: 'test',
        prompt: '把 foo 改成 bar 并确认',
        ctx,
        tools: ALL_TOOLS,
        maxTurns: 6,
      });

      expect(result.finalText).toBe('done');
      expect(readFileSync(join(dir, 'data.txt'), 'utf8')).toBe('bar\n');

      const results = result.messages
        .flatMap((msg) => msg.content)
        .filter((b): b is Extract<typeof b, { type: 'tool_result' }> => b.type === 'tool_result');
      // read → edit → bash 三条结果
      expect(results).toHaveLength(3);
      expect(results[0]?.content).toContain('foo');
      expect(results[1]?.content).toContain('已替换');
      expect(results[2]?.content).toContain('bar');
      // 这里关掉了 shell integration（跑得快），退出码不可用 → 用 state 与输出判断
      expect(results[2]?.content).toContain('state=prompt');
    } finally {
      await m.killAll();
      removeDir(dir);
    }
  }, 60_000);
});

describe('S2 · 人接管 → agent 被拦 → handback 后恢复（控制权闭环）', () => {
  it('submit → 人写入抢占 → agent blocked(floor) → handback → 恢复，事件流可查', async () => {
    const dir = tempWorkspace();
    const m = new TerminalManager({ shellIntegration: false, cols: 100, rows: 24, cwd: dir });
    try {
      const s = await m.default();
      const before = s.events.lastSeq;

      expect((await s.submit('agent', 'echo AGENT_1')).status).toBe('submitted');
      await s.read({ until: 'prompt', maxWaitMs: 15_000 });

      // 人接管：任意一次 human 写入都会抢占控制权
      s.write('human', 'echo HUMAN_HERE\r');
      expect(s.floor.owner).toBe('human');

      const blocked = await s.submit('agent', 'echo AGENT_NEVER');
      expect(blocked.status).toBe('blocked');
      if (blocked.status !== 'blocked') throw new Error('应当被 floor 拦截');
      expect(blocked.reason).toContain('floor');

      // 交还后 agent 恢复
      s.floor.handback('e2e-test');
      expect((await s.submit('agent', 'echo AGENT_2')).status).toBe('submitted');
      await s.read({ until: 'prompt', maxWaitMs: 15_000 });

      const floorTypes = s.events
        .since(before)
        .filter((e) => e.type === 'floor')
        .map((e) => (e.payload as { type?: string }).type);
      expect(floorTypes).toContain('preempted');
      expect(floorTypes).toContain('handback');

      const writes = s.events
        .since(before)
        .filter((e) => e.type === 'write')
        .map((e) => (e.payload as { src?: string }).src);
      expect(writes).toContain('human');
    } finally {
      await m.killAll();
      removeDir(dir);
    }
  }, 60_000);
});

describe('S3 · 策略：propose 转提案、delegate 直接拦、人的提交绕过策略', () => {
  it('propose 下 agent 提交被拦并回调提案；人手动提交可执行', async () => {
    const dir = tempWorkspace();
    const m = new TerminalManager({ shellIntegration: false, cols: 100, rows: 24, cwd: dir });
    try {
      const s = await m.default();
      const proposed: string[] = [];
      const policy = new Policy({
        mode: 'propose',
        onPropose: (text) => proposed.push(text),
      });
      policy.attach(s);

      const blocked = await s.submit('agent', 'echo PROPOSED');
      expect(blocked.status).toBe('blocked');
      if (blocked.status !== 'blocked') throw new Error('propose 应当拦截');
      expect(blocked.reason).toBe('mode:propose');
      expect(proposed).toEqual(['echo PROPOSED']);

      // 人以自己身份提交：不经过策略
      const human = await s.submit('human', 'echo HUMAN_RUN');
      expect(human.status).toBe('submitted');
      await s.read({ until: 'prompt', maxWaitMs: 15_000 });
      expect(s.snapshot(20).lines.join('\n')).toContain('HUMAN_RUN');
    } finally {
      await m.killAll();
      removeDir(dir);
    }
  }, 60_000);

  it('delegate 下危险命令直接拦、且不询问人', async () => {
    const dir = tempWorkspace();
    const m = new TerminalManager({ shellIntegration: false, cols: 100, rows: 24, cwd: dir });
    try {
      const s = await m.default();
      let asked = 0;
      const policy = new Policy({
        mode: 'delegate',
        askHuman: () => {
          asked += 1;
          return 'allow';
        },
      });
      policy.attach(s);

      const blocked = await s.submit('agent', 'rm -rf ./build');
      expect(blocked.status).toBe('blocked');
      if (blocked.status !== 'blocked') throw new Error('delegate 应当拦截危险命令');
      expect(blocked.reason).toContain('guard:');
      expect(asked).toBe(0); // delegate 的语义：不打扰人
    } finally {
      await m.killAll();
      removeDir(dir);
    }
  }, 60_000);
});
