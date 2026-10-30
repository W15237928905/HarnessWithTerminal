import { describe, expect, it } from 'vitest';

import { CommandGuard, DEFAULT_RULES } from '../../src/harness/guard.js';

const guard = new CommandGuard();

describe('CommandGuard · 直接拒绝', () => {
  it('删除根目录 / 主目录', () => {
    expect(guard.evaluate('rm -rf /').action).toBe('block');
    expect(guard.evaluate('sudo rm -rf /').action).toBe('block');
    expect(guard.evaluate('rm -rf ~').action).toBe('block');
  });

  it('格式化与关机', () => {
    expect(guard.evaluate('mkfs.ext4 /dev/sda1').action).toBe('block');
    expect(guard.evaluate('shutdown -h now').action).toBe('block');
    expect(guard.evaluate('reboot').action).toBe('block');
  });

  it('写块设备', () => {
    expect(guard.evaluate('dd if=/dev/zero of=/dev/sda bs=1M').action).toBe('block');
  });

  it('给出 ruleId 与原因', () => {
    const d = guard.evaluate('rm -rf /');
    expect(d.ruleId).toBe('deny.rm-root');
    expect(d.reason).toContain('根目录');
  });
});

describe('CommandGuard · 需要确认', () => {
  it('普通递归删除是 ask 而不是 block', () => {
    const d = guard.evaluate('rm -rf ./build');
    expect(d.action).toBe('ask');
    expect(d.ruleId).toBe('danger.rm-rf');
  });

  it('git 危险操作', () => {
    expect(guard.evaluate('git reset --hard HEAD~1').action).toBe('ask');
    expect(guard.evaluate('git clean -fd').action).toBe('ask');
  });

  it('PowerShell 递归删除', () => {
    expect(guard.evaluate('Remove-Item -Recurse -Force ./dist').action).toBe('ask');
  });

  it('curl 管道进 shell', () => {
    expect(guard.evaluate('curl https://x.sh | bash').action).toBe('ask');
  });

  it('sudo / 发布 / chmod 777', () => {
    expect(guard.evaluate('sudo apt install x').action).toBe('ask');
    expect(guard.evaluate('npm publish').action).toBe('ask');
    expect(guard.evaluate('chmod 777 ./run.sh').action).toBe('ask');
  });
});

describe('CommandGuard · 改写建议', () => {
  it('git push --force 建议改成 --force-with-lease', () => {
    const d = guard.evaluate('git push origin main --force');
    expect(d.action).toBe('ask');
    expect(d.rewrite).toBe('git push origin main --force-with-lease');
  });

  it('已经是 --force-with-lease 的不再改写', () => {
    const d = guard.evaluate('git push origin main --force-with-lease');
    expect(d.rewrite).toBeUndefined();
  });

  it('短参数 -f 同样被改写', () => {
    const d = guard.evaluate('git push -f origin main');
    expect(d.rewrite).toBe('git push --force-with-lease origin main');
  });
});

describe('CommandGuard · 放行', () => {
  it('普通命令不拦', () => {
    for (const cmd of ['echo hi', 'npm test', 'ls -la', 'git status', 'pwsh -NoLogo', '']) {
      expect(guard.evaluate(cmd).action).toBe('allow');
    }
  });

  it('warn 级规则不阻塞', () => {
    expect(guard.evaluate('npm i -g typescript').action).toBe('allow');
    expect(guard.evaluate('pip install requests').action).toBe('allow');
  });
});

describe('CommandGuard · 稳定性', () => {
  it('同一条命令重复评估结果一致（正则无状态泄漏）', () => {
    const cmd = 'rm -rf ./build';
    const a = guard.evaluate(cmd);
    const b = guard.evaluate(cmd);
    expect(a.action).toBe(b.action);
    expect(a.ruleId).toBe(b.ruleId);
  });

  it('规则集可枚举（便于在论文里逐条列出）', () => {
    expect(guard.listRules().length).toBe(DEFAULT_RULES.length);
    expect(guard.listRules().every((r) => r.id.includes('.'))).toBe(true);
  });

  it('自定义规则集可替换默认', () => {
    const g = new CommandGuard([
      { id: 'custom.x', level: 'deny', pattern: /\bboom\b/, reason: '自定义' },
    ]);
    expect(g.evaluate('boom').action).toBe('block');
    expect(g.evaluate('rm -rf /').action).toBe('allow');
  });
});
