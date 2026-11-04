# 10 · 剩余工作总清单（v1.1）

> 这是**唯一完整的待办清单**。`AGENTS.md §12` 是里程碑总览，本文覆盖到答辩。
> 已完成的部分见 §1；优先级与砍功能预案见 §5。
>
> **2026-11-03 状态**：M0–M3 已完成并冻结（`m1-accepted` / `m2-accepted` / `m3-accepted`）；
> **M4 验收完成**（T18–T20 ✅、T21 ❌ 砍、T22 ✅、tag `m4-accepted`；D1 跳过）；**M5 进行中（T23 ✅）**。

---

## 0. 一页总览

| 里程碑 | 内容 | 预估工作日 | 可演示的产出 |
|---|---|---|---|
| **M0 ✅** | 终端层 + Harness 骨架 + 端到端 | 已完成 | `npm run term` / `npm run agent` |
| **M1** ✅ | 协作内核（事件流 / 控制权 / 策略 / CLI） | ~11 | **验收完成**：`agent` 交互式进入；`Ctrl+T` 接管；人接管后 agent 知道（26 用例，`docs/13`/`docs/14`） |
| **M2** ✅ | 能力扩展（Skill / MCP / 注册表+权限 / env profile） | ~6 | **验收完成**：14/14 手工用例（`docs/testing/20`）；skill 生效、MCP 工具可用且受同一权限通道管辖 |
| **M3** ✅ | 持久化与多代理（resume / 压缩 / subagent / 回放） | ~6 | **验收完成（最小版）**：`--resume` 接得上；会话不会被 `sandbox:reset` 删；`--record/--replay` 断网可演；`task` 子代理默认关闭 |
| **M4** ✅ | 交付层（稳定化 / 指标 / 案例走查 / 文档收口） | ~6 | **验收完成（`m4-accepted`；D1 跳过）**：`npm run check` / `metrics` / 12 组走查已落地；T21 attach ❌ 砍；T22 文档收口 ✅ 完成（验收 7 过 / D1 跳过） |
| **M5** ⬜ | 论文与答辩 | ~8 | **未开始**：论文 + 视频 + 彩排 |
| **合计** | | **~37 天 ≈ 7.5 周**（不含缓冲） | |

> **当前下一步（2026-11-03）**：M4 已验收（`m4-accepted`）→ M5-T24（第 3–5 章，按 `docs/thesis-outline.md`）。

---

## 1. 已完成（M0 快照）

| 模块 | 状态 |
|---|---|
| `terminal/pty` `screen` `osc` `state` `session` `manager` | ✅ |
| shell integration 自动注入 + 降级 | ✅ |
| `harness/provider(anthropic)` `loop` `tools`(5 个) | ✅ |
| 配置与密钥安全（`.env` + 4 条回归测试） | ✅ |
| 68 个单测、端到端多终端演示 | ✅ |

**当时未完成（M0 快照）**：事件流、控制权、策略/拦截、CLI、MCP、Skill、Subagent、持久化、压缩、回放、论文；**除「论文」外，均已由 M1–M3 完成并验收**（见 §2–§4）。

---

## 2. M1 · 协作内核（关键路径，约 11 天）

> 目标：**能演示「人接管终端 → Agent 知道并继续」**。这是整个课题的核心卖点，必须先做完。
> **实际交付口径**：「继续」成立（交还后 agent 可继续）；「知道」靠 `blocked` 原因与 `terminal read`，
> **人类动作自动注入上下文（G2）未实现**（见 `00 §4.3(b)`）。

