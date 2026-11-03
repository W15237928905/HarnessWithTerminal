/**
 * 一键检查（M4 / T18）：typecheck → 单测 → 终端演示 → 演示路径自检。
 *
 * 用途：答辩前 / 每次改完代码后的「仪式」。任一步失败即停，并打印是哪一步。
 *   npm run check
 */

import { spawnSync } from 'node:child_process';

interface Step {
  name: string;
  cmd: string;
}

const steps: Step[] = [
  { name: 'typecheck', cmd: 'npx tsc -p tsconfig.json --noEmit' },
  { name: 'unit tests（256）', cmd: 'npx vitest run' },
  { name: 'terminal demo（无模型）', cmd: 'npx tsx scripts/term-demo.ts' },
  { name: 'demo path check（无模型）', cmd: 'npx tsx scripts/demo-check.ts' },
];

let failed = 0;
for (const step of steps) {
  console.log('');
  console.log(`▶ ${step.name}`);
  console.log(`  $ ${step.cmd}`);
  const r = spawnSync(step.cmd, { stdio: 'inherit', shell: true, cwd: process.cwd() });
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
