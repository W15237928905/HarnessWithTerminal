import { describe, expect, it } from 'vitest';

import {
  ConfigError,
  buildEndpoint,
  describeConfig,
  loadConfig,
  parseDotEnv,
  redact,
} from '../src/config.js';

describe('parseDotEnv', () => {
  it('解析基本键值、引号、注释与空行', () => {
    const env = parseDotEnv(`
# 这是注释
ANTHROPIC_BASE_URL="https://api.deepseek.com/anthropic"
ANTHROPIC_MODEL='deepseek-flash[1m]'

HARNESS_MAX_TOKENS=4096
`);
    expect(env['ANTHROPIC_BASE_URL']).toBe('https://api.deepseek.com/anthropic');
    expect(env['ANTHROPIC_MODEL']).toBe('deepseek-flash[1m]');
    expect(env['HARNESS_MAX_TOKENS']).toBe('4096');
    expect(Object.keys(env)).toHaveLength(3);
  });

  it('支持 export 前缀与值里含 =', () => {
    const env = parseDotEnv('export A=1\nB=x=y=z\n');
    expect(env['A']).toBe('1');
    expect(env['B']).toBe('x=y=z');
  });

  it('忽略非法行', () => {
    const env = parseDotEnv('不是键值\n=oops\nC=3\n');
    expect(env).toEqual({ C: '3' });
  });
});

describe('buildEndpoint', () => {
  it('拼接 messages 端点并去掉尾部斜杠', () => {
    expect(buildEndpoint('https://api.deepseek.com/anthropic')).toBe(
      'https://api.deepseek.com/anthropic/v1/messages',
    );
    expect(buildEndpoint('https://x.test/anthropic///')).toBe('https://x.test/anthropic/v1/messages');
  });
});

describe('loadConfig', () => {
  const base = {
    ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic',
    ANTHROPIC_AUTH_TOKEN: 'sk-test-000000000000',
    ANTHROPIC_MODEL: 'deepseek-flash[1m]',
  };

  it('从 env 读取并给出完整端点', () => {
    const cfg = loadConfig({ env: base, readDotEnv: false });
    expect(cfg.endpoint).toBe('https://api.deepseek.com/anthropic/v1/messages');
    expect(cfg.model).toBe('deepseek-flash[1m]');
    expect(cfg.maxTokens).toBe(8192);
    expect(cfg.temperature).toBe(0.3);
  });

  it('HARNESS_* 优先于 ANTHROPIC_*', () => {
    const cfg = loadConfig({
      env: { ...base, HARNESS_MODEL: 'other-model', HARNESS_BASE_URL: 'https://y.test/anthropic' },
      readDotEnv: false,
    });
    expect(cfg.model).toBe('other-model');
    expect(cfg.endpoint).toBe('https://y.test/anthropic/v1/messages');
  });

  it('ANTHROPIC_API_KEY 可作为 AUTH_TOKEN 的兜底', () => {
    const cfg = loadConfig({
      env: {
        ANTHROPIC_BASE_URL: base.ANTHROPIC_BASE_URL,
        ANTHROPIC_API_KEY: 'sk-fallback',
        ANTHROPIC_MODEL: base.ANTHROPIC_MODEL,
      },
      readDotEnv: false,
    });
    expect(cfg.apiKey).toBe('sk-fallback');
  });

  it('缺配置时抛出可读错误', () => {
    expect(() => loadConfig({ env: {}, readDotEnv: false })).toThrow(ConfigError);
  });
});

describe('脱敏', () => {
  it('redact 只露后 4 位', () => {
    expect(redact('sk-1234567890abcdef')).toBe('****cdef');
    expect(redact('short')).toBe('****');
    expect(redact('')).toBe('(empty)');
  });

  it('describeConfig 不含完整密钥', () => {
    const cfg = loadConfig({
      env: {
        ANTHROPIC_BASE_URL: 'https://api.deepseek.com/anthropic',
        ANTHROPIC_AUTH_TOKEN: 'sk-super-secret-value-123456',
        ANTHROPIC_MODEL: 'm',
      },
      readDotEnv: false,
    });
    const d = describeConfig(cfg);
    expect(d).not.toContain('sk-super-secret-value-123456');
    expect(d).toContain('****3456');
  });
});
