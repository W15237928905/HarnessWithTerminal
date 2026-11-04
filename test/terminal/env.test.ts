import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  baseEnvSnapshot,
  composeEnv,
  envFingerprint,
  isSecretEnvName,
  loadEnvFile,
  mergeEnv,
  type EnvFile,
} from '../../src/terminal/env.js';
import { TerminalManager } from '../../src/terminal/manager.js';
import { findShellIntegration } from '../../src/terminal/pty.js';

const dirs: string[] = [];
const managers: TerminalManager[] = [];

function mkWorkspace(): string {
  const dir = mkdtempSync(join(tmpdir(), 'env-model-'));
  dirs.push(dir);
  return dir;
}

afterEach(async () => {
  for (const m of managers.splice(0)) await m.killAll().catch(() => {});
  for (const d of dirs.splice(0)) {
    rmSync(d, { recursive: true, force: true, maxRetries: 8, retryDelay: 100 });
  }
});

// ───────────────────────── 纯逻辑 ─────────────────────────

describe('isSecretEnvName（默认不继承的变量）', () => {
  it('名字含 TOKEN/KEY/SECRET/PASSWORD 的一律视为密钥', () => {
    expect(isSecretEnvName('ANTHROPIC_AUTH_TOKEN')).toBe(true);
    expect(isSecretEnvName('HARNESS_API_KEY')).toBe(true);
    expect(isSecretEnvName('DB_PASSWORD')).toBe(true);
    expect(isSecretEnvName('MY_SECRET')).toBe(true);
  });

  it('云厂商 / CI 前缀也算', () => {
    expect(isSecretEnvName('AWS_ACCESS_KEY_ID')).toBe(true);
    expect(isSecretEnvName('GITHUB_TOKEN')).toBe(true);
  });

  it('普通变量不受影响', () => {
    expect(isSecretEnvName('PATH')).toBe(false);
    expect(isSecretEnvName('VIRTUAL_ENV')).toBe(false);
    expect(isSecretEnvName('NODE_OPTIONS')).toBe(false);
  });
});

describe('baseEnvSnapshot（L0 快照）', () => {
  it('剔除密钥类变量，保留普通变量', () => {
    const snap = baseEnvSnapshot(
      { PATH: '/usr/bin', ANTHROPIC_AUTH_TOKEN: 'sk-x', VIRTUAL_ENV: '/v', NUM: undefined } as NodeJS.ProcessEnv,
    );
    expect(snap['PATH']).toBe('/usr/bin');
    expect(snap['VIRTUAL_ENV']).toBe('/v');
    expect(JSON.stringify(snap)).not.toContain('sk-x');
    expect(Object.keys(snap)).not.toContain('NUM');
  });

  it('allowSecret 时才继承密钥', () => {
    const snap = baseEnvSnapshot({ API_KEY: 'k' } as NodeJS.ProcessEnv, { allowSecret: true });
    expect(snap['API_KEY']).toBe('k');
  });
});

describe('mergeEnv（L0 ← L1 ← L2）', () => {
  it('后者覆盖前者', () => {
    const env = mergeEnv({ A: '1', B: '1' }, { B: '2' }, { C: '3' });
    expect(env).toEqual({ A: '1', B: '2', C: '3' });
  });

  it('Windows 上大小写归一（Path 与 PATH 是同一个）', () => {
    const env = mergeEnv({ PATH: 'a' }, { Path: 'b' });
    const pathEntries = Object.entries(env).filter(([k]) => k.toLowerCase() === 'path');
    expect(pathEntries).toHaveLength(1);
    if (process.platform === 'win32') expect(pathEntries[0]?.[1]).toBe('b');
  });
});

describe('envFingerprint', () => {
  it('稳定且只输出 8 位十六进制', () => {
    const a = envFingerprint({ PATH: '/bin' });
    expect(a).toBe(envFingerprint({ PATH: '/bin' }));
    expect(a).toMatch(/^[0-9a-f]{8}$/);
  });

  it('PATH 不同则指纹不同；无关变量变了不影响（只看关键项）', () => {
    expect(envFingerprint({ PATH: '/a' })).not.toBe(envFingerprint({ PATH: '/b' }));
    expect(envFingerprint({ PATH: '/a', RANDOM: 'x' })).toBe(envFingerprint({ PATH: '/a' }));
  });

  it('关键变量的存在性会改变指纹', () => {
    expect(envFingerprint({ PATH: '/a' })).not.toBe(
      envFingerprint({ PATH: '/a', VIRTUAL_ENV: '/venv' }),
    );
  });
});