| # | 任务 | 产出 | 依赖 | 验收 | 估时 |
|---|---|---|---|---|---|
| **T1** | ~~事件流~~ **✅ 已完成** | `terminal/events.ts` | — | `EventLog`：seq / JSONL / `since` / `watch` 合流 / `dirSink`；`npm run agent -- --events` 导出 | 1.5d |
| **T1b** | fixture 录制脚本 | `scripts/record-fixture.ts` | — | 能从真实 PTY 录一段字节流成 fixture，供回归测试用 | 0.5d |
| **T2** | ~~控制权机制~~ **✅ 已完成** | `terminal/floor.ts` | — | `request/release/preempt/handback/tick`；租约过期；事件进流；16 条单测 | 1d |
| **T3** | 门面接线 | `terminal/session.ts`、`manager.ts` | T1,T2 | `BeforeSubmit` 钩子生效；floor 变化产出事件；manager 事件并入同一事件流 | 1d |
| **T4** | ~~四档模式策略~~ **✅ 已完成** | `harness/policy.ts` | T3 | 四档模式 + propose 预填回调 + observe 全禁；`attach()` 装配钩子与租约 | 1d |
| **T5** | ~~命令拦截~~ **✅ 已完成** | `harness/guard.ts` | T4 | 20 条规则（deny/danger/warn）；`git push --force` 自动建议改写；31 条 guard+policy 单测 | 1d |
| **T6** | ~~CLI 基础~~ **✅ 已完成** | `cli/print.ts`、`cli/prompt.ts` | — | 三类输出块；TTY 用 readline、非 TTY 用行切分器；提案预填 | 1d |
| **T7** | ~~CLI 主循环~~ **✅ 已完成** | `cli/repl.ts` | T6 | 九个斜杠命令全部可用；`npm run dev` 可交互 | 1.5d |
| **T8** | ~~接管~~ **✅ 已完成** | `cli/input-router.ts`、`cli/raw.ts` | T7,T3 | `Ctrl+T`/`/take` 进、`Ctrl+]` 出；退出自动 handback；字节直传 PTY | 1.5d |
| **T9** | ~~集成验证~~ **✅ 已完成** | `test/e2e/`、`test/arch.test.ts` | T1–T8 | 手工 26 用例全过（`docs/13`/`docs/14`）；自动化：架构不变量 8 条 + 三剧本 e2e 4 条（当时 `npm test` 164 passed） | 1.5d |

**M1 检查点（硬性）**：M1 的 6 条验收（`docs/testing/13` §7）全部通过才算过；不通过就砍 M2 的 MCP 保 M1。

> **2026-11-03 状态**：M1 已通过手工验收（26/26 用例，10 个缺陷修复，3 项回归复测通过），
> 详见 [`docs/testing/14-fixes-summary.md`](../testing/14-fixes-summary.md)。T9 自动化随后完成
> （当时 `npm test` 164 passed），M1 冻结为 `m1-accepted` 后进入 M2。

---

## 3. M2 · 能力扩展（约 6 天）

> **执行细则见 [`19-m2-kickoff.md`](19-m2-kickoff.md)**：范围、14 条决策、接口契约、验收、降级顺序。
> 本节只给排期；两者冲突时以 19 为准。

| # | 任务 | 产出 | 依赖 | 验收 | 估时 |
|---|---|---|---|---|---|
| **T10** | ~~Skill~~ **✅ 已完成** | `harness/capability/skill.ts` + `sandbox/.harness/skills/` 样例（run-tests / fix-bug / csv-summarize） | M1 | 系统提示列目录、模型用 `read` 加载正文；`/skill` 可列可看；`allowed-tools` **仅展示不强制**（决策 D5） | 1.5d |
| **T11** | ~~MCP client~~ **✅ 已完成** | `harness/capability/mcp.ts` + `sandbox/mcp-demo-server.mjs`（fixture）+ `sandbox/.harness/mcp.json` | M1 | 手写 stdio JSON-RPC：`initialize → tools/list → tools/call`、分页、超时、崩溃摘除、大结果落盘；工具名 `mcp__server__tool`；`/mcp` 可看状态/重连/stderr；21 条单测（含真子进程集成） | 2d |
| **T12** | ~~能力统一注册 + 权限~~ **✅ 已完成** | `harness/capability/registry.ts` | T10,T11 | 工具面**唯一组装点**（内置 + MCP）与**唯一裁决点**：`ask` 名单走 `policy.confirmTool`（share 问人 / delegate·observe 拦 / 无交互通道 fail-closed）；**`loop.ts` 未改**；3 条新架构断言 + 11 条单测（含真 server 拦截 e2e） | 0.5d |
| **T13** | ~~环境变量模型落地~~ **✅ 已完成** | `terminal/env.ts` + `manager.ts`（profile/setup/fingerprint/cwd 继承）+ `docs/11` 补节 | M1 | L0 快照（剔除密钥类）← L1 profile ← L2 覆盖；`setup` 重放（以人的身份跑完 handback）；`env_fingerprint`；cwd 默认继承默认终端；20 条单测（含真 PTY） | 1.5d |

