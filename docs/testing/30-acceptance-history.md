# 30 · 验收与里程碑总表（M1–M4）

> 用途：把 M1–M4 的**验收结论**压在一页，替代已删除的多份手工测试计划/交接（13/20/24/27 等）。
> 历史细节：M1 的 10 个缺陷见 [`14-fixes-summary.md`](14-fixes-summary.md)；
> M4 交接见 [`29-m4-handoff.md`](../handoff/29-m4-handoff.md)；验证命令见 [`16-verification.md`](16-verification.md)。
>
> 当前基线（2026-11-28）：**280 单测 / 27 文件**；`npm run check` 全绿；四个 tag 齐全。

---

## 0. 一句话

M1 教学主线（26/26）→ M2 能力扩展（14/14）→ M3 工程收口（9/9）→ M4 交付层（记录表 11 项：8 通过 / 1 跳过 / 2 可选跳过 / 0 失败）。
每个里程碑都打了 tag；单测从 164 → 237 → 256 → 261（M4）→ 266（P0）→ 277（G2 v1）→ 280（G2 收尾）。

---

## 1. 里程碑总表

| 里程碑 | 验收日期 | 手工用例 | 结果 | 当时单测 | 缺陷 | tag |
|---|---|---|---|---|---|---|
| **M1** 协作内核 | 2026-11-03 | 26（A5/B8/C3/D6/E2/F4/G4） | **26/26** | 164 / 16 文件 | 10 个，全修（#2 为缓解） | `m1-accepted` |
| **M2** 能力扩展 | 2026-11-03 | 14（Skill 3 / MCP 4 / 权限 4 / env 3） | **14/14** | 237 | 产品缺陷 0；修 1 条 `terminal create` cwd 竞态 | `m2-accepted` |
| **M3** 工程收口 | 2026-11-03 | 9（记忆 3 / 压缩 1 / 子代理 2 / 回放 3） | **9/9** | 256 | D1 压缩泄漏、D2 reset 删录像 | `m3-accepted` |
| **M4** 交付层 | 2026-11-03 | 记录表 11 项（8 必做 + 3 可选） | **8 通过 / 1 跳过 / 2 可选跳过 / 0 失败** | 261 / 25 文件 | 无新增产品缺陷；E3 的 cwd 校验后被撤销 | `m4-accepted` |

> M4 计划正文写“9 条（4 条可选）”，但记录表实际列了 11 项（A1/A2/B1/B2/C1/D1/E1/E2/E3/F1/F2）。
> 本文按记录表逐项统计：A1、A2、B1、C1、E1、E3、F1、F2 通过；D1（五剧本×3）**用户选择跳过**；B2、E2 可选跳过。

---

## 2. M1：26/26 + 10 个缺陷

26 个用例分 7 组：A 基础 5、B 四种模式 8、C 危险命令 3、D 接管 6、E 交互 2、F 多终端 4、G 收尾 4。
10 个缺陷的现象/根因/修复/回归见 [`14-fixes-summary.md §2`](14-fixes-summary.md)，一行版：

| # | 一句话 | 修复 |
|---|---|---|
| 1 | `edit` 在 CRLF 上不匹配 | `a75d9ac` 行尾归一化 |
| 2 | guard 字面规则被等价改写绕过 | `40e52f2` 文案缓解（非根治） |
| 3 | propose 被拦后模型以为被拒 | `1affe76` 精确告知“已转提案” |
| 4 | 一轮多 bash 命令块串台 | `cd1ec11` `onToolResult` 带 input |
| 5 | `/run` 后 agent 永久 blocked | `56ca17e` 自动 handback |
| 6 | sandbox 基线被提交 | `3a2f4a4` 恢复 + 陷阱 14 |
| 7 | `你的名字？` 未识别为等待输入 | `3142537` 普通问句 |
| 8 | PTY 固定 120 列导致退格错位 | `c1ccd88` `resizeAll` |
| 9 | #8 引入“横幅被重绘覆盖” | `7e2b632` 同尺寸 no-op |
| 10 | 接管横幅占行导致虚影 | `72843fe` 提示移窗口标题 + 光标对齐 |

---

## 3. M2 / M3 的集成缺陷

