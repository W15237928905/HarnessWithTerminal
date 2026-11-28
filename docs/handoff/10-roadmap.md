# 10 · 路线图（M0–M4 已完成；当前：仓库改进 + M5 论文）

> 唯一完整的“接下来做什么”清单。历史验收结论见 [`30-acceptance-history.md`](../testing/30-acceptance-history.md)，
> M4 交接与边界见 [`29-m4-handoff.md`](29-m4-handoff.md)，代码改进清单见 [`32-repo-improvements.md`](32-repo-improvements.md)。
>
> **状态（2026-11-28）**：M0–M4 已验收（`m1-accepted`…`m4-accepted`）；M5 只完成 T23（论文大纲）；
> 当前不急着写论文，优先做仓库改进（P0 竞态与事件归因）。

---

## 0. 一页总览

| 阶段 | 内容 | 状态 | 产出 |
|---|---|---|---|
| **M0** | 终端层 + Harness 骨架 + 端到端 | ✅ | `npm run term` / `npm run agent` |
| **M1** | 协作内核（事件流 / 控制权 / 策略 / CLI） | ✅ 26/26 | `m1-accepted` |
| **M2** | 能力扩展（Skill / MCP / 注册表 / env） | ✅ 14/14 | `m2-accepted` |
| **M3** | 持久化与多代理（resume / 压缩 / 子代理 / 回放） | ✅ 9/9 | `m3-accepted` |
| **M4** | 交付层（自检 / 指标 / 12 组走查 / 文档收口） | ✅ | `m4-accepted` |
| **当前** | 仓库改进（P0/P1） | 🔄 | [`32`](32-repo-improvements.md) |
| **M5** | 论文与答辩（T23 已完成） | ⬜ | [`thesis-outline.md`](../thesis-outline.md) |

当前质量基线：**280 单测 / 27 文件**；`npm run check` 全绿；`demo:check` 5/5。

---

## 1. 当前优先：仓库改进

按 [`32-repo-improvements.md`](32-repo-improvements.md) 的顺序做（P0/P1 已完成）：

| 优先级 | 事项 | 状态 |
|---|---|---|
| **P0** | `submit()` 异步抢占竞态 | ✅ 已修（lease id 复核 + 3 条回归） |
| **P0** | `keys()` 事件归因（human/agent） | ✅ 已修（`keys(src, seq)` + 回归） |
| **P0** | `interrupt()` 不产事件 | ✅ 新增独立 `interrupt` 事件 + 回归 |
| **P1** | `terminal read` 加 `cwd` | ✅ 已加（OSC 未上报时回退） |
| **P1** | 事件/指标/文档同步 | ✅ 已同步（CSV 新增 `human_interrupts`） |
| **P2** | MCP `list_changed` 自动刷新 | ⏸ 暂缓（不影响实验主线） |
| **实验** | G2 最小版（通知 + 自读终端） | ✅ **v1 已实现**：handback/keys/interrupt → per-terminal version → `runTurn` 前缀通知；**不支持中途接管** |

改完每个 P0 至少跑：`npm run typecheck` → 相关单测 → `npm test` → `npm run check`。

---

## 2. M5：论文与答辩

> 前置：M4 已验收；可直接复用 `30` 的验收总表与 `29 §4` 的质量数据。
> 大纲见 [`thesis-outline.md`](../thesis-outline.md)。

| # | 任务 | 产出 | 状态 |
|---|---|---|---|
| **T23** | 大纲与图表清单 | `docs/thesis-outline.md` | ✅ 2026-11-04 |
| **T24** | 第 3–5 章（总体设计 / Harness / 终端） | 论文正文 | ⬜ |
| **T25** | 第 6–7 章（集成 / 评估）+ 引言结论 | 论文正文 | ⬜ |
| **T26** | PPT + 视频 + 彩排 | 答辩材料 | ⬜ |

**写论文前必须先处理的数据问题**：`eval-cases` 的 12 组表是第一批（723–791、recovery 全 0），
当前 `.harness/eval` 是第二批（749–803、3 组 recovery 非 0）。评估章应重跑后统一口径（`30 §4.1`）。

---

## 3. 非代码待办

- [ ] 按 `32` 修 P0 后，更新 `AGENTS §2/§12`、`README` 进度表、`29` 边界；
- [ ] 若实现 G2：更新 `00 §1.4/§4.3(b)`、`28 §6`、`12 §12`，新增 G2 设计/实验记录；
- [ ] 重跑 `npm run eval` 并重生成 12 组表；
- [ ] 答辩前：`npm run check` + `demo:check` + 五剧本手工连跑（`17 §2`）。

---

## 4. 不做 / 不扩范围

- 生产级沙箱、完整工具权限治理、复杂命令解析、全面跨平台；
- 插件系统、TUI/Web、远程 agent、多 provider 鉴权；
- 为 G2 引入事件摘要器、`HumanActionInterpreter`、额外 LLM summarization；
- 为“看起来完整”新增第 6 个核心工具（`task` 是唯一预留可选项，默认不注册）。

---

## 5. 完成定义（整个项目）

- [x] `npm test` 全绿（280/27），含架构测试与安全回归；
- [x] `npm run check` 全绿；`npm run term` → `detectedBy=osc`；
- [x] M1–M4 验收并打 tag；
- [ ] P0 竞态/事件归因修复并有回归；
- [ ] 论文四章与实现一一对应；
- [ ] 新接手者读 `AGENTS.md` + 本文件即可继续。
