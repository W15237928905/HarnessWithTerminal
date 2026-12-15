import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    testTimeout: 20_000,
    hookTimeout: 20_000,
    /**
     * 这组测试里有大量**真实 PTY 与真实子进程**（ConPTY 启动 + PowerShell 冷启动很吃 CPU）。
     * 默认按 CPU 核数并发时，Windows 上会出现「机器忙 → 命令静默超过 idle 阈值 → 被误判为执行完」，
     * 表现为随机失败（docs/architecture/terminal.md 里讲的启发式降级路径的固有弱点）。
     * 压到 3 个 worker：套件仍然并行，但不会互相抢到误判。
     */
    maxWorkers: 3,
  },
});
