#!/usr/bin/env node
/**
 * 入口：`npm run dev -- [--mode=share|delegate|propose|observe] [--events]`
 */

import { startRepl } from './cli/repl.js';
import type { Mode } from './harness/policy.js';

const argv = process.argv.slice(2);
const modeArg = argv.find((a) => a.startsWith('--mode='))?.split('=')[1];
const events = argv.includes('--events');

startRepl({
  ...(modeArg ? { mode: modeArg as Mode } : {}),
  ...(events ? { events } : {}),
})
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    console.error('启动失败：', e instanceof Error ? e.message : e);
    process.exit(1);
  });
