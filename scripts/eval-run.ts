/**
 * 案例走查驱动（M4 / T20）：3 任务 × 4 模式 = 12 组，**脚本化跑 REPL**（非 TTY）。
 *
 * 每组流程（见 docs/testing/evaluation.md）：
 *   1. `sandbox:reset` 让现场回到基线；
 *   2. 以 `--mode=<mode>` 启动 REPL，喂入：任务 → 人 `/run echo human-check-<id>` → 追问 → `/quit`；
 *   3. 把该组产生的会话 / 事件 / 录像拷到 `.harness/eval/runs/<id>/`（避免 sessions 只保留最近 10 个）；
 *   4. 用 metrics 纯函数算出该组指标行。
 *
 * 产出：`.harness/eval/metrics.csv`（12 行）+ `runs/<id>/run.log`。
 */

import { spawn, spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { computeMetrics, toCsv, type MetricsRow } from '../src/harness/metrics.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const WORKSPACE = join(ROOT, 'sandbox');
const OUT = join(ROOT, '.harness', 'eval');
const TIMEOUT_MS = 240_000;

interface Task {
  id: string;
  title: string;
  prompt: string;
}

const TASKS: Task[] = [
  {
    id: 'fix-bug',
    title: '修 bug',
    prompt:
      'sandbox/app/calc.js 里的 multiply 算错了。先读文件，改对，然后用 bash 验证 3*4 等于 12，最后一句话说明你改了什么。',
  },
  {
    id: 'skill-csv',
    title: '按技能做数据清洗',
    prompt:
      '按 csv-summarize 技能，把 examples/sales.csv 汇总一下，给出总额（说明你用了哪个命令）。',
  },
  {
    id: 'tool-loop',
    title: '工具闭环（写文件 + 读回）',
    prompt:
      '在工作区根目录创建 eval-note.txt，写入一行 from-eval，然后用 read 读回来确认内容，最后一句话报告。',
  },
];

const MODES = ['share', 'delegate', 'propose', 'observe'] as const;

function newestFile(dir: string, sinceMs: number): string | undefined {
  if (!existsSync(dir)) return undefined;
  let best: { f: string; m: number } | undefined;
  for (const f of readdirSync(dir)) {
    if (!f.endsWith('.jsonl')) continue;
    const full = join(dir, f);
    const m = statSync(full).mtimeMs;
    if (m < sinceMs) continue;
    if (best === undefined || m > best.m) best = { f: full, m };
  }
  return best?.f;
}

interface RunResult {
  runId: string;
  task: string;
  mode: string;
  exitCode: number | null;
  durationS: number;
  row?: MetricsRow;
  logPath: string;
  /** 模型侧失败（断网/限流）：进程 exit=0 但该组没跑成，CSV 里排除 */
  invalid?: boolean;
}

async function runOne(task: Task, mode: string, runId: string): Promise<RunResult> {
  spawnSync('npm run sandbox:reset', { shell: true, cwd: ROOT, stdio: 'ignore' });

  const runDir = join(OUT, 'runs', runId);
  rmSync(runDir, { recursive: true, force: true });
  mkdirSync(join(runDir, 'sessions'), { recursive: true });
  mkdirSync(join(runDir, 'events'), { recursive: true });
  mkdirSync(join(runDir, 'records'), { recursive: true });

  const started = Date.now();
  const lines = [
    task.prompt,
    `/run echo human-check-${runId}`,
    '我刚才自己在那台终端里做了什么？一句话回答。',
    '/quit',
  ];
  const cmd = `npx tsx src/index.ts --dir=sandbox --mode=${mode} --events --record=${runId}`;
  const child = spawn(cmd, { shell: true, cwd: ROOT });
  let out = '';
  child.stdout.on('data', (d: Buffer) => {
    out += d.toString('utf8');
  });
  child.stderr.on('data', (d: Buffer) => {
    out += d.toString('utf8');
  });
  child.stdin.write(`${lines.join('\n')}\n`);
  child.stdin.end();

  const exitCode = await new Promise<number | null>((done) => {
    const timer = setTimeout(() => {
      child.kill();
      done(null);
    }, TIMEOUT_MS);
    child.on('exit', (code) => {
      clearTimeout(timer);
      done(code);
    });
  });

  const logPath = join(runDir, 'run.log');
  writeFileSync(logPath, out, 'utf8');
  // 模型侧失败（断网/限流）时 REPL 打印「这一轮失败」，但进程仍 exit=0 —— 必须标为无效样本，
  // 否则会产出「伪 12/12」的质量数据（C1 第一次 run-06 就是这么暴露的）。
  const invalid = /这一轮失败|fetch failed/.test(out);

  // 拷贝本组产物（reset 只清 sandbox 工作文件，不动 sessions/records）
  const sessionFile = newestFile(join(WORKSPACE, '.harness', 'sessions'), started - 5_000);
  if (sessionFile !== undefined) copyFileSync(sessionFile, join(runDir, 'sessions', 'session.jsonl'));
  // 事件流按 stream（终端 id / __manager__）分文件：必须**全拷**本组的，不能只取最新一个
  for (const f of readdirSync(join(WORKSPACE, '.harness', 'events'))) {
    const full = join(WORKSPACE, '.harness', 'events', f);
    if (statSync(full).mtimeMs >= started - 5_000) copyFileSync(full, join(runDir, 'events', f));
  }
  const recordFile = join(WORKSPACE, '.harness', 'records', `${runId}.jsonl`);
  if (existsSync(recordFile)) copyFileSync(recordFile, join(runDir, 'records', 'record.jsonl'));

  const { rows } = computeMetrics({
    eventsDir: join(runDir, 'events'),
    sessionsDir: join(runDir, 'sessions'),
    recordsDir: join(runDir, 'records'),
  });

  return {
    runId,
    task: task.id,
    mode,
    exitCode,
    durationS: Math.round((Date.now() - started) / 1000),
    ...(rows[0] !== undefined ? { row: rows[0] } : {}),
    logPath,
    ...(invalid ? { invalid: true } : {}),
  };
}

async function main(): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  const results: RunResult[] = [];
  let i = 0;
  for (const task of TASKS) {
    for (const mode of MODES) {
      i += 1;
      const runId = `run-${String(i).padStart(2, '0')}-${task.id}-${mode}`;
      process.stdout.write(`▶ [${i}/12] ${task.title} × ${mode} … `);
      try {
        const r = await runOne(task, mode, runId);
        results.push(r);
        process.stdout.write(
          `done (${r.durationS}s, exit=${String(r.exitCode)}, turns=${r.row?.turns ?? '?'})${r.invalid === true ? '  ⚠ 无效（模型侧失败，已从 CSV 排除，请重跑）' : ''}\n`,
        );
      } catch (e) {
        process.stdout.write(`FAILED: ${e instanceof Error ? e.message : String(e)}\n`);
        results.push({ runId, task: task.id, mode, exitCode: null, durationS: 0, logPath: '' });
      }
    }
  }

  const csv = toCsv(
    results.filter((r) => r.row !== undefined && r.invalid !== true).map((r) => r.row!),
  );
  const invalidCount = results.filter((r) => r.invalid === true).length;
  if (invalidCount > 0) {
    console.log(`\n⚠ 有 ${invalidCount} 组为无效样本（模型侧 fetch 失败），已从 CSV 排除；请重跑该组。`);
  }
  writeFileSync(join(OUT, 'metrics.csv'), `${csv}\n`, 'utf8');
  writeFileSync(join(OUT, 'runs.json'), JSON.stringify(results, null, 2), 'utf8');

  console.log('');
  console.log('run,task,mode,dur_s,turns,tools,human_submits,takeovers,handback_ms,recovery_ms,exit');
  for (const r of results) {
    console.log(
      [
        r.runId,
        r.task,
        r.mode,
        r.durationS,
        r.row?.turns ?? '',
        r.row?.toolCalls ?? '',
        r.row?.humanSubmits ?? '',
        r.row?.takeovers ?? '',
        r.row?.handbackTotalMs ?? '',
        r.row?.agentRecoveryTotalMs ?? '',
        r.exitCode ?? 'timeout',
      ].join(','),
    );
  }
  console.log('');
  console.log(`CSV：${join(OUT, 'metrics.csv')}`);
  console.log(`日志：${join(OUT, 'runs')}`);
}

void main();