describe('loadEnvFile（.harness/env.json）', () => {
  it('文件不存在 → 空配置，不报错', () => {
    const r = loadEnvFile(mkWorkspace());
    expect(r.data).toEqual({ profiles: {}, defaultEnv: {} });
    expect(r.warnings).toEqual([]);
  });

  it('读 profile 的 env 与 setup', () => {
    const ws = mkWorkspace();
    mkdirSync(join(ws, '.harness'), { recursive: true });
    writeFileSync(
      join(ws, '.harness', 'env.json'),
      JSON.stringify({
        defaultEnv: { SHARED: '1' },
        profiles: { py: { env: { VIRTUAL_ENV: '.venv' }, setup: 'source .venv/bin/activate' } },
      }),
      'utf8',
    );
    const r = loadEnvFile(ws);
    expect(r.warnings).toEqual([]);
    expect(r.data.defaultEnv['SHARED']).toBe('1');
    expect(r.data.profiles['py']?.env?.['VIRTUAL_ENV']).toBe('.venv');
    expect(r.data.profiles['py']?.setup).toBe('source .venv/bin/activate');
  });

  it('坏 JSON 只给 warning，不抛错', () => {
    const ws = mkWorkspace();
    mkdirSync(join(ws, '.harness'), { recursive: true });
    writeFileSync(join(ws, '.harness', 'env.json'), '{ nope', 'utf8');
    const r = loadEnvFile(ws);
    expect(r.data.profiles).toEqual({});
    expect(r.warnings.join('\n')).toContain('不是合法 JSON');
  });
});

describe('composeEnv（合并 + 指纹 + setup）', () => {
  const file: EnvFile = {
    defaultEnv: { SHARED: 'base' },
    profiles: { py: { env: { VIRTUAL_ENV: '.venv', PATH: '/py/bin' }, setup: 'activate' } },
  };

  it('优先级 L0 ← defaultEnv ← profile ← L2', () => {
    const r = composeEnv({
      base: { PATH: '/bin', SHARED: 'l0', KEEP: 'l0' },
      file,
      profile: 'py',
      overrides: { SHARED: 'l2', EXTRA: 'x' },
    });
    expect(r.env['PATH']).toBe('/py/bin');
    expect(r.env['SHARED']).toBe('l2');
    expect(r.env['KEEP']).toBe('l0');
    expect(r.env['EXTRA']).toBe('x');
    expect(r.setup).toBe('activate');
    expect(r.fingerprint).toMatch(/^[0-9a-f]{8}$/);
  });

  it('profile 不存在 → 给 warning，但照常返回环境', () => {
    const r = composeEnv({ base: { PATH: '/bin' }, file, profile: 'nope' });
    expect(r.warnings.join('\n')).toContain('找不到 profile');
    expect(r.env['PATH']).toBe('/bin');
    expect(r.setup).toBeUndefined();
  });

  it('L2 不会带来 setup（避免隐式继承又回来）', () => {
    const r = composeEnv({ base: {}, file, overrides: { setup: 'rm -rf /' } });
    expect(r.setup).toBeUndefined();
  });
});

// ───────────────────────── 集成（真 PTY） ─────────────────────────

const isWin = process.platform === 'win32';
const echoEnv = (name: string): string => (isWin ? `echo $env:${name}` : `echo $${name}`);
const setEnvCmd = (name: string, value: string): string =>
  isWin ? `$env:${name}="${value}"` : `export ${name}=${value}`;
const cwdCmd = (): string => (isWin ? 'Get-Location' : 'pwd');

function mkManager(workspace: string): TerminalManager {
  const m = new TerminalManager({ cols: 100, rows: 24, cwd: workspace, shellIntegration: false });
  managers.push(m);
  return m;
}

