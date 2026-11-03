# 21 · M2 交接摘要（压缩版）

> **历史快照（M2 验收，2026-11-03）**：本文保留当时的叙述与数字（237 条单测等），不随代码更新；
> 其中「M3 起点」一节已在 M3 完成，保留原计划备查。
> 当前状态见 [`29-m4-handoff.md`](29-m4-handoff.md) 与 [`AGENTS.md §2`](../../AGENTS.md)。
>
> 把「T10 → M2 手工验收」这段压成一页。要细节看 `docs/handoff/19-m2-kickoff.md`（开工契约）、
> `docs/testing/20-m2-test-plan.md`（14 用例 + 测试结论）、`docs/harness/06-tool-surface.md`（设计）。
> 冻结标记：`git tag m2-accepted`（= `f2e4004`）。
>
> 本文只压缩 **M2**。M1 及之前的上下文保持原样（见 `docs/handoff/15-m1-handoff.md`、
> `docs/handoff/18-pre-m1-context.md`）。

---

## 0. 一句话

M2 把 harness 从「五个固定工具」变成「**可扩展能力面**」，并且扩展出来的东西
**和内置工具受同一套权限管辖**：skill 是方法（不加工具）、MCP 是动态工具（手写 client）、
注册表是唯一组装点与唯一裁决点、env 是声明式重建。

---

## 1. 交付（T10–T13）

| 任务 | 产出 | 关键决定 |
|---|---|---|
| **T10 Skill** | `capability/skill.ts`（扫描 + frontmatter + `promptSection`）、`/skill`、3 个样例（run-tests / fix-bug / csv-summarize） | 目录即技能；`SKILL.md` 优先、顶层单 `.md` 回退；**资源由正文自述**，harness 不枚举；`allowed-tools` **只展示不强制**（决策 D5） |
| **T11 MCP client** | `capability/mcp.ts`（手写 stdio JSON-RPC）、`scripts/mcp-demo-server.mjs`（fixture，兼演示/测试）、`.harness/mcp.json`、`/mcp` | 只做 `tools`；工具名 `mcp__server__tool`；`trust` 默认 **false**；结果 flatten + 大结果落盘；子进程 env 用最小白名单 |
| **T12 注册表 + 权限** | `capability/registry.ts`、`policy.confirmTool`、`/tools`、3 条架构断言 | **唯一组装点 + 唯一裁决点**；权限用「包装 `ToolDef`」实现 → **`loop.ts` 一行未改**；`ask` 名单：share 问人 / 其余模式拦 / 无交互通道 fail-closed |
| **T13 env 模型** | `terminal/env.ts`（L0 快照/合并/指纹/profile）、manager 的 profile·setup·指纹·cwd 继承、`terminal create` 新参数 | `L0 ← L1 ← L2`；**不隐式继承运行时 env**；setup 以「人的身份」重放后立即 handback；指纹只哈希 PATH + 8 个标志变量的存在性 |

配套：`/skill` `/tools` `/mcp` 三个只读诊断命令；系统提示新增 skills 段与 MCP `instructions` 段。

---

## 2. 不可破坏的语义（M2 新增，改动前先看）

1. **`loop.ts` 一行不改**：动态工具面靠「每轮传入不同的 `tools` 数组」实现，权限在工具外包一层。
   想往 loop 里塞工具过滤/权限判断 → 说明设计跑偏了。
2. **核心工具面仍是 5 个**：MCP 工具是动态注册，不占名额；`/tools` 显示的 `N = 5 + MCP 数`。
3. **skill 没有任何权限副作用**：读 `SKILL.md` 不改变工具可见性（`allowed-tools` 只展示）。
4. **只有 `registry.ts` 能组装工具面**；其它模块不许自己拼 `ToolDef[]`（有架构测试守着）。
5. **MCP 子进程 env 不用 `{...process.env}`**：否则可能把 API key 交给第三方 server。
6. **base64 永不进上下文**：图片/音频只留占位；stderr 与非协议输出只进 `/mcp stderr`。
7. **`spec.env` 是完整环境**：`pty.ts` 不再叠 `process.env`（否则筛选白名单没意义）。

---

## 3. 质量数据

| 项 | 结果 |
|---|---|
| 单测 | **237 passed**（M2 新增：skill 17 / mcp 21 / registry 11 / env 21 / arch +3） |
| 架构断言 | 11 条（新增：组装点唯一、`mcp__` 前缀保留、capability 不依赖 cli 与 pty） |
| 手工验收 | **14 / 14**（`docs/testing/20`）；0 失败、0 跳过、无不稳定 |
| 产品缺陷 | **0**（测试中发现并修复 1 条 `terminal create` 返回值 cwd 竞态，+1 回归测试） |
| 文档修正 | 5 处（测试过程中同步修掉） |
| 回归 | `npm run term` → `detectedBy=osc`；M1 的 26 条行为未被破坏（C4 是护栏） |

