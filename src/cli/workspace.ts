import { mkdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

export function isHarnessRepo(dir: string): boolean {
  try {
    const pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) as { name?: string };
    return pkg.name === 'harness-with-terminal';
  } catch {
    return false;
  }
}

/** 两个入口共用同一默认工作区，缺少 sandbox 时也不会退回源码目录。 */
export function resolveWorkspace(explicit?: string, cwd = process.cwd()): string {
  if (explicit) return resolve(cwd, explicit);
  if (!isHarnessRepo(cwd)) return cwd;
  const sandbox = join(cwd, 'sandbox');
  mkdirSync(sandbox, { recursive: true });
  return sandbox;
}