describe('TerminalManager（env 模型落地）', () => {
  it('L2 的 env 真的进了子进程', async () => {
    const ws = mkWorkspace();
    const m = mkManager(ws);
    const s = await m.create({ env: { HARNESS_TEST_FLAG: 'from-l2' } });
    const res = await s.submitAndRead('human', echoEnv('HARNESS_TEST_FLAG'), { maxWaitMs: 20_000 });
    expect(res.snapshot.text).toContain('from-l2');
  }, 30_000);

  it('profile 的 env 进子进程，setup 被重放一次', async () => {
    const ws = mkWorkspace();
    mkdirSync(join(ws, '.harness'), { recursive: true });
    writeFileSync(
      join(ws, '.harness', 'env.json'),
      JSON.stringify({
        profiles: {
          test: { env: { PROFILE_FLAG: 'from-profile' }, setup: setEnvCmd('SETUP_FLAG', 'after-setup') },
        },
      }),
      'utf8',
    );
    const m = mkManager(ws);
    const s = await m.create({ profile: 'test' });
    // setup 重放的结果（同一条 shell 里的变量）——证明它确实执行过
    const res = await s.submitAndRead('human', echoEnv('SETUP_FLAG'), { maxWaitMs: 20_000 });
    expect(res.snapshot.text).toContain('after-setup');
  }, 40_000);

  it('显式 setup 参数也会被重放（不只 profile 里的）', async () => {
    const ws = mkWorkspace();
    const m = mkManager(ws);
    const s = await m.create({ setup: setEnvCmd('EXPLICIT_SETUP_FLAG', 'explicit-done') });
    const res = await s.submitAndRead('human', echoEnv('EXPLICIT_SETUP_FLAG'), { maxWaitMs: 20_000 });
    expect(res.snapshot.text).toContain('explicit-done');
  }, 40_000);

  it('PATH 不同 → 指纹不同；相同 → 指纹相同', async () => {
    const ws = mkWorkspace();
    const m = mkManager(ws);
    // 指纹 = PATH 的哈希 + 关键变量存在性（docs/11 §3）。这里只改 PATH，不跑命令。
    const sep = isWin ? ';' : ':';
    const basePath = process.env['PATH'] ?? process.env['Path'] ?? '';
    await m.create({ env: { PATH: `${basePath}${sep}fake-a` } });
    await m.create({ env: { PATH: `${basePath}${sep}fake-b` } });
    await m.create({ env: { PATH: `${basePath}${sep}fake-a` } });
    const fps = m.list().map((t) => t.envFingerprint);
    expect(fps.every((f) => typeof f === 'string' && /^[0-9a-f]{8}$/.test(f))).toBe(true);
    expect(fps[0]).not.toBe(fps[1]);
    expect(fps[0]).toBe(fps[2]);
  }, 40_000);

  it('创建后立刻 list 就有 cwd（OSC 还没上报时回退到创建时实际用的目录）', async () => {
    const ws = mkWorkspace();
    const m = mkManager(ws);
    const s = await m.create();
    const info = m.list().find((t) => t.id === s.id);
    // 关键：不能因为 OSC 633;P 异步上报而时有时无（M2 手工测试 D1/D3 复现过）
    expect(info?.cwd?.toLowerCase()).toBe(ws.toLowerCase());
  }, 30_000);

  const siReady = findShellIntegration('pwsh') !== null;
  it.skipIf(!siReady)('cwd 默认继承默认终端当前目录（需要 shell integration 才拿得到 cwd）', async () => {
    const ws = mkWorkspace();
    mkdirSync(join(ws, 'app'), { recursive: true });
    const m = new TerminalManager({ cols: 100, rows: 24, cwd: ws, shellIntegration: true });
    managers.push(m);
    const first = await m.default();
    await first.submitAndRead('agent', isWin ? 'cd app' : 'cd ./app', { maxWaitMs: 20_000 });
    const second = await m.create({ name: 'child' });
    const res = await second.submitAndRead('human', cwdCmd(), { maxWaitMs: 20_000 });
    expect(res.snapshot.text.toLowerCase()).toContain('app');
  }, 60_000);
});
