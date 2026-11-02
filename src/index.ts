#!/usr/bin/env node
/**
 * 入口：
 *   npm run dev -- [--mode=share|delegate|propose|observe] [--workspace=<dir>] [--events]
 *
 * 安全默认：在项目根目录直接跑时，工作区自动落到 ./sandbox，避免 agent 改到自己的源码。
 */

import { startRepl } from './cli/repl.js';
import type { Mode } from './harness/policy.js';

const argv = process.argv.slice(2);

function argValue(name: string): string | undefined {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3);
  const i = argv.indexOf(`--${name}`);
  if (i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--')) return argv[i + 1];
  return undefined;
}

const modeArg = argValue('mode');
const workspace = argValue('workspace');
const events = argv.includes('--events');

startRepl({
  ...(modeArg ? { mode: modeArg as Mode } : {}),
  ...(workspace ? { workspace } : {}),
  ...(events ? { events } : {}),
})
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    console.error('启动失败：', e instanceof Error ? e.message : e);
    process.exit(1);
  });
