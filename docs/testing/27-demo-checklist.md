# 27 · 演示自检清单（M4 / T18）

> 用途：**答辩前 / 每次改完代码后**，确认「演示路径」没坏。
> 一条命令：`npm run check`（typecheck + 261 单测 + 终端演示 + 演示路径自检）。
> 不调模型：`npm run demo:check`（约 10s，5 个 marker）。
> 本文是**演示自检的权威清单**；各阶段手工测试的历史记录见 [`13`](13-test-plan.md)（M1）/
> [`20`](20-m2-test-plan.md)（M2）/ [`24`](24-m3-test-plan.md)（M3），验证命令见 [`16`](16-verification.md)。

---

## 1. 自动部分（不需要人）

```powershell
npm run check        # 全绿才继续
npm run demo:check   # 期望：PASS 5/5
```

`demo:check` 检查的 5 件事：

| # | marker | 为什么演示会依赖它 |
|---|---|---|
| 1 | 真实 PTY 能提交 `echo` 并拿到 `exit 0` + `detectedBy=osc` | 剧本 A 的「它在真终端里干活」 |
| 2 | 人写入 → agent 提交被拦 → `handback` 后恢复 | 剧本 B 的「接管/交还」 |
| 3 | `SessionStore` 写入后 `--resume` 能恢复 | 剧本 E 的「记得上一轮」 |
| 4 | 录制 → 离线回放（不带网络/key） | 剧本 E 的「断网也能演」 |
| 5 | 固定工具面 5 个、`task` 默认不注册 | 剧本 D/E 的「`/tools` 数字」 |

---

## 2. 人工部分（连跑 3 次）

按 `docs/demo/17-runbook.md` 的五个剧本（A 干活 / B 接管 / C 四种模式 / D M2 能力 / E M3 能力）。

| 剧本 | 第 1 次 | 第 2 次 | 第 3 次 | 失败现象（若有） |
|---|---|---|---|---|
| A 干活 | ☐ | ☐ | ☐ | |
| B 接管 | ☐ | ☐ | ☐ | |
| C 四模式 | ☐ | ☐ | ☐ | |
| D M2（skill/MCP/权限/env） | ☐ | ☐ | ☐ | |
| E M3（记忆/回放/子代理） | ☐ | ☐ | ☐ | |

**判据只看结构，不看模型措辞**：命令块有 `$ …` 与 `└─ exit N`；接管后标题变化；`--resume` 首屏出现「已恢复 N 轮」；`--replay` 首屏出现「回放：…（模型不联网，工具仍真执行）」。

---

## 3. 每轮前准备

```powershell
cd E:\HarnessWithTerminal
npm run sandbox:reset                 # 现场回到基线（不删 sessions/records）
git switch --detach m3-accepted       # 需要与验收版本一致时（M4 验收后改用 m4-accepted）
```

## 4. 已跑记录

| 日期 | 版本 | `npm run check` | `demo:check` | A/B/C/D/E 三连跑 | 结论 |
|---|---|---|---|---|---|
| 2026-11-03 | `m3-accepted`+M4 工作树 | ✅ `npm run check` 全绿 | ✅ 5/5 | 自动 12 组见 `docs/eval-cases.md`；人工五剧本待连跑 | 交付层由实现者自测（26 §2 D7） |

> 第 1 轮的实测数据在 `docs/eval-cases.md`（12 组脚本化走查）；这里只记人工剧本连跑。
