/**
 * 一键检查（M4 / T18）：typecheck → 单测 → 终端演示 → 演示路径自检。
 *
 * 用途：答辩前 / 每次改完代码后的「仪式」。任一步失败即停，并打印是哪一步。
 *   npm run check
 *
 * 直接调用本地 node 入口，不经 `npx` / `cmd.exe`：
 * 这台 Windows 上 shell 包装会偶发挂起（子进程已结束但父进程不返回），
 * 直连 `process.execPath` 可以绕开该问题，也不改变任何测试语义。
 */

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';

interface Step {
  name: string;
  script: string;
  args: string[];
}

const node = process.execPath;
const steps: Step[] = [
  {
    name: 'typecheck',
    script: join('node_modules', 'typescript', 'bin', 'tsc'),
    args: ['-p', 'tsconfig.json', '--noEmit'],
  },
  { name: 'unit tests', script: join('node_modules', 'vitest', 'vitest.mjs'), args: ['run'] },
  { name: 'terminal demo（无模型）', script: join('node_modules', 'tsx', 'dist', 'cli.mjs'), args: ['scripts/term-demo.ts'] },
  {
    name: 'demo path check（无模型）',
    script: join('node_modules', 'tsx', 'dist', 'cli.mjs'),
    args: ['scripts/demo-check.ts'],
  },
];

let failed = 0;
for (const step of steps) {
  console.log('');
  console.log(`▶ ${step.name}`);
  console.log(`  $ node ${step.script} ${step.args.join(' ')}`);
  const r = spawnSync(node, [step.script, ...step.args], {
    stdio: 'inherit',
    cwd: process.cwd(),
    windowsHide: true,
  });
  if (r.status !== 0) {
    console.log(`✗ 失败：${step.name}（exit=${String(r.status)}）`);
    failed += 1;
    break; // 先修这一步，后面的结果没有意义
  }
  console.log(`✓ ${step.name}`);
}

console.log('');
if (failed === 0) {
  console.log('✓ ALL CHECKS PASSED');
  process.exitCode = 0;
} else {
  console.log('✗ CHECK FAILED');
  process.exitCode = 1;
}
