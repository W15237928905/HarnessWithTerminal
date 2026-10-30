/**
 * 配置加载：读 .env（若存在）+ 叠加 process.env。
 *
 * 刻意不引 dotenv：30 行就够，而且「哪些变量从哪来」在调试时看得见。
 *
 * 安全约定：
 *  - 本模块导出的 `redact()` 是唯一允许把 key 打到日志里的方式（只露后 4 位）。
 *  - 任何 `console.log(config)` 都要先过 `describeConfig()`。
 */

import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ConfigError';
  }
}

/** 解析 .env 文本。支持注释、空行、单双引号、值里含 `=`。 */
export function parseDotEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (line === '' || line.startsWith('#')) continue;
    // 允许 `export KEY=...` 写法
    const body = line.startsWith('export ') ? line.slice(7).trim() : line;
    const eq = body.indexOf('=');
    if (eq <= 0) continue;
    const key = body.slice(0, eq).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    let value = body.slice(eq + 1).trim();
    if (
      (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
      (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
    ) {
      value = value.slice(1, -1);
    }
    out[key] = value;
  }
  return out;
}

export function loadDotEnvFile(file = resolve(process.cwd(), '.env')): Record<string, string> {
  if (!existsSync(file)) return {};
  return parseDotEnv(readFileSync(file, 'utf8'));
}

export interface AnthropicConfig {
  /** 例如 https://api.deepseek.com/anthropic（不含 /v1） */
  baseUrl: string;
  /** 完整端点：{baseUrl}/v1/messages */
  endpoint: string;
  apiKey: string;
  model: string;
  maxTokens: number;
  temperature: number;
}

export interface LoadOptions {
  /** 显式覆盖（优先级最高） */
  env?: Record<string, string | undefined>;
  /** 是否读取 .env，默认 true */
  readDotEnv?: boolean;
  cwd?: string;
}

/** 去掉末尾斜杠，拼出完整 messages 端点。 */
export function buildEndpoint(baseUrl: string): string {
  const base = baseUrl.replace(/\/+$/, '');
  return `${base}/v1/messages`;
}

export function loadConfig(opts: LoadOptions = {}): AnthropicConfig {
  const cwd = opts.cwd ?? process.cwd();
  const fromFile = opts.readDotEnv === false ? {} : loadDotEnvFile(resolve(cwd, '.env'));
  const pick = (key: string): string | undefined =>
    opts.env?.[key] ?? process.env[key] ?? fromFile[key];

  const baseUrl = pick('HARNESS_BASE_URL') ?? pick('ANTHROPIC_BASE_URL');
  const apiKey = pick('HARNESS_API_KEY') ?? pick('ANTHROPIC_AUTH_TOKEN') ?? pick('ANTHROPIC_API_KEY');
  const model = pick('HARNESS_MODEL') ?? pick('ANTHROPIC_MODEL');

  const missing: string[] = [];
  if (!baseUrl) missing.push('ANTHROPIC_BASE_URL');
  if (!apiKey) missing.push('ANTHROPIC_AUTH_TOKEN（或 ANTHROPIC_API_KEY）');
  if (!model) missing.push('ANTHROPIC_MODEL');
  if (missing.length > 0) {
    throw new ConfigError(
      `缺少配置：${missing.join('、')}。请把 .env.example 复制为 .env 并填入（.env 已被 .gitignore 排除）。`,
    );
  }

  return {
    baseUrl: baseUrl!.replace(/\/+$/, ''),
    endpoint: buildEndpoint(baseUrl!),
    apiKey: apiKey!,
    model: model!,
    maxTokens: Number(pick('HARNESS_MAX_TOKENS') ?? 8192),
    temperature: Number(pick('HARNESS_TEMPERATURE') ?? 0.3),
  };
}

/** 只露后 4 位的脱敏。 */
export function redact(secret: string): string {
  if (!secret) return '(empty)';
  if (secret.length <= 8) return '****';
  return `****${secret.slice(-4)}`;
}

/** 可以安全打印的配置摘要。 */
export function describeConfig(cfg: AnthropicConfig): string {
  return [
    `endpoint=${cfg.endpoint}`,
    `model=${cfg.model}`,
    `key=${redact(cfg.apiKey)}`,
    `maxTokens=${cfg.maxTokens}`,
    `temperature=${cfg.temperature}`,
  ].join('  ');
}
