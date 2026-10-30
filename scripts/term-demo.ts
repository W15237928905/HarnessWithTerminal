/**
 * 终端层可行性演示 —— 不依赖任何模型 API。
 *
 *   npm run term
 *   npm run term -- --si          # 尝试注入 VS Code 的 shell integration 脚本
 *
 * 这个脚本存在的意义：证明「PTY + 屏幕模型 + 状态机 + 进程级输入检测」这条链路在
 * 当前机器上真的能跑。它是整个毕设的可行性检查点（见 docs/05 §6：W4 必须能跑）。
 */

import { execSync } from 'node:child_process';

import { TerminalSession } from '../src/terminal/session.js';
import type { Snapshot } from '../src/terminal/types.js';

const USE_SI = process.argv.includes('--si');

function hr(title: string): void {
  console.log(`\n${'─'.repeat(72)}\n${title}\n${'─'.repeat(72)}`);
}

function show(label: string, snap: Snapshot): void {
  const tail = snap.lines.slice(-12);
  console.log(`\n[${label}]  state=${snap.state}  detectedBy=${snap.detectedBy}  exit=${snap.exitCode ?? '-'}`);
  console.log(`           waitingForInput=${snap.waitingForInput}  hash=${snap.hash}  cursor=${snap.cursor.x},${snap.cursor.y}`);
  if (snap.cwd) console.log(`           cwd=${snap.cwd}`);
  if (snap.command) console.log(`           command=${snap.command}`);
  console.log('  ┌── 屏幕尾部 ─────────────────────────────');
  for (const line of tail) console.log('  │ ' + line);
  console.log('  └─────────────────────────────────────────');
}

/** 尝试定位 VS Code 的 shell integration 脚本（只有 --si 时才用）。 */
function locateShellIntegration(): string | null {
  try {
    // Windows 上 `code` 是 .cmd，必须走 shell 才能执行
    const out = execSync('code --locate-shell-integration-path pwsh', {
      encoding: 'utf8',
      timeout: 20000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return out || null;
  } catch {
    return null;
  }
}

async function main(): Promise<void> {
  hr('Harness with Terminal · 终端层演示（无模型）');

  const siPath = USE_SI ? locateShellIntegration() : null;
  const extraArgs = siPath ? ['-NoExit', '-Command', `. "${siPath}"`] : [];
  console.log(`shell integration: ${siPath ?? '未启用（走启发式检测）'}`);

  const session = await TerminalSession.start({
    cols: 120,
    rows: 30,
    ...(extraArgs.length > 0 ? { args: extraArgs } : {}),
  });

  console.log(`session=${session.id}`);
  console.log(`shell=${session.shell.file}`);
  console.log(`支持 shell integration: ${session.shell.supportsIntegration}`);

  try {
    // 场景 1：最普通的命令
    hr('场景 1 · 普通命令');
    session.submit('agent', 'echo hello-from-pty');
    show('echo', await session.read({ maxWaitMs: 8000 }));

    // 场景 2：中文与 ANSI 颜色
    hr('场景 2 · 中文 + ANSI 颜色');
    session.submit('agent', "Write-Host '中文输出 ok' -ForegroundColor Green; Write-Host '第二行'");
    show('unicode', await session.read({ maxWaitMs: 8000 }));

    // 场景 3：多行输出（验证截断与滚动）
    hr('场景 3 · 多行输出');
    session.submit('agent', '1..20 | ForEach-Object { "line $_" }');
    show('multi-line', await session.read({ maxWaitMs: 8000 }));

    // 场景 4：进程在等输入（关键能力）
    hr('场景 4 · 子进程在等输入');
    session.submit('agent', "Read-Host -Prompt 'Are you sure? [y/N]'");
    const waiting = await session.read({ maxWaitMs: 8000 });
    show('waiting', waiting);
    console.log(
      `\n  ⇒ 是否识别为「等待输入」：${waiting.waitingForInput ? '✅ 是' : '❌ 否（需要调启发式阈值）'}`,
    );

    // 场景 5：人类回答它
    hr('场景 5 · 由“人”回答该提示');
    session.submit('human', 'y');
    show('after-human-answer', await session.read({ maxWaitMs: 8000 }));

    hr('汇总');
    const st = session.status();
    console.log(`最终状态: state=${st.state} detectedBy=${st.detectedBy} waitingForInput=${st.waitingForInput}`);
    console.log(`shell integration ${st.detectedBy === 'osc' ? '已生效（检测来源为 OSC）' : '未生效（检测来源为启发式）'}`);
  } finally {
    session.dispose();
  }
}

main()
  .then(() => {
    console.log('\n演示结束。');
    process.exit(0);
  })
  .catch((e: unknown) => {
    console.error('\n演示失败：', e);
    process.exit(1);
  });
