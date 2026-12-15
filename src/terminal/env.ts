/**
 * 环境变量模型（T13 / docs/architecture/environment.md）。
 *
 * 结论先写在这里，代码只是它的实现：
 *   **env 是「启动参数」，不是「运行状态」。**
 *   - 继承的是 `cwd`（有可靠数据）；
 *   - 重建的是 `env`（L0 ← L1 ← L2 声明式合并）；
 *   - L3（会话里 `export` / `activate` 出来的东西）**永不回写**，如实写进论文「局限」。
 *
 * 为什么不做「从默认终端 fork env」：Windows 没有 fork；读 env 也读不到 alias / 当前解释器语义；
 * 而且在共享 PTY 里跑 `env` 要么刷屏、要么把密钥喂给模型。详见 docs/architecture/environment.md。
 *
 * 本文件**不依赖 LLM**，也不 import harness。
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export interface EnvProfile {
  /** L1：这个 profile 声明的一组变量 */
  env?: Record<string, string>;
  /** 创建后重放一次的命令（`source .venv/bin/activate` / `nvm use 20`） */
  setup?: string;
}

export interface EnvFile {
  profiles: Record<string, EnvProfile>;
  /** 所有 profile 都适用的基础变量（可选） */
  defaultEnv: Record<string, string>;
}

const EMPTY_FILE: EnvFile = { profiles: {}, defaultEnv: {} };

/** 名字像密钥的变量默认不继承（docs/architecture/environment.md）。 */
const SECRET_NAME = /(TOKEN|KEY|SECRET|PASSWORD|PASSWD|CREDENTIAL)/i;
/** 云厂商 / CI 的密钥前缀 */
const SECRET_PREFIX = /^(AWS|GITHUB|GH|OPENAI|ANTHROPIC|DEEPSEEK|AZURE|GOOGLE|GITLAB)_/i;

export function isSecretEnvName(name: string): boolean {
  return SECRET_NAME.test(name) || SECRET_PREFIX.test(name);
}

/**
 * L0：进程 env 的**快照**（在 Manager 构造时取一次，之后不受我们自己的 `process.env` 变化影响）。
 * 默认剔除密钥类变量——**它们不该被复制进每一个新终端**。
 */
export function baseEnvSnapshot(
  env: NodeJS.ProcessEnv = process.env,
  opts: { allowSecret?: boolean } = {},
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== 'string') continue;
    if (opts.allowSecret !== true && isSecretEnvName(k)) continue;
    out[k] = v;
  }
  return out;
}

/**
 * 按顺序合并多层 env，后者覆盖前者。
 * Windows 的变量名不区分大小写（`Path` / `PATH` 是同一个），所以归一化后再合并。
 */
export function mergeEnv(
  ...layers: Array<Record<string, string> | undefined>
): Record<string, string> {
  const caseInsensitive = process.platform === 'win32';
  const merged = new Map<string, { key: string; value: string }>();
  for (const layer of layers) {
    if (!layer) continue;
    for (const [k, v] of Object.entries(layer)) {
      if (typeof v !== 'string') continue;
      merged.set(caseInsensitive ? k.toLowerCase() : k, { key: k, value: v });
    }
  }
  const out: Record<string, string> = {};
  for (const { key, value } of merged.values()) out[key] = value;
  return out;
}

const FINGERPRINT_FLAGS = [
  'VIRTUAL_ENV',
  'CONDA_PREFIX',
  'NODE_OPTIONS',
  'PYTHONPATH',
  'JAVA_HOME',
  'GOPATH',
  'RUSTUP_HOME',
  'TERM_PROGRAM',
];

/**
 * 环境指纹：`PATH` 的哈希 + 关键变量的**存在性**。
 * 只回显 8 位十六进制，**绝不回显任何变量的值**（密钥安全）。
 * 用途：人和模型都能一眼看出「这两个终端是不是同一个环境」。
 */
