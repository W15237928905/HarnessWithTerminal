import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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

afterEach(() => {
  for (const ws of WS.splice(0)) rmSync(ws, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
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
});
