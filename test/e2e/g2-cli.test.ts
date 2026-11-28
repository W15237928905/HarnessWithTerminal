import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { afterEach, describe, expect, it } from 'vitest';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '..', '..');
const TSX_CLI = join(ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs');
const WS: string[] = [];

function tempWorkspace(): string {
  const ws = mkdtempSync(join(tmpdir(), 'g2-cli-'));
  WS.push(ws);
  return ws;
}

afterEach(async () => {
  for (const ws of WS.splice(0)) {
    try {
      rmSync(ws, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    } catch {
      // Windows 上子 shell 可能还短暂占着 cwd；给进程退出留一点时间后重试一次
      await new Promise((r) => setTimeout(r, 500));
      rmSync(ws, { recursive: true, force: true, maxRetries: 8, retryDelay: 200 });
    }
  }
});

function writeRecording(ws: string, turns: string[]): void {
  const dir = join(ws, '.harness', 'records');
  mkdirSync(dir, { recursive: true });
  const lines: string[] = [];
  for (const text of turns) {
    lines.push(JSON.stringify({ __request: true }));
    lines.push(JSON.stringify({ type: 'text', delta: text }));
    lines.push(JSON.stringify({ type: 'stop', reason: 'end_turn' }));
  }
  writeFileSync(join(dir, 'g2.jsonl'), `${lines.join('\n')}\n`, 'utf8');
}

function writeRecordingLines(ws: string, lines: string[]): void {
  const dir = join(ws, '.harness', 'records');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'g2.jsonl'), `${lines.join('\n')}\n`, 'utf8');
}

