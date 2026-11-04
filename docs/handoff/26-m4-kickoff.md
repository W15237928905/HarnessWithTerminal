# 26 · M4 开工文档（交付层：稳定化 / 指标 / 案例走查 / 收口）

> **历史快照（M4 开工契约，2026-11-03）**：本文保留当时的契约、决策与验收标准，不随代码更新。
> 当前状态见 [`29-m4-handoff.md`](29-m4-handoff.md) 与 [`AGENTS.md §2`](../../AGENTS.md)：
> **T18–T20 ✅ 已完成、T21 ❌ 已砍、T22 🔄 进行中**。
>
> M4 与前三个里程碑性质不同：**不新增 agent 能力**，只做「可重复演示、可量化、可写进论文」。
> 因此所有代码都刻意放在产品路径之外（`scripts/` + `harness/metrics.ts`），**不改 `loop.ts` / 工具面 / 终端契约**。
> **已撤销的例外**：M4/E3 曾给 `terminal create` 的 `cwd` 加工作区校验（cf1ad68），M5 评估后**撤销**——
> `bash` 本来就能 `cd`，单点校验意义有限。M5 另修了显式 `setup` 参数（此前只认 profile 里的 setup），+1 单测。
>
> 决策来源：2026-11-03 与人类协作者讨论（T21 砍掉、T19 用方案 A、T20 按 3 任务 × 12 组、交接延迟双口径、干预三列）。

---

## 0. 一句话

让 Demo 从「能演」变成「**能反复演、演出数据、写进论文**」。

---

## 1. 成功判据

| # | 主张 | 判据 |
|---|---|---|
| 1 | 一键验证 | `npm run check` 一条命令跑完 typecheck + 单元测试 + 终端演示 + 演示路径检查，全绿 |
| 2 | 演示可重复 | `npm run demo:check` 无模型、~10s，5 个剧本关键 marker 全 PASS |
| 3 | 数据可量化 | `npm run metrics` 从 `.harness/` 离线生成 CSV（一行一个会话） |
| 4 | 案例可对照 | `docs/eval-cases.md`：3 任务 × 4 模式 = 12 组结果表 |
| 5 | 文档收口 | README/AGENTS/INDEX 与实现零漂移（`docs/INDEX.md` 漂移表为最后一道） |

**本次不做**：T21 attach 客户端（已决定砍，见 `10-roadmap §5`）；不新增工具；不改 provider。

---

## 2. 已定决策

| # | 决策 | 结论 |
|---|---|---|
| D1 | T21 attach | **不做**：成本高，且会破坏「一个 TTY 一个 stdin」这条可验证性质；替代 `/screen + --events + --record` |
| D2 | T19 数据来源 | **方案 A：离线解析** `.harness/events/*.jsonl` + `.harness/sessions/*.jsonl`（可选 `--records` 补 token）；不改运行时 |
| D3 | 交接延迟 | **双口径**：`handback_total/median_ms`（人占用时长，preempt→handback）+ `agent_recovery_total_ms`（handback→下次 agent submit） |
| D4 | 干预次数 | **三列**：`human_writes` / `human_submits` / `human_keys`；主指标用 `human_submits`（人按回车=一次干预） |
| D5 | T20 规模 | 3 任务 × 4 模式 = **12 组**；任务：修 bug / 用 skill 做数据清洗 / 工具闭环（写文件+验证） |
| D6 | 一键脚本 | `npm run check` = typecheck → `vitest run` → `term-demo` → `demo-check`；失败即停、最后打印总表 |
| D7 | 手测策略 | M4 属交付层：**由实现者自测**（自动化 + 自跑 12 组），不再走 M1–M3 那种逐步人工验收 |

---

## 3. 任务与验收

### T18 三剧本稳定化（≈0.5d，✅ 已完成）

| # | 内容 | 验收 |
|---|---|---|
| T18.1 | `scripts/demo-check.ts`：5 组 marker（终端 `/echo`、接管 blocked→handback、store roundtrip、录制/回放、工具面 5+task）**不调模型** | `npm run demo:check` 输出 `PASS n/n`，exit 0；单跑 ~10s |
| T18.2 | `scripts/check-all.ts`：一键跑全部检查 | `npm run check` 全绿；任一步失败 exit≠0 并指明步骤 |
| T18.3 | `docs/testing/27-demo-checklist.md`：五剧本 × 连跑 3 次的人工记录表 | 文档存在，含「已跑 1 轮」记录 |