| 里程碑 | 缺陷 | 根因 | 修法 |
|---|---|---|---|
| M2 | `terminal create` 返回值 `cwd` 时有时无 | OSC 633;P 异步上报，spawn 完还没有 | `f2e4004` 记住创建时 cwd，OSC 未到时回退 |
| M3 | **D1** 压缩结果泄漏进落盘历史 | `runAgent` 返回的是压缩版 messages，直接赋给 history | `mergeTurnDelta` 只取本轮增量，拼回全量 |
| M3 | **D2** `sandbox:reset` 删掉录像 | `git clean -fdx` 只排除 sessions | 双 `-e`：sessions + records |

> M3 的两个缺陷都是“单测发现不了、集成才暴露”的类型；教训见 [`29-m4-handoff.md §5`](../handoff/29-m4-handoff.md)。

---

## 4. M4 验收记录（交付层）

计划见本轮删除前的 `30-m4-test-plan.md`（git history 可查），记录如下：

| 编号 | 结果 | 现象 |
|---|---|---|
| A1 `npm run check` | 通过 | typecheck → 单测 → term demo → demo-check，末行 `ALL CHECKS PASSED` |
| A2 `npm run demo:check` | 通过 | 5 行 PASS + `ALL PASS（5/5）` |
| B1 `npm run metrics` | 通过 | CSV 22 列（新增 `human_interrupts`）；`sessions=10`，`events=0` 属预期 |
| B2 抽样核对（可选） | 跳过 | — |
| C1 `npm run eval` | 通过 | 第二次复跑 12/12 exit=0；blocked 分布 2/3/1/1 |
| D1 五剧本 ×3 | **跳过（用户选择）** | 仅由用户确认 marker；非自动化 |
| E1 G2 边界 | 通过 | 交还后 agent `terminal read` 读屏，1 轮答对 |
| E2 observe 改文件（可选） | 跳过 | — |
| E3 `terminal create` cwd 越界 | 通过（已知边界） | 可创建；M4/E3 加过校验、M5 撤销 |
| F1 文档基线 | 通过 | 261/25（M4 当时）、M4 状态、G2 当时未实现三处一致 |
| F2 仓库卫生 | 通过 | tag 齐全、工作树干净、`.env` 未读取 |

### 4.1 12 组走查有两批数据（重要）

| 数据 | handback | recovery | 位置 |
|---|---|---|---|
| 第一批（写进 `eval-cases` 表） | 723–791 ms | 全 0 | `docs/eval-cases.md`（2026-11-03 22:31 定稿） |
| 第二批（C1 复跑，当前 `.harness/eval`） | **749–803 ms** | run-02/05/06 为 **1742/2192/2663 ms** | `.harness/eval/metrics.csv`（gitignored） |

**结论**：`eval-cases` 的表不是“错”，而是**第一次运行**；当前产物是第二次。引用时必须注明批次，不能把“recovery 全 0”当已验证结论。论文评估章应重跑后再出表。

---

## 5. 现在怎么验（当前基线）

```powershell
npm run check        # typecheck + 280 单测 + term-demo + demo:check
npm run demo:check   # 5 marker，无模型，约 10s
npm run metrics      # 离线解析 .harness/ → CSV
npm run eval         # 12 组，需要模型
```

- `npm run check` 全绿 = 280/280、`detectedBy=osc`、5/5 marker；
- `npm run eval` 属“需要模型 + 费用”的验收，不作为每次提交门槛；
- 手工接管（`Ctrl+T`/`Ctrl+]`）仍需真 TTY，自动测试只覆盖机制层。

---

## 6. 已删除的历史文档去哪了

本轮整理删除了 11 份已完成里程碑的过程文档：`02`（旧计划）、`13`（M1 手工脚本）、
`15`（M1 交接）、`19`（M2 开工）、`20`（M2 手工脚本）、`21`（M2 交接）、`22`（M3 开工）、
`24`（M3 手工脚本）、`25`（M3 交接）、`26`（M4 开工）、`27`（演示清单）。

- 结论已并入本文、[`14`](14-fixes-summary.md)、[`17`](../demo/17-runbook.md)、[`29`](../handoff/29-m4-handoff.md)；
- 原文仍在 git 历史里：`git log -- <path>` / `git show <commit>:<path>`；
- 不要再引用已删除的文件路径；需要“当时怎么做的”请查 git 历史。
