#!/usr/bin/env node
/**
 * 入口：
 *   npm run dev -- [--mode=share|delegate|propose|observe] [--workspace=<dir>] [--events]
 *                  [--resume[=<id>]] [--record=<name>] [--replay=<name>] [--subagents]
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
  // npm 11 会把 `npm run dev -- --flag=value` 里的自定义 flag 当成自己的配置并**不转发**给脚本，
  // 但会把它写成环境变量 npm_config_<flag>。这里兜底读一次，保证文档里的写法仍然可用。
  const fromEnv = process.env[`npm_config_${name}`];
  if (fromEnv !== undefined && fromEnv !== '' && fromEnv !== 'true' && fromEnv !== 'false') return fromEnv;
  return undefined;
}

/** 只有一个名字的开关：`--resume` 不带值 = 'latest'。 */
function flagValue(name: string): string | undefined {
  const eq = argv.find((a) => a.startsWith(`--${name}=`));
  if (eq) return eq.slice(name.length + 3) || 'latest';
  const bare = argv.find((a) => a === `--${name}`);
  if (bare !== undefined) return 'latest';
  const fromEnv = process.env[`npm_config_${name}`];
  if (fromEnv === 'true' || (fromEnv !== undefined && fromEnv !== '' && fromEnv !== 'false')) {
    return fromEnv === 'true' ? 'latest' : fromEnv;
  }
  return undefined;
}

const modeArg = argValue('mode');
/**
 * ⚠️ 用 `--dir` 而不是 `--workspace`：`npm run` 会把 `--workspace` 当成 npm 自己的配置
 * （monorepo workspaces）。`--workspace` 仍接受，供直接 `npx tsx src/index.ts` 调用使用。
 */
const workspace = argValue('dir') ?? argValue('workspace');
const events = argv.includes('--events') || process.env['npm_config_events'] === 'true';
const resume = flagValue('resume');
const record = flagValue('record');
const replay = flagValue('replay');
const subagents = argv.includes('--subagents') || process.env['npm_config_subagents'] === 'true';

startRepl({
  ...(modeArg ? { mode: modeArg as Mode } : {}),
  ...(workspace ? { workspace } : {}),
  ...(events ? { events } : {}),
  ...(resume !== undefined ? { resume } : {}),
  ...(record !== undefined && record !== 'latest' ? { record } : {}),
  ...(replay !== undefined && replay !== 'latest' ? { replay } : {}),
  ...(subagents ? { subagents } : {}),
})
  .then(() => process.exit(0))
  .catch((e: unknown) => {
    console.error('启动失败：', e instanceof Error ? e.message : e);
    process.exit(1);
  });