> T13 是上一轮讨论（`docs/08` §环境）的落地；文档先补、再写代码。

---

## 4. M3 · 持久化与多代理（**✅ 已完成，最小版 ≈3 天**）

> 开工契约见 `docs/handoff/22-m3-kickoff.md`；验收见 `docs/testing/24-m3-test-plan.md`；
> 一页压缩见 `docs/handoff/25-m3-handoff.md`。原估 6 天，按「最小版」砍到 ≈3 天。

| # | 任务 | 产出 | 依赖 | 验收 | 估时 |
|---|---|---|---|---|---|
| **T14** | ~~会话持久化~~ **✅ 已完成** | `harness/store.ts` | M2 | 工作区级 JSONL（meta + 每轮完整 messages）；`--resume` 能续上；`sandbox:reset` 不删 | 1.5d |
| **T15** | ~~上下文压缩~~ **✅ 已完成** | `harness/context.ts` | T14 | **确定性截断**（>60 → 最近 40，不调模型）；边界对齐「纯文本 user」；只压喂模型的那份 | 1.5d |
| **T16** | ~~子代理~~ **✅ 已完成** | `harness/subagent.ts`（默认关闭） | T14 | 独立 context + 独立 PTY；只回摘要；不递归；`--subagents` 才注册 | 2d |
| **T17** | ~~录制回放~~ **✅ 已完成** | `harness/provider/recorder.ts` | — | 录 `ProviderEvent` JSONL；`--replay` 断网跑完剧本；工具仍真执行 | 1d |

---

## 5. M4 · 交付层（约 6 天，✅ 已验收）

| # | 任务 | 产出 | 依赖 | 验收 | 估时 |
|---|---|---|---|---|---|
| **T18** | ~~三剧本稳定化~~ **✅ 已落地** | `scripts/demo-check.ts` + `scripts/check-all.ts` | M3 | `npm run check` 一键全检；`npm run demo:check` 5/5 PASS；人工五剧本 ×3 见 `docs/testing/27` | 2d |
| **T19** | ~~指标导出~~ **✅ 已落地** | `harness/metrics.ts` + `scripts/metrics.ts` | T1 | 离线解析 `.harness/` 出 CSV（双口径交接延迟 + 三列干预 + token 可选）；不改运行时 | 1d |
| **T20** | ~~案例走查~~ **✅ 已落地** | `docs/eval-cases.md` + `scripts/eval-run.ts` | T18 | 3 任务 × 4 模式 = 12 组脚本化走查；结果表 + 指标 CSV | 1d |
| **T21** | ~~attach 客户端~~ **❌ 已决定不做**（2026-11-03） | — | — | 成本高且会破坏「一个 TTY 一个 stdin」的可验证性；用 `/screen` + `--events` + `--record` 覆盖第二视角演示，论文写「未来工作」 | — |
| **T22** | 文档收口 **✅ 完成** | 全量文档一致性（含新增 `docs/handoff/29` 交接） | 全部 | 新接手者按文档能跑通；测试/交接文档加历史快照、路线图对齐 M4 实际状态 | 0.5d |

> **2026-11-03 实际状态**：T18 ✅（`npm run check` 全绿、`demo:check` 5/5）、T19 ✅（离线 metrics）、
> T20 ✅（12/12 组 + `docs/eval-cases.md`）、T21 ❌ 已砍、T22 ✅ 完成（9 条验收：7 过 / D1 跳过 / 0 失败）。
> **下一步**：T22 验收通过后打 `m4-accepted`，再进 M5（论文与答辩）。

