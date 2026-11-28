# 29 · M4 交接摘要（压缩版）

> 把「T18 → T22 收口」压成一页。细节看：
> `docs/testing/30-acceptance-history.md`（M4 验收记录与两批 eval 数据）、`docs/demo/17-runbook.md §0.1`（5 marker）、
> `docs/harness/28-tool-pipeline.md`（工具链路与管控设计）、`docs/eval-cases.md`（12 组走查）。
>
> **性质：M4 是交付层——不新增 agent 能力，只做「可重复演示 / 可量化 / 可写进论文」。**

---

## 0. 一句话

一条命令验证「还能不能演」（`npm run check`）、一条命令出指标（`npm run metrics`）、
一份 12 组案例数据（`npm run eval`）——**产品语义基本零改动**（`loop.ts` / 工具契约未动）。
**已撤销的例外**：M4/E3 曾给 `terminal create` 的 `cwd` 加工作区校验（cf1ad68），M5 评估后**撤销**——
`bash` 本来就能 `cd`/写绝对路径，单点校验意义有限；该缺口仍按已知边界记录（§5.2），产品语义以当前代码为准。

---

## 1. 交付与状态

| 任务 | 交付 | 状态 |
|---|---|---|
| **T18** 稳定化 | `scripts/check-all.ts`（`npm run check`）+ `scripts/demo-check.ts`（`npm run demo:check`，5 marker 无模型）+ `docs/demo/17 §0.1` | ✅ 已完成 |
| **T19** 指标 | `src/harness/metrics.ts`（纯函数）+ `scripts/metrics.ts`（`npm run metrics`→CSV） | ✅ 已完成 |
| **T20** 案例走查 | `scripts/eval-run.ts`（`npm run eval`，3 任务 × 4 模式 = 12 组）+ `docs/eval-cases.md` | ✅ 12/12 跑完 |
| **T21** attach | — | ❌ 已决定不做（`AGENTS §13`） |
| **T22** 文档收口 | 本轮（29 号 + 全量一致性） | ✅ 完成（2026-11-03；tag `m4-accepted`） |

## 2. 命令与产物

```powershell
npm run check        # typecheck + 261 单测 + term-demo + demo-check（全绿才继续）
npm run demo:check   # 5 个演示 marker，无模型，~10s
npm run metrics      # 离线解析 .harness/ → 表格；--out=metrics.csv 落盘
npm run eval         # 12 组走查；产物在 .harness/eval/
```

产物（全部 gitignored，属本机运行期数据）：`.harness/eval/metrics.csv`（12 行）、
`.harness/eval/runs/<id>/run.log`、`.harness/eval/runs.json`。

## 3. 决策（M4 新增，接在 M3 的 13 条之后）

| # | 决策 | 结论 |
|---|---|---|
| D1 | T21 attach | 不做：成本高，且会破坏「一个 TTY 一个 stdin」的可验证性 |
| D2 | 指标数据来源 | **离线解析** `.harness/events` + `sessions`（可选 `records` 补 token），不改运行时 |
| D3 | 交接延迟 | 双口径：`handback_*`（人占用）+ `agent_recovery_*`（交还后 agent 下次提交） |
| D4 | 人工干预 | 三列 `human_writes/submits/keys`，主指标 `human_submits` |
| D5 | T20 规模 | 3 任务 × 4 模式 = 12 组；非 TTY 脚本化（`/run` 注入人工动作） |
| D6 | 一键检查 | `npm run check` 串起 typecheck→单测→term→demo-check，失败即停 |
| D7 | 手测策略 | 交付层由实现者自测，不再走 M1–M3 的逐步人工验收 |
| D8 | 工具管控 | **M4 不做工具级权限**；四档模式只管 `bash`；将来若做应在**声明层过滤工具列表**，不在执行层拦（详见 `28 §7`） |

## 4. 质量数据

| 项 | 结果 |
|---|---|
| 单测 | **261 passed / 25 files**（M4 新增 metrics 4 条 + 显式 setup 1 条；E3 的 cwd 回归已随撤销移除） |
| typecheck | 干净 |
| `npm run check` | **ALL CHECKS PASSED**（含 term-demo `detectedBy=osc`） |
| `npm run demo:check` | **PASS 5/5** |
| T20 | **12/12** 组 exit=0；每组 2 轮、1 次人工介入、1 次接管；接管占用 **723–791 ms**（第一批；C1 复跑为 **749–803 ms**，见 `30 §4.1`） |
| 完成度 | share/delegate 3 任务**完整**；propose/observe 终端被拦 → **部分**（read 绕过）；tool-loop 四档**完整** |

## 5. 已知边界（写进论文「局限」，不是缺陷）

1. **四档模式只约束终端提交**（`session.submit`），不约束 `read/write/edit/terminal/MCP` 工具面
   （现状矩阵见 `docs/harness/28 §6`；实测证据见 `eval-cases §4.6`）；
2. **`terminal create` 的 `cwd` 未做工作区校验** → 可在工作区外起 shell 并提交命令（`bash` 本身不是 OS 沙箱）；M4/E3 曾加临时校验，M5 撤销（单点校验挡不住 `cd`）；
3. **`resolveInside` 是字符串校验，不解析 symlink/junction**；
4. **`agent_recovery_ms` 在第一批 12 组里全 0**：人工交还后 agent 都只用 `terminal read` 观察、没再提交命令。
   但 C1 复跑有 3 组非 0（1742/2192/2663 ms），所以“全 0”不是稳定结论，只能当假设（见 `30 §4.1`）；
5. 历史测试文档里的 143/164/236/237 是各阶段快照，**当前以 261 为准**（`docs/INDEX.md §6` 已登记）；
6. **人类动作的语义回流（G2）未实现**：人接管/交还/输入都进事件流（带 `seq`、可回放），但**没有自动注入**下一轮
   模型上下文；agent 目前靠 `blocked` 原因与 `terminal read` 感知。这是论文「局限」里最需要写明的一条，
   也是 M5 最自然的增量（见 `00 §4.3(b)`、[`30`](../testing/30-acceptance-history.md) 的 E1 记录）。

## 6. 文档增量（M4）

| 文档 | 拥有什么 |
|---|---|
| `docs/handoff/32-repo-improvements.md` | 当前改进清单（P0/P1/G2） |
| `docs/demo/17-runbook.md` | 演示自检（5 marker 见 §0.1）+ 人工五剧本 ×3 记录表 |
| `docs/harness/28-tool-pipeline.md` | 工具供给全链路（带行号）+ 工具管控设计（未实现） |
| `docs/eval-cases.md` | 12 组协议、结果表、已知偏差 |
| 本文件 | M4 压缩交接 |

## 7. 下一步

1. **T22 已收口、`m4-accepted` 已打**（2026-11-03 23:46）；
2. 答辩前：按 `17 §2` 的五剧本连跑 3 次并填表（M4 的 D1 当时跳过了，这一项仍未做）；
3. **当前优先：仓库改进**——P0 竞态/事件归因等见 [`32-repo-improvements.md`](32-repo-improvements.md)；
4. M5 论文：T24–T26 按 [`10-roadmap.md §2`](10-roadmap.md) 推进。
