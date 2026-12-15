import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';

/** 每个用例只清理自己创建的目录。等 afterEach 关闭子进程后再删除，兼容 Windows 句柄延迟释放。 */
export function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'hwt-test-'));
  onTestFinished(() => rmSync(dir, { recursive: true, force: true, maxRetries: 12, retryDelay: 200 }));
  return dir;
}
