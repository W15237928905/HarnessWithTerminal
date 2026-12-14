import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseCommand, proposalLine } from '../../src/cli/commands.js';
import { isHarnessRepo, resolveWorkspace } from '../../src/cli/workspace.js';

describe('提案与手工命令', () => {
  it('跨终端提案显式绑定目标，同终端保留原来的预填格式', () => {
    const command = 'echo "a   b"';
    expect(proposalLine('s1', 's1', command)).toBe('/run ' + command);
    const line = proposalLine('s2', 's1', command);
    expect(parseCommand(line)).toEqual({ cmd: '/run', arg: command, terminalId: 's2' });
  });

  it('保留命令、输入中的空白，管理命令正常 trim', () => {
    expect(parseCommand(' /run echo "a   b"').arg).toBe('echo "a   b"');
    expect(parseCommand('/send  A\tB  ').arg).toBe(' A\tB  ');
    expect(parseCommand('/mode  observe ').arg).toBe('observe');
  });

  it('根目录自动创建 sandbox，显式工作区和其它目录维持原义', () => {
    const dir = mkdtempSync(join(tmpdir(), 'hwt-workspace-'));
    try {
      expect(resolveWorkspace(undefined, dir)).toBe(dir);
      writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'harness-with-terminal' }));
      expect(isHarnessRepo(dir)).toBe(true);
      expect(resolveWorkspace('.', dir)).toBe(dir);
      expect(resolveWorkspace(undefined, dir)).toBe(join(dir, 'sandbox'));
      expect(existsSync(join(dir, 'sandbox'))).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
