# 命令速查

在仓库根目录运行。交互快捷键和斜杠命令见[交互手册](guide.md)。选择工作区使用 `--dir`，旧参数 `--workspace` 已移除。

## 运行

```powershell
npm run dev
npm run dev -- --dir=E:\HWT_Test --events --mode=share
npm run agent -- "看看 app 目录"
npm run term
npm run term -- --no-si
```

| 入口 | 选项 | 作用 |
|---|---|---|
| dev、agent | `--dir=<路径>` | 工作区与初始终端目录，仓库根启动时默认使用 sandbox |
| dev、agent | `--mode=<模式>` | share、delegate、propose 或 observe |
| dev、agent | `--events` | 记录终端事件。dev 写入工作区的 .harness/events，agent 写入启动目录的 .harness/events |
| dev | `--resume` 或 `--resume=<id>` | 继续最近一次对话或按 id 前缀选择 |
| dev | `--record=<名称>`、`--replay=<名称>` | [录制或离线回放](../harness/replay.md)，回放仍会执行工具 |
| dev | `--subagents` | 启用可选 task 工具 |
| term | `--no-si` | 关闭 Shell Integration，验证启发式路径 |

## 开发和交付

| 命令 | 用途 |
|---|---|
| `npm run typecheck` | 检查类型，不产生文件 |
| `npm run test:fast` | 跳过真实进程集成用例 |
| `npm test` | 运行全部测试。可用 `npm test -- test/harness/intervention.test.ts` 指定文件 |
| `npm run test:watch` | 监听修改并重新测试 |
| `npm run build` | 编译到 dist |
| `npm run demo:check` | 五项演示自检，无需模型 |
| `npm run check` | 类型检查、全部测试、真实终端演示、演示自检。详见[验证说明](../testing/verification.md) |

## 指标和工作区

- `npm run metrics` 从 sandbox 的 .harness 读取数据。用 `--dir` 选择工作区，或用 `--events=<目录>`、`--sessions=<目录>`、`--records=<目录>` 分别指定来源。`--out=<路径>` 指定 CSV。
- `npm run eval` 调用真实模型跑 3 个任务 × 4 种协作模式，反复重置 sandbox 并写入 .harness/eval。请用独立副本，避免覆盖已有实验结果。
- `npm run sandbox:reset` 恢复受版本控制的样例并清理额外文件。仅保留 sandbox/.harness 下的 sessions 和 records 运行数据，执行前保存需要的工作文件与日志。