function runCli(ws: string, lines: string[]): Promise<{ code: number | null; output: string }> {
  return new Promise((resolvePromise, reject) => {
    const child = spawn(process.execPath, [TSX_CLI, 'src/index.ts', `--dir=${ws}`, '--replay=g2'], {
      cwd: ROOT,
      env: { ...process.env, HARNESS_SI: '0' },
      stdio: ['pipe', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (d: Buffer) => (output += d.toString('utf8')));
    child.stderr.on('data', (d: Buffer) => (output += d.toString('utf8')));
    child.on('error', reject);
    child.on('exit', (code) => resolvePromise({ code, output }));
    child.stdin.write(`${lines.join('\n')}\n`);
    child.stdin.end();
    setTimeout(() => {
      child.kill();
      reject(new Error(`CLI timeout\n${output}`));
    }, 45_000).unref();
  });
}

interface RunningCli {
  write(text: string): void;
  waitFor(re: RegExp, timeoutMs?: number): Promise<void>;
  waitExit(timeoutMs?: number): Promise<number | null>;
  stop(): Promise<void>;
  output(): string;
}

function startCli(ws: string): RunningCli {
  const child: ChildProcessWithoutNullStreams = spawn(
    process.execPath,
    [TSX_CLI, 'src/index.ts', `--dir=${ws}`, '--replay=g2'],
    {
      cwd: ROOT,
      env: { ...process.env, HARNESS_SI: '0' },
      stdio: ['pipe', 'pipe', 'pipe'],
    },
  );
  let out = '';
  let exited = false;
  let exitCode: number | null = null;
  const listeners = new Set<() => void>();
  child.stdout.on('data', (d: Buffer) => {
    out += d.toString('utf8');
    for (const fn of listeners) fn();
  });
  child.stderr.on('data', (d: Buffer) => {
    out += d.toString('utf8');
    for (const fn of listeners) fn();
  });
  const exitPromise = new Promise<number | null>((resolve) => {
    child.on('exit', (code) => {
      exited = true;
      exitCode = code;
      for (const fn of listeners) fn();
      resolve(code);
    });
  });

  const waitFor = (re: RegExp, timeoutMs = 20_000): Promise<void> =>
    new Promise((resolve, reject) => {
      const check = (): void => {
        if (re.test(out)) {
          cleanup();
          resolve();
          return;
        }
        if (exited) {
          cleanup();
          reject(new Error(`CLI exited (${String(exitCode)}) before ${String(re)}\n${out}`));
        }
      };
      const timer = setTimeout(() => {
        cleanup();
        reject(new Error(`CLI timeout waiting ${String(re)}\n${out}`));
      }, timeoutMs);
      const cleanup = (): void => {
        clearTimeout(timer);
        listeners.delete(check);
      };
      listeners.add(check);
      check();
    });

  return {
    write: (text) => child.stdin.write(text),
    waitFor,
    waitExit: (timeoutMs = 20_000) =>
      Promise.race([
        exitPromise,
        new Promise<never>((_, reject) =>
          setTimeout(() => reject(new Error(`CLI waitExit timeout\n${out}`)), timeoutMs),
        ),
      ]),
    stop: async () => {
      if (!exited) {
        try {
          child.stdin.write('/quit\n');
        } catch {
          /* ignore */
        }
        await Promise.race([exitPromise, new Promise((r) => setTimeout(r, 3000))]);
      }
      if (!exited) child.kill();
      await exitPromise.catch(() => undefined);
    },
    output: () => out,
  };
}

interface Turn {
  type: string;
  messages: Array<{ role: string; content: Array<{ type: string; text?: string }> }>;
}

function readTurns(ws: string): Turn[] {
  const dir = join(ws, '.harness', 'sessions');
  if (!existsSync(dir)) return [];
  const files = readdirSync(dir).filter((f) => f.endsWith('.jsonl'));
  const file = files.sort().at(-1);
  if (file === undefined) return [];
  return readFileSync(join(dir, file), 'utf8')
    .split('\n')
    .filter((l) => l.trim() !== '')
    .map((l) => JSON.parse(l) as Turn)
    .filter((t) => t.type === 'turn');
}

function lastUserText(turn: Turn): string {
  for (let i = turn.messages.length - 1; i >= 0; i--) {
    const m = turn.messages[i]!;
    if (m.role !== 'user') continue;
    const text = m.content
      .filter((b) => b.type === 'text')
      .map((b) => b.text ?? '')
      .join('\n');
    if (text !== '') return text;
  }
  return '';
}

describe('G2 v1 · 真实 CLI 的通知注入与持久化', () => {
  it('无 pending 不注入；/run handback 后下一轮注入；确认后下一轮不重复', async () => {
    const ws = tempWorkspace();
    writeRecording(ws, ['ack-0', 'ack-1', 'ack-2']);

    const { code, output } = await runCli(ws, ['task zero', '/run echo g2-ok', 'task one', 'task two', '/quit']);
    expect(code, output).toBe(0);

    const turns = readTurns(ws);
    expect(turns.length, output).toBe(3);

    expect(lastUserText(turns[0]!)).toBe('task zero');

    const injected = lastUserText(turns[1]!);
    expect(injected).toContain('[Human Intervention]');
    expect(injected).toMatch(/terminal s_[a-z0-9_]+/);
    expect(injected).toContain('task one');

    const after = lastUserText(turns[2]!);
    expect(after).toBe('task two');
    expect(after).not.toContain('[Human Intervention]');
  }, 60_000);

  it('appendTurn 失败不消费通知；恢复后下一轮仍通知，成功后才消费', async () => {
    const ws = tempWorkspace();
    writeRecording(ws, ['ack-0', 'ack-1', 'ack-2', 'ack-3']);

    const cli = startCli(ws);
    try {
      cli.write('task zero\n');
      await cli.waitFor(/ack-0/);

      // 把 sessions 目录换成同名文件，使下一次 appendTurn 的 mkdirSync 直接抛错
      const sessions = join(ws, '.harness', 'sessions');
      const backup = `${sessions}-bak`;
      rmSync(backup, { recursive: true, force: true });
      renameSync(sessions, backup);
      writeFileSync(sessions, 'not a directory', 'utf8');

      cli.write('/run echo g2-ok\n');
      await cli.waitFor(/控制权已交还/);
      cli.write('task one\n');
      await cli.waitFor(/这一轮失败/);

      // 恢复目录；此时 pending 仍应存在
      rmSync(sessions, { force: true });
      renameSync(backup, sessions);

      cli.write('task two\n');
      cli.write('task three\n');
      cli.write('/quit\n');
      const code = await cli.waitExit(30_000);
      expect(code, cli.output()).toBe(0);

      const turns = readTurns(ws);
      // task zero + task two + task three；task one 的 append 失败，不落盘
      expect(turns.length, cli.output()).toBe(3);
      expect(lastUserText(turns[0]!)).toBe('task zero');

      const retried = lastUserText(turns[1]!);
      expect(retried).toContain('[Human Intervention]');
      expect(retried).toContain('task two');

      const after = lastUserText(turns[2]!);
      expect(after).toBe('task three');
      expect(after).not.toContain('[Human Intervention]');
    } finally {
      await cli.stop();
    }
  }, 60_000);

  it('终端 handback 后关闭：下一轮通知明确 closed，确认后不重复', async () => {
    const ws = tempWorkspace();
    writeRecordingLines(ws, [
      JSON.stringify({ __request: true }),
      JSON.stringify({
        type: 'tool_use',
        id: 't-create-a',
        name: 'terminal',
        input: { action: 'create', name: 'A' },
      }),
      JSON.stringify({ type: 'stop', reason: 'tool_use' }),
      JSON.stringify({ __request: true }),
      JSON.stringify({ type: 'text', delta: 'A created' }),
      JSON.stringify({ type: 'stop', reason: 'end_turn' }),
      JSON.stringify({ __request: true }),
      JSON.stringify({ type: 'text', delta: 'after close' }),
      JSON.stringify({ type: 'stop', reason: 'end_turn' }),
      JSON.stringify({ __request: true }),
      JSON.stringify({ type: 'text', delta: 'third' }),
      JSON.stringify({ type: 'stop', reason: 'end_turn' }),
      JSON.stringify({ __request: true }),
      JSON.stringify({ type: 'text', delta: 'fourth' }),
      JSON.stringify({ type: 'stop', reason: 'end_turn' }),
    ]);

    const cli = startCli(ws);
    try {
      cli.write('create-a\n');
      await cli.waitFor(/A created/);
      const id = cli.output().match(/id=(s_[a-z0-9_]+)/)?.[1];
      expect(id, cli.output()).toBeTruthy();

      cli.write('/term A\n');
      await cli.waitFor(/当前终端切换为/);
      cli.write('/run exit\n');
      await cli.waitFor(/控制权已交还/);
      // 等 session_closed 事件落地（PTY 退出是异步的）
      await new Promise((r) => setTimeout(r, 1000));

      cli.write('task one\n');
      await cli.waitFor(/after close/);
      cli.write('task two\n');
      await cli.waitFor(/third/);
      // 对已关闭终端执行 /run：应被拒绝，且不能再次制造 closed 通知
      cli.write('/run echo hi\n');
      await cli.waitFor(/当前终端已关闭/);
      cli.write('task three\n');
      await cli.waitFor(/fourth/);
      cli.write('/quit\n');
      const code = await cli.waitExit(30_000);
      expect(code, cli.output()).toBe(0);

      const turns = readTurns(ws);
      expect(turns.length, cli.output()).toBe(4);

      const closedNotice = lastUserText(turns[1]!);
      expect(closedNotice).toContain('[Human Intervention]');
      expect(closedNotice).toContain(`terminal ${id!}`);
      expect(closedNotice).toContain('closed since then');
      expect(closedNotice).toContain('task one');

      const after = lastUserText(turns[2]!);
      expect(after).toBe('task two');
      expect(after).not.toContain('[Human Intervention]');

      const afterDeadRun = lastUserText(turns[3]!);
      expect(afterDeadRun).toBe('task three');
      expect(afterDeadRun).not.toContain('[Human Intervention]');
    } finally {
      await cli.stop();
    }
  }, 60_000);
});
