/**
 * 终端层可行性演示 —— 不依赖任何模型 API。
 *
 *   npm run term            # 默认注入 shell integration（检测来源应为 osc）
 *   npm run term -- --no-si # 强制走启发式，用来对比两条路径
 *
 * 这个脚本存在的意义：证明「PTY + 屏幕模型 + 状态机 + 进程级输入检测」这条链路在
 * 当前机器上真的能跑。它是整个毕设的可行性检查点（见 docs/05 §6：W4 必须能跑）。
 */

import { TerminalSession } from '../src/terminal/session.js';
import type { Snapshot } from '../src/terminal/types.js';

const USE_SI = !process.argv.includes('--no-si');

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

async function main(): Promise<void> {
  hr('Harness with Terminal · 终端层演示（无模型）');

  const session = await TerminalSession.start({
    cols: 120,
    rows: 30,
    shellIntegration: USE_SI,
  });

  console.log(`shell integration: ${session.shell.integrationScript ?? '未启用（走启发式检测）'}`);
  console.log(`session=${session.id}`);
  console.log(`shell=${session.shell.file}`);

  try {
    hr('场景 1 · 普通命令');
    await session.submit('agent', 'echo hello-from-pty');
    show('echo', await session.read({ maxWaitMs: 8000 }));

    hr('场景 2 · 中文 + ANSI 颜色');
    await session.submit('agent', "Write-Host '中文输出 ok' -ForegroundColor Green; Write-Host '第二行'");
    show('unicode', await session.read({ maxWaitMs: 8000 }));

    hr('场景 3 · 多行输出');
    await session.submit('agent', '1..20 | ForEach-Object { "line $_" }');
    show('multi-line', await session.read({ maxWaitMs: 8000 }));

    hr('场景 4 · 非零退出（验证 OSC 633;D）');
    await session.submit('agent', 'cmd /c exit 7');
    const failed = await session.read({ until: 'prompt', maxWaitMs: 8000 });
    show('exit-code', failed);
    console.log(
      `\n  ⇒ 退出码：${failed.exitCode !== undefined && failed.exitCode !== 0 ? `✅ ${failed.exitCode}（非零，来自 OSC）` : `❌ ${failed.exitCode ?? '未取到'}`}`,
    );
    console.log(
      '  注意：PowerShell 的 shell integration 上报的是「成功/失败」(0/1)，不是原生命令的精确码；' +
        '判断成败够用，取精确码需另想办法（见 README 已知限制）。',
    );

    hr('场景 5 · 子进程在等输入');
    await session.submit('agent', "Read-Host -Prompt 'Are you sure? [y/N]'");
    const waiting = await session.read({ maxWaitMs: 8000 });
    show('waiting', waiting);
    console.log(
      `\n  ⇒ 是否识别为「等待输入」：${waiting.waitingForInput ? '✅ 是' : '❌ 否（需要调启发式阈值）'}`,
    );

    hr('场景 6 · 由“人”回答该提示');
    await session.submit('human', 'y');
    show('after-human-answer', await session.read({ maxWaitMs: 8000 }));

    hr('汇总');
    const st = session.status();
    console.log(`最终状态: state=${st.state} detectedBy=${st.detectedBy} waitingForInput=${st.waitingForInput}`);
    console.log(`shell integration ${st.detectedBy === 'osc' ? '已生效（检测来源为 OSC）' : '未生效（检测来源为启发式）'}`);
    console.log(`事件流: ${session.events.lastSeq} 条（seq 从 1 递增，可 toJSONL 回放）`);
  } finally {
    await session.disposeAsync();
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