### T19 指标导出（≈0.5d，✅ 已完成）

| # | 内容 | 验收 |
|---|---|---|
| T19.1 | `src/harness/metrics.ts`：纯函数（读事件/会话 → 行；CSV 序列化） | 单测 ≥5（计数/延迟/恢复/CSV 转义/空目录） |
| T19.2 | `scripts/metrics.ts`：CLI `--events --sessions [--records] [--out]` | 在 `sandbox/.harness` 上跑出 CSV；totals 行正确 |
| T19.3 | CSV 列固定（见 §4） | 表头与实现一致；空值留空不写 `NaN` |

### T20 案例走查（≈1d，✅ 已完成，12/12）

| # | 内容 | 验收 |
|---|---|---|
| T20.1 | `docs/eval-cases.md`：任务定义 + 判据 + 记录表 + 已知偏差 | 3 任务判据可复述 |
| T20.2 | `scripts/eval-run.ts`：按 12 组跑 `npm run dev`（非 TTY 脚本化 stdin：任务 → 人 `/run echo human-check` → 追问 → `/quit`） | 12 组全部完成，产出 12 条会话 |
| T20.3 | 表填完 + 一句结论 | 结论基于数据，不吹 |

### T22 文档收口（≈0.5d，最后做，🔄 进行中）

README/AGENTS/INDEX 只增量；INDEX 变更史 v1.7；新增本文件与 27 号。

---

## 4. 指标口径（CSV 列，固定）

```
session_id, workspace, model, start, end, duration_s, turns, tool_calls, tokens_in, tokens_out,
events, human_writes, human_submits, human_keys, takeovers, handbacks,
handback_total_ms, handback_median_ms, agent_recovery_total_ms, blocked, rewrites
```

- `takeovers` = floor `preempted` 次数；`handbacks` = floor `handback` 次数；
- `handback_*`：每个 preempt→其后第一个 handback 的时长；`agent_recovery_*`：每个 handback→其后第一个 agent `submit` 的时长；
- `blocked` / `rewrites` = guard 事件 `block` / `rewrite` 次数；
- `tool_calls` = 会话 JSONL 里 assistant 消息的 tool_use 总数（细分按工具名留在 metrics 的内存结果里）；
- `tokens_in/out`：仅 `--records` 时按录像里 `usage` 事件求和（近似，按文件归属不了会话时记空并打印说明）。

---

## 5. 不破坏的语义（接 M3 的 13 条之后）

14. `npm run check` **不修改** `sandbox/`：所有检查用临时目录或只读解析。
15. metrics 只读 `.harness/`，**不写**运行期数据（`--out` 除外）。
16. T20 的 12 组使用 `sandbox` + `sandbox:reset`，`sessions/` 与 `records/` 保留（这是数据来源）。

---

## 6. 文件预算

| 文件 | 动作 | 预算 |
|---|---|---|
| `src/harness/metrics.ts` | 新增 | ~150 |
| `scripts/metrics.ts` | 新增 | ~80 |
| `scripts/demo-check.ts` | 新增 | ~120 |
| `scripts/check-all.ts` | 新增 | ~60 |
| `scripts/eval-run.ts` | 新增 | ~150 |
| `test/harness/metrics.test.ts` | 新增 | ~70 |
| `docs/eval-cases.md` / `docs/testing/27-demo-checklist.md` | 新增 | 各 ~60 行 |
| 文档同步 | 改 | 10/17/INDEX/AGENTS/README/16 |

零新依赖。

---

## 7. 变更登记

| 日期 | 改了什么 | 谁 |
|---|---|---|
| 2026-11-03 | M4 立项：T18/T19/T20/T22；T21 砍；19 用离线方案；T20 12 组；手测由实现者自测 | 讨论后定稿 |
| 2026-11-03 | **T18/T19/T20 落地**：`npm run check` 全绿、`demo:check` 5/5、`metrics` 离线 CSV、`eval` 12/12（260 单测 / 25 文件）；T21 确认不做；T22 文档收口进行中（交接见 `29-m4-handoff.md`） | 实现 |