---

## 4. 命令

```powershell
npm test                 # 237 expected
npx tsc -p tsconfig.json --noEmit
npm run term             # detectedBy=osc
npm run dev              # /skill /tools /mcp /term /screen /run /take /mode
npm run agent -- "…"     # 一次性任务（MCP 的 ask 名单在非交互环境一律拦）
npm run sandbox:reset
```

**演示**：`docs/demo/17-runbook.md` 剧本 D（四幕：skill / MCP / 权限 / env）。

---

## 5. M2 新增的坑（都踩过）

| # | 坑 | 现象 / 处理 |
|---|---|---|
| 17 | **`mcp__` 前缀是保留的** | 内置工具不许以 `mcp__` 开头；MCP 工具名由 `makeToolName()` 统一生成，别处出现字面量会被架构测试拦下 |
| 18 | **`trust` 默认 false** | 新写的 server 没写 `"trust": true` 就会显示 `failed · 未声明 trust`，不是连接失败 |
| 19 | **Windows 上 `.cmd` 不能直接 spawn** | `resolveLaunch` 会走 `cmd.exe /d /s /c`；配置里 `command:"node"` 最稳（自动用 `process.execPath`） |
| 20 | **`/term` 不显示 `via=`** | `detectedBy` 只在 `terminal` 工具的 `list` 返回值里 |
| 21 | **CLI 只显示工具结果前若干行** | 长结果（MCP 大输出）的「已截断」提示被折叠；判定靠模型复述日志路径 + `read` |
| 22 | **`.harness/` 的 gitignore 已改成 `/.harness/`** | 否则 `sandbox/.harness/{skills,mcp.json,env.json}` 提交不上、`sandbox:reset` 也复位不了；日志仍被 `sandbox/.harness/logs/` 忽略 |
| 23 | **模型会「帮你收尾」** | 让它跑长驻进程时它会自己 `ctrl+c`；要接管演示就明确说「不要动它」 |

---

## 6. M3 起点（下一步）——**已完成（2026-11-03，最小版）**

落地见 `docs/handoff/22-m3-kickoff.md`（开工契约）与 `docs/harness/23-record-replay.md`（录制回放详解）。
本节的四个任务已全部实现：T14 store / T15 context / T16 subagent / T17 recorder。

| # | 任务 | 说明 |
|---|---|---|
| T14 | 会话持久化 + `--resume` | append-only JSONL（meta + 每轮完整 messages）；`--resume` 能续上；这是 M3 的地基。**已定**：记忆存 `<workspace>/.harness/sessions/`（工作区级 → 不同工作区是不同会话），`sandbox:reset` 已排除该目录 |
| T15 | 上下文压缩（最小版） | 确定性截断（>60 → 最近 40，不调模型，无摘要/熔断） |
| T16 | 子代理 + `task` 工具（默认关闭） | 独立 context + 独立 PTY；不递归 |
| T17 | 录制回放 | 录 `ProviderEvent` JSONL，答辩断网兜底 |

**M2 留下的三个观察**（可能变成 M3 需求）：

1. **人的动作没有回流进上下文**（C4 实测）——M1 做了「事件流记录」，没做「语义化回流」。这是论文里 G2 空白的现场证据，也是 M3 最值得做的一项。
2. **`terminal create` 的 cwd 竞态已修**（记住创建时的 cwd），但同类问题可能出现：凡是「回读异步上报值」的返回值都要警惕。
3. **模型对模式的解释可能与设计语义不符**（C3：把 delegate 说成「问了没人应」）。系统提示可考虑加一句模式语义，属体验优化。

---

## 7. 文件清单（M2 新增/改动）

```
src/harness/capability/
├── types.ts        SkillInfo / McpServerConfig / McpStatus / CapabilityTool
├── skill.ts        SkillRegistry（目录扫描、frontmatter、promptSection）
├── mcp.ts          McpClient + McpManager（stdio JSON-RPC、超时、崩溃摘除、结果 flatten）
└── registry.ts     CapabilityRegistry（唯一组装点 + 唯一裁决点）

src/terminal/env.ts          L0 快照 / mergeEnv / envFingerprint / loadEnvFile / composeEnv
src/harness/policy.ts        + confirmTool()（非终端工具的确认通道）
src/harness/tools.ts         terminal create 支持 profile/setup/env；返回 env_fingerprint
src/harness/loop.ts          buildSystemPrompt 支持 skillsText / mcpText（仅此改动）
src/cli/repl.ts              组装 registry；/skill /tools /mcp；启动打印 MCP 状态
scripts/mcp-demo-server.mjs  本地 fixture MCP server（6 工具，含 sleep/crash 测故障）
sandbox/.harness/            skills/{run-tests,fix-bug,csv-summarize} + mcp.json + env.json
test/capability/*.ts         49 条（skill 17 / mcp 21 / registry 11）
test/terminal/env.test.ts    21 条（含真 PTY）
```
