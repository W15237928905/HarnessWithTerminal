# 25 · M3 交接摘要（压缩版）

> **历史快照（M3 验收，2026-11-03）**：本文保留当时的叙述与数字（256 条单测等），不随代码更新；
> 其中「M4 起点」一节已在 M4 执行，保留原计划备查。
> 当前状态见 [`29-m4-handoff.md`](29-m4-handoff.md) 与 [`AGENTS.md §2`](../../AGENTS.md)。
>
> 把「T14 → M3 手工验收」压成一页。细节看 `docs/handoff/22-m3-kickoff.md`（开工契约）、
> `docs/testing/24-m3-test-plan.md`（9 用例 + 缺陷 + 验收结论）、`docs/harness/23-record-replay.md`（回放详解）。
> 冻结标记：`git tag m3-accepted`。
>
> 本文只压缩 **M3**；M1 / M2 及之前的上下文保持原样（`docs/handoff/15`、`18`、`21`）。

---

## 0. 一句话

让 agent **记得住**（会话记忆 + `--resume`）、**聊得久**（确定性压缩）、**派得出去**（`task` 子代理）、
**断网也敢演**（录制回放）——四项都是最小版：**+4 个文件、+4 个 CLI 开关、+19 条单测**，没加任何依赖。

---

## 1. 交付（T14–T17）

| 任务 | 文件 | 关键决定 |
|---|---|---|
| **T14 会话记忆** | `harness/store.ts` | `<workspace>/.harness/sessions/<id>.jsonl`（**工作区级**，meta + 每轮完整 messages、append-only、保留 10 个）；`--resume [id\|latest]`；只恢复对话，终端新开 |
| **T15 压缩** | `harness/context.ts` | **确定性截断**（>60 → 最近 40），边界只落在「纯文本 user」，不拆 tool 对；只压喂模型的那份 |
| **T16 子代理** | `harness/subagent.ts` | `task` 工具**默认不注册**（`--subagents` 开）；独立 messages + 独立 `TerminalManager`；工具面 `read/write/edit/bash`（**不可递归**）；复用同一 Policy |
| **T17 录制回放** | `provider/recorder.ts` | 录 `ProviderEvent` 到 `.harness/records/<name>.jsonl`；`--replay` 不联网、不需要 key，**工具仍真执行** |

CLI：`--resume` / `--record` / `--replay` / `--subagents` / `--dir`（见 §3 的坑）。

---

## 2. 不可破坏的语义（M3 新增，接在 M2 的 7 条之后）

8. **落盘的永远是完整历史**；压缩只作用于「喂给模型」的那一份（`mergeTurnDelta` 保证）。
9. **会话文件 append-only**：不重写、不删行；坏行跳过、保留最近 10 个。
10. **`task` 默认不在工具面**：不加 `--subagents` 时 `/tools` 必须是 `5 + MCP 数`。
11. **子代理不可递归**，用完的终端在 `finally` 里 `killAll`。
12. **回放只替换模型**：`bash` / MCP 照常真执行（所以回放前要 reset 现场，且回放会真的产生副作用）。
13. **`sandbox:reset` 不删 `sessions/` 与 `records/`**（`git clean` 两个 `-e`）。

---

## 3. M3 新增的坑（编号 21–24，接 AGENTS §10）

| # | 坑 | 说明 |
|---|---|---|
| 21 | **npm 11 不转发自定义 flag** | `npm run dev -- --mode=x` 的 flag 不进 `argv`，只变成 `npm_config_mode` 环境变量；`index.ts` / `agent-demo.ts` 已兜底。新增开关别忘了 |
| 22 | **`--workspace` 是 npm 配置名** | 经 `npm run` 传会报 `No workspaces found`；统一用 **`--dir=`** |
| 23 | **回放有副作用** | 录像里的命令会真的跑；回放前先 reset（现在 reset 不删录像，D2 修复后流程才通） |
| 24 | **手测窗口期要冻结环境** | 并发跑 `sandbox:reset` / 写 sandbox 会让测试者看到**假阴性**（M3 的 H3 首次就因为一次并发 reset 误判）。手测时先确认没有别的进程在动 sandbox |

