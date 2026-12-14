# 16 · 验证

`npm run check` 顺序执行类型检查、Vitest、真实 PTY 演示和 5 项演示自检，无需模型。源码入口与完整命令见 [scripts/check-all.ts](../../scripts/check-all.ts)。

| 范围 | 单独复查 |
|---|---|
| 类型与架构 | `npm run typecheck`、`npm test -- test/arch.test.ts` |
| 自动化回归 | `npm test`，含密钥、终端、CLI、工具、回放与端到端测试 |
| 真机终端 | `npm run term` 看 detectedBy=osc，再关闭 Shell Integration 检查 heuristic 降级 |
| 演示检查 | `npm run demo:check` 验证真实命令输出、交还后执行、记忆、回放与工具面 |
| 真实模型 | `npm run agent -- "只用 bash 执行 echo ok"`，需要配置 |

推荐 Windows PowerShell 7 和可定位的 VS Code shell integration。若 Windows 出现 node-pty 辅助进程 AttachConsole failed，核对主进程退出码、测试断言和 PTY 退出情况。`eval` 会重置 sandbox 并调用真实模型，独立于全检。

## 当前基线

2026-12-15 在 Windows 上通过 `npm run check`，共 317 项测试、31 个文件，真实终端检测到 OSC，演示自检 5/5。另跑 `npm run term -- --no-si`，确认关闭集成后使用 heuristic 并正常返回提示符。历史验收见 [30](30-acceptance-history.md)。

## 任务中接管的复核

- 单元测试覆盖生成途中失效、同批结果按 id 配对、取消等待与审批、草稿保护、MCP、录像拒绝和重复介入。测试分布在 loop、lifecycle、intervention、recorder 和 mcp。
- Windows 实机用真实 ConPTY 配合本地模拟模型流，从输入端发送 Ctrl+T 和 Ctrl+]。分别在生成、等待命令和等待审批时接管。交还前没有下一次请求，未执行的写文件调用没有落盘。另测了连续两次接管、退出 shell 和保留草稿。
- [剧本 B](../demo/17-runbook.md)用真实模型复核。观察到一次 bash 提交，人工输入后交还，模型调用 terminal 读屏并正确复述测试词。

后两项是单次集成验证，未纳入日常全检。历史案例的接管占用时间不代表按键延迟，也不能证明恢复效果有统计显著性。