---

## 6. M5 · 论文与答辩（约 8 天，🔄 进行中）

> **前置**：M4 打 `m4-accepted` 后开工。可直接复用 `docs/handoff/29-m4-handoff.md §4` 的质量数据
> 与 `docs/eval-cases.md` 的 12 组结果；论文「局限」见 `29 §5`。

| # | 任务 | 产出 | 验收 | 估时 |
|---|---|---|---|---|
| **T23** | 大纲与图表清单 | `docs/thesis-outline.md` | 章节与图表一一对应实现/文档 | 1d | ✅ 2026-11-04 |
| **T24** | 第 3–5 章（总体设计 / Harness / 终端） | 论文正文 | 复用 `docs/05` `docs/00` `docs/03` `docs/09` | 3d |
| **T25** | 第 6–7 章（集成 / 评估）+ 引言结论 | 论文正文 | 复用 `docs/08`、L0–L4、指标数据 | 2d |
| **T26** | PPT + 视频 + 彩排 | 答辩材料 | 视频 3 分钟；彩排 3 次不翻车 | 2d |

---

## 7. 关键路径与可并行

```
T1 事件流 ──┬─► T3 接线 ──► T4 模式 ──► T5 拦截 ──┐
            │                                      ├─► T9 集成 ──► M2/M3 ──► M4 ──► M5
T2 控制权 ──┘                                      │
T6 CLI 基础 ──► T7 主循环 ──► T8 接管 ─────────────┘
```

- **可并行**：T1/T2 与 T6/T7 互不依赖（一个在 terminal 层，一个在 cli 层）；T1b、T17 可插空做。
- **不能并行**：T9 依赖 T1–T8 全部；M2/M3 依赖 M1。
- **关键路径**：T1 → T3 → T4 → T5 → T9 → T11 → T16 → T18。

---

## 8. 砍功能预案（时间不够时按顺序砍）

| 顺序 | 砍什么 | 影响 | 替代 |
|---|---|---|---|
| 1 | ~~T21 attach 客户端~~（❌ 已砍，2026-11-03） | 少一个"多窗口"演示 | 用 `/screen` + `--events` + `--record` 代替 |
| 2 | T20 案例走查 | 评估变薄 | 只留指标数字 + 演示 |
| 3 | ~~T15 压缩~~（已按简单截断交付） | 长会话会爆 | 限制单次任务轮数 |
| 4 | T16 subagent | 少一个能力 | 论文写"未来工作" |
| **不砍** | T1/T2/T3/T4/T8/T9 | 这些是课题本体 | — |
| **不砍** | T17 录制回放 | 答辩兜底 | — |

---

## 9. 非代码待办（容易漏）

- [x] ~~`docs/08` 补「环境变量模型」~~（已落 `11-env-model.md`）
- [x] ~~`docs/04` 补多终端命令~~（`/term` 已在 04 §3.2b；`/attach` 未实现）
- [ ]（T22）`docs/INDEX.md` 漂移登记表随 M4 文档收口再扫一遍
- [ ]（M5）论文图表清单：架构图 / 事件流图 / floor 状态机 / L0–L4 横评 / 时序图
- [ ]（M5）演示视频脚本（对着 `AGENTS §12` 的三个剧本写）
- [ ]（M5）答辩问答准备（预计问："这不就是 tmux？""为什么不用现成 MCP SDK？""实验呢？"）

---

## 10. 完成定义（整个项目）

- [x] `npm test` 全绿，含架构测试与安全回归（当前 260 passed）
- [x] `npm run term` 与 `npm run agent` 在新机器上按 README 能跑通（T18 `npm run check` 已验证）
- [ ] 三个剧本连续三次不翻车；断网可用回放演示（人工待连跑，`docs/testing/27`）
- [ ] 论文四章（设计 / 实现 / 集成 / 评估）与实现一一对应
- [ ] 新接手者只需读 `AGENTS.md` + 本文即可继续（T22 收口目标）