---

## 4. 质量数据

| 项 | 结果 |
|---|---|
| 单测 | **256 passed / 24 files**（M3 新增 19：store 6 / context 6 / subagent 4 / recorder 3） |
| 手工验收 | **9 / 9**（`docs/testing/24`），0 失败、0 跳过 |
| 发现并修复 | **2 个集成缺陷**：D1 压缩泄漏进落盘历史（`mergeTurnDelta` + 2 回归）、D2 reset 删录像（`git clean` 双 `-e`） |
| 回归 | `typecheck` 干净；`npm run term` → `detectedBy=osc`；`录 → reset → 回放` 全链路实测通过 |

---

## 5. 命令

```powershell
npm test                          # 256 expected
npm run dev -- --resume           # 续上次对话（同工作区）
npm run dev -- --record=demo      # 录制 → /quit → 断网 → --replay=demo
npm run dev -- --replay=demo      # 回放：模型不联网，工具真执行
npm run dev -- --subagents        # 打开 task 工具（/tools 变 12 个）
npm run dev -- --dir=E:\OTHER     # 换工作区（= 换一份记忆）
```

---

## 6. M4 起点（下一步）

排期见 `docs/handoff/10-roadmap.md §5`：

| # | 任务 | 说明 |
|---|---|---|
| T18 | 三剧本稳定化 | 把 17 号 runbook 的 A–E 五个剧本连跑三次不翻车 |
| T19 | 指标导出 | 干预次数 / 交接延迟 / 事件数 / token 数 → CSV（答辩图表用） |
| T20 | 案例走查 | 3 个任务 × 4 档模式的定性对照（不做受控实验） |
| T21 | attach 客户端（可选；后决定 ❌ 不做） | 另一窗口连同一终端；默认只读，`/take` 才能写 |
| T22 | 文档收口 | README/AGENTS/INDEX 一致性 |

> **实际结果（2026-11-03）**：T18–T20 ✅ 已完成；T21 ❌ 已决定不做；T22 文档收口进行中。
> 详见 [`29-m4-handoff.md`](29-m4-handoff.md) 与 [`10-roadmap.md §5`](10-roadmap.md)。

**M3 留下的两个观察**（可能变成论文素材）：

1. **压缩与落盘的边界**：机制（`compactMessages`）有单测，但「压缩后历史是否仍完整」只有集成测试能拦——
   D1 就是这么漏的。论文里可以作为「分层测试的必要性」的例子。
2. **回放的定位**：它不录终端、不录工具结果，因此**只解决「模型不联网」，不解决「系统不联网」**。
   答辩时要把这句话说清楚（技术前提是「工具真的有副作用、真的会执行」）。

---

## 7. 文件清单（M3 新增/改动）

```
src/harness/store.ts                 SessionStore（记忆读写 / latest / prune）
src/harness/context.ts               compactMessages + mergeTurnDelta（D1 修复）
src/harness/subagent.ts              makeTaskTool（独立 messages + 独立终端 + 策略复用）
src/harness/provider/recorder.ts     RecordingProvider / ReplayProvider
src/cli/repl.ts                      --resume / 压缩 / record / replay / subagents 接线
src/index.ts                         四个新开关（含 npm_config_* 兜底）；--dir
scripts/agent-demo.ts                --dir / --workspace 兼容 + npm_config 兜底
test/harness/{store,context,subagent,recorder}.test.ts   19 条
docs/handoff/22-m3-kickoff.md        开工契约
docs/harness/23-record-replay.md     回放详解（代码逐段）
docs/testing/24-m3-test-plan.md      9 用例 + D1/D2 + 验收结论
```