export function envFingerprint(env: Record<string, string>): string {
  const keys = Object.keys(env);
  const pathKey = keys.find((k) => k.toUpperCase() === 'PATH') ?? 'PATH';
  const path = env[pathKey] ?? '';
  const flags = FINGERPRINT_FLAGS.map((name) => {
    const present = keys.some((k) => k.toUpperCase() === name.toUpperCase());
    return `${name}=${present ? 1 : 0}`;
  }).join(',');
  return createHash('sha1').update(`${path}|${flags}`).digest('hex').slice(0, 8);
}

/** 读 `<workspace>/.harness/env.json`。文件不存在 / 坏掉都不抛错（只给 warning）。 */
export function loadEnvFile(workspace: string): { data: EnvFile; warnings: string[] } {
  const warnings: string[] = [];
  const file = join(workspace, '.harness', 'env.json');
  if (!existsSync(file)) return { data: EMPTY_FILE, warnings };

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    warnings.push(`${file} 不是合法 JSON（${e instanceof Error ? e.message : String(e)}），忽略`);
    return { data: EMPTY_FILE, warnings };
  }
  if (raw === null || typeof raw !== 'object') {
    warnings.push(`${file} 顶层不是对象，忽略`);
    return { data: EMPTY_FILE, warnings };
  }

  const root = raw as Record<string, unknown>;
  const profiles: Record<string, EnvProfile> = {};
  const profilesRaw = root['profiles'];
  if (profilesRaw !== null && typeof profilesRaw === 'object') {
    for (const [name, value] of Object.entries(profilesRaw as Record<string, unknown>)) {
      if (value === null || typeof value !== 'object') {
        warnings.push(`profile "${name}" 不是对象，跳过`);
        continue;
      }
      const p = value as Record<string, unknown>;
      const env = readStringRecord(p['env']);
      const setup = typeof p['setup'] === 'string' && p['setup'].trim() !== '' ? p['setup'] : undefined;
      if (env === undefined && setup === undefined) {
        warnings.push(`profile "${name}" 既没有 env 也没有 setup，跳过`);
        continue;
      }
      profiles[name] = { ...(env !== undefined ? { env } : {}), ...(setup !== undefined ? { setup } : {}) };
    }
  }

  const defaultEnv = readStringRecord(root['defaultEnv']) ?? {};
  return { data: { profiles, defaultEnv }, warnings };
}

function readStringRecord(value: unknown): Record<string, string> | undefined {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (typeof v === 'string') out[k] = v;
    else out[k] = String(v);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export interface ComposeEnvOptions {
  /** L0：进程快照 */
  base: Record<string, string>;
  /** L1：`.harness/env.json` */
  file?: EnvFile;
  /** L1 里选中的命名 profile */
  profile?: string;
  /** L2：创建终端时显式给的那几个 */
  overrides?: Record<string, string>;
}

export interface ComposedEnv {
  env: Record<string, string>;
  fingerprint: string;
  /** 该 profile 声明的 setup（若有） */
  setup?: string;
  warnings: string[];
}

/**
 * 合并 L0 ← L1(defaultEnv) ← L1(profile) ← L2。
 * `setup` 只来自 profile，**不会**从 L2 继承（避免「隐式继承」又回来）。
 */
export function composeEnv(opts: ComposeEnvOptions): ComposedEnv {
  const warnings: string[] = [];
  const file = opts.file ?? EMPTY_FILE;
  const profile = opts.profile !== undefined ? file.profiles[opts.profile] : undefined;
  if (opts.profile !== undefined && profile === undefined) {
    warnings.push(`找不到 profile "${opts.profile}"（已声明的：${Object.keys(file.profiles).join(', ') || '无'}）`);
  }
  const env = mergeEnv(opts.base, file.defaultEnv, profile?.env, opts.overrides);
  return {
    env,
    fingerprint: envFingerprint(env),
    ...(profile?.setup !== undefined ? { setup: profile.setup } : {}),
    warnings,
  };
}
