/**
 * 安全回归测试：确保密钥永远不会被提交。
 *
 * 这类测试的价值在于「以后」——某天有人手滑把 .env 加进 git，这里会先红。
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';

import { describe, expect, it } from 'vitest';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

function git(args: string[]): { status: number; stdout: string } {
  const r = spawnSync('git', args, { cwd: repoRoot, encoding: 'utf8' });
  return { status: r.status ?? 1, stdout: r.stdout ?? '' };
}

describe('密钥安全', () => {
  it('.env 必须被 .gitignore 排除', () => {
    const r = git(['check-ignore', '-q', '.env']);
    expect(r.status, '.env 没有被忽略！立刻检查 .gitignore').toBe(0);
  });

  it('.env 不能被 git 跟踪', () => {
    const r = git(['ls-files', '--error-unmatch', '.env']);
    expect(r.status, '.env 已被 git 跟踪！执行：git rm --cached .env').not.toBe(0);
  });

  it('已跟踪的文件里不能出现 API key 形态的字符串', () => {
    const r = git(['grep', '-I', '-E', 'sk-[0-9a-f]{24,}']);
    // git grep 无匹配时返回 1
    expect(r.status, `发现疑似密钥：\n${r.stdout}`).toBe(1);
  });

  it('.env.example 存在且只有占位符', () => {
    const p = resolve(repoRoot, '.env.example');
    expect(existsSync(p), '.env.example 缺失').toBe(true);
    const text = readFileSync(p, 'utf8');
    expect(text).toContain('sk-your-key-here');
    expect(text).not.toMatch(/sk-[0-9a-f]{24,}/);
  });
});
