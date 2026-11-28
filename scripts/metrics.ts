/**
 * 指标导出 CLI（M4 / T19）：离线读取 `.harness/`，输出 CSV。
 *
 * 用法：
 *   npx tsx scripts/metrics.ts                                  # 默认 sandbox
 *   npx tsx scripts/metrics.ts --dir=.harness/eval              # 指定工作区
 *   npx tsx scripts/metrics.ts --events=… --sessions=… --records=… --out=metrics.csv
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

import { computeMetrics, toCsv } from '../src/harness/metrics.js';

const ARGV = process.argv.slice(2);
const argOf = (name: string): string | undefined => {
  const eq = ARGV.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const env = process.env[`npm_config_${name}`];
  return env !== undefined && env !== '' && env !== 'true' ? env : undefined;
};

const workspace = resolve(argOf('dir') ?? 'sandbox');
const eventsDir = argOf('events') ?? join(workspace, '.harness', 'events');
const sessionsDir = argOf('sessions') ?? join(workspace, '.harness', 'sessions');
const recordsDir = argOf('records') ?? join(workspace, '.harness', 'records');
const out = argOf('out');

const { rows, totals } = computeMetrics({
  eventsDir,
  sessionsDir,
  recordsDir,
});

console.log('指标（离线解析，不改运行时）');
console.log(`  workspace   ${workspace}`);
console.log(`  events      ${eventsDir}`);
console.log(`  sessions    ${sessionsDir}`);
console.log(`  records     ${recordsDir}`);
console.log('');
console.log(
  ['session'.padEnd(24), 'turns'.padStart(5), 'tools'.padStart(5), 'ev'.padStart(4), 'h_sub', 'take', 'block'].join(' '),
);
for (const r of rows) {
  console.log(
    [
      r.sessionId.padEnd(24),
      String(r.turns).padStart(5),
      String(r.toolCalls).padStart(5),
      String(r.events).padStart(4),
      String(r.humanSubmits).padStart(5),
      String(r.takeovers).padStart(4),
      String(r.blocked).padStart(5),
    ].join(' '),
  );
}
console.log('');
console.log(
  `totals: sessions=${totals.sessions} events=${totals.events} human_submits=${totals.humanSubmits} ` +
    `human_writes=${totals.humanWrites} human_keys=${totals.humanKeys} human_interrupts=${totals.humanInterrupts} takeovers=${totals.takeovers} ` +
    `blocked=${totals.blocked} rewrites=${totals.rewrites} tokens=${totals.tokensIn}/${totals.tokensOut}`,
);

const csv = toCsv(rows);
if (out !== undefined) {
  mkdirSync(dirname(resolve(out)), { recursive: true });
  writeFileSync(resolve(out), `${csv}\n`, 'utf8');
  console.log(`\nCSV 已写入：${resolve(out)}`);
} else {
  console.log('\n提示：加 `--out=metrics.csv` 可落盘。');
}
