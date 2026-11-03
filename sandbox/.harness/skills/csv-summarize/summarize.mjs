#!/usr/bin/env node
/**
 * CSV 摘要：行数 + 指定数值列的 总和/平均/最大/最小。
 *
 * 用法：node .harness/skills/csv-summarize/summarize.mjs <csv 路径> [列名=amount]
 *
 * 刻意零依赖、只支持逗号分隔且不含引号转义——这是个**演示技能**，
 * 目的是示范「skill 目录里的代码怎么被模型用 bash 调用」，不是通用 CSV 工具。
 */

import { readFileSync } from 'node:fs';

const [, , file, column = 'amount'] = process.argv;

if (!file) {
  console.error('用法：node summarize.mjs <csv 路径> [列名，默认 amount]');
  process.exit(2);
}

let text;
try {
  text = readFileSync(file, 'utf8');
} catch (e) {
  console.error(`读不了文件 ${file}：${e instanceof Error ? e.message : String(e)}`);
  process.exit(2);
}

const lines = text.trim().split(/\r?\n/);
if (lines.length < 2) {
  console.error('CSV 至少要有「表头 + 一行数据」');
  process.exit(2);
}

const header = lines[0].split(',').map((s) => s.trim());
const idx = header.indexOf(column);
if (idx === -1) {
  console.error(`找不到列 "${column}"；现有列：${header.join(', ')}`);
  process.exit(2);
}

const values = [];
for (const line of lines.slice(1)) {
  const n = Number(line.split(',')[idx]);
  if (Number.isFinite(n)) values.push(n);
}
if (values.length === 0) {
  console.error(`列 "${column}" 里没有可解析的数字`);
  process.exit(1);
}

const sum = values.reduce((a, b) => a + b, 0);
const out = [
  `文件      ${file}`,
  `数据行    ${lines.length - 1}（其中数字 ${values.length}）`,
  `列        ${column}`,
  `总和      ${sum.toFixed(2)}`,
  `平均      ${(sum / values.length).toFixed(2)}`,
  `最大/最小 ${Math.max(...values)} / ${Math.min(...values)}`,
];
console.log(out.join('\n'));
