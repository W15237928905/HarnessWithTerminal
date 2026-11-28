# Docs 索引 · 设计总览（v1.12）

> **如果你只想读一份文档，读这份。**
> 它把 `docs/overview` + `docs/architecture` 的结论收敛成一页，并标明每份文档「谁说了算」、
> 哪些数字已经过期。接手项目请再看 [../AGENTS.md](../AGENTS.md)。

---

## 1. 一句话

> 一个最小 Agent Harness。它的 `bash` 工具不是「spawn 子进程」，而是**写入一个由人和 Agent
> 共用、可由 Agent 自行创建与销毁的终端资源**；人随时能看、能敲一条、能 Ctrl+C 接管。

创新点不在「工具多」，而在两条：
1. **终端的执行基底是共享 PTY**（不是一次性子进程）；
2. **终端是资源**（`TerminalManager` 管生命周期），Agent 与人都是它的使用者。

---

## 2. 架构三层（依赖单向）

```
cli/  ──────────►  terminal/  （唯一接触 PTY 的地方）
  └────────────►  harness/   ──► terminal/（只经 index.ts）
```

| 层 | 职责 | 硬约束 |
|---|---|---|
| `terminal/` | PTY、屏幕模型、OSC 解析、状态机、会话、**管理器** | **不认识 LLM / message / token** |
| `harness/` | loop、provider、5 个工具、上下文 | **拿不到 PTY 句柄，也拿不到 pid** |
| `cli/` | 读行、接管、渲染 | 唯一允许读 `process.stdin` 的层 |

> 两部分边界、接口契约与 ARCH 测试的权威是 [05 项目结构](architecture/05-project-structure.md)；本节只放结论。

---

## 3. 五个工具（最终版）

| 工具 | 职责 | 备注 |
|---|---|---|
| `read` | 读文件（行号 / offset / limit） | |
| `write` | 整文件覆盖 | |
| `edit` | 唯一匹配的字符串替换 | |
| `bash` | **执行**：在指定终端键入一行并等待 | 带 `terminal` 参数：省略=默认，`"new"`=新建，id/name=指定 |
| `terminal` | **生命周期**：create / list / read / keys / kill | 执行与生命周期分开，避免参数形状含糊 |

> 为什么是 5 个而不是 4 个：`08` 的结论——终端从单例变成资源集合后，「销毁终端」必须有语义。
> 每个工具的取舍与边界详见 [06 工具面](harness/06-tool-surface.md)；`bash` 与 `terminal` 的分工见 [08 终端模型](architecture/08-terminal-model.md)。

---

## 4. 终端模型（`08` 的四问四答）

| 问题 | 结论 |
|---|---|
| 一个还是多个终端 | **默认一个 + 按需新建**。默认会话常驻（cwd/env 跨调用保持），需要隔离时 `terminal create` |
| 终端是子进程吗 | **不是**。PTY 是内核通道，shell 才是子进程，对外是「会话对象」 |
| 对话与终端会不会混 | **不会**，靠两条：模态互斥（chat / attach）+ 对话流里永不出现原始 ANSI |
| 要不要两个窗口 | 单窗口为主；~~`attach` 客户端做可选第二窗口（P5）~~ **T21 已砍**（成本高且破坏「一个 TTY 一个 stdin」的可验证性）；第二视角用 `/screen` + `--events` + `--record`（见 `handoff/10-roadmap.md §5`） |

**人的角色：轻度使用者。** Agent 是终端的主要使用者（大量执行命令），人只做三件事：
**看**（`/screen`）、**敲一条**（`/take` 后输入）、**Ctrl+C**。
所以：控制权默认在 AGENT；人的介入是「干预」，必须足够便宜。

---

## 5. 文档地图（谁说了算）

> 目录按**功能**分文件夹，文件名保留原始编号：
>
> ```
> docs/
> ├── INDEX.md                  ← 本页（总索引）
> ├── overview/                 选题 / 需求（00–01）
> ├── architecture/             终端与工程架构（03·05·08·09·11）
> ├── harness/                  工具面 / API / 录制回放 / 工具供给（06·07·23·28）
> ├── usage/                    CLI 规格与使用手册（04·12）
> ├── testing/                  验收总表 / 缺陷 / 验证命令（14·16·30）
> ├── demo/                     演示手册（17）
> ├── handoff/                  路线图 / M4 交接 / 改进 / 设计依据（10·18·29·31·32）
> ├── thesis-outline.md         论文大纲（M5-T23）
> ├── eval-cases.md             12 组案例（注意两批数据）
> └── conversation_export.txt   原始需求讨论（只读）
> ```

| 文档 | 一句话 | 权威范围 | 状态 |
|---|---|---|---|
| [00 选题论证](overview/00-thesis-architecture.md) | 为什么做、L0–L4 可观察性分级、四档协作模式、风险 | 论文 1/2 章、答辩 | ✅ 有效（状态数字以 AGENTS 为准） |
| [01 需求溯源](overview/01-requirement-origin.md) | 需求从哪来（一次 ChatGPT 讨论的提炼） | 论文「研究动机」 | ✅ 有效 |
| [03 终端分层](architecture/03-terminal-layering.md) | VS Code 五层拆解、复用清单、OSC 633 详解 | 动终端层前必读 | ✅ 有效 |
| [04 CLI 交互规格](usage/04-cli-ux-spec.md) | 命令表、两种输入模态、四档模式、键位 | 做 CLI 前必读 | ✅ 有效 |
| [05 项目结构](architecture/05-project-structure.md) | 两部分边界、机制/策略分离、接口契约 | 动目录/接口前 | ✅ 有效 |
| [06 工具面](harness/06-tool-surface.md) | 五个工具的取舍、`bash` 与 `terminal` 为何分开 | 想加工具前 | ✅ 有效（§8 已按 `terminal keys` 修正） |
| [07 API 与技术栈](harness/07-api-and-stack.md) | Messages vs Responses、Provider 契约、三层归一 | 动 provider 前 | ✅ 有效 |
| [08 终端模型](architecture/08-terminal-model.md) | 多终端、进程形态、显示模态 | 动 terminal/CLI 前 | ✅ 有效（attach 已砍） |
| [AGENTS.md](../AGENTS.md) | 接手须知：状态表、陷阱、任务、DoD | 任何接手者第一份 | ✅ 有效 |
| [09 终端原理速查](architecture/09-terminal-primer.md) | PTY/行规程/ConPTY、Ctrl+C 语义、提案自查 8 问 | 听到终端建议时 | ✅ 有效 |
| [10 路线图](handoff/10-roadmap.md) | **当前路线图**：仓库改进 P0/P1 + M5 论文任务 | 排期 / 交接 | ✅ 有效 |
| [11 环境变量模型](architecture/11-env-model.md) | L0–L3、为什么不继承运行时 env、`setup` 重放、安全 | 动 env / 新建终端前 | ✅ 有效 |
| [12 使用手册](usage/12-usage.md) | 怎么启动/说话/接管/切模式；四模式对比；剧本；排错 | 自己用或给别人演示 | ✅ 有效 |
| [脚本参数速查](脚本参数速查.md) | 所有 npm scripts、参数、默认值、覆盖范围 | 查命令 / 改脚本 | ✅ 有效 |
| [14 缺陷与修复总结](testing/14-fixes-summary.md) | 10 个 M1 缺陷的根因/修复/回归、过程教训、复测清单 | 答辩 / 交接 | ✅ 历史证据 |
| [16 验证命令说明](testing/16-verification.md) | **一键 + 三条基础命令**：`npm run check` / typecheck / 单测 / sandbox 基线 | 验收 / 改动后自查 | ✅ 有效 |
| [17 演示手册](demo/17-runbook.md) | 五个剧本、5 个 marker、成功判据、常见意外 | 演示 / 答辩 | ✅ 有效 |
| [18 M1 之前的上下文（还原版）](handoff/18-pre-m1-context.md) | 2026-10-30 的决策原话与出处（L0–L4、四档、工具面、env） | 写「设计依据」时 | ✅ 历史证据（原稿已删） |
| [23 录制回放详解](harness/23-record-replay.md) | 目的、数据格式、代码逐段读法、取舍、限制、30 秒讲法 | 改 recorder / 断网演示 | ✅ 有效 |
| [案例走查](eval-cases.md) | 3 任务 × 4 模式 = 12 组协议、第一批结果、已知偏差 | 写评估 / 复跑 | ⚠️ 注意两批数据（§6） |
| [28 工具供给与管控](harness/28-tool-pipeline.md) | 工具全链路（带行号）；模式只管 bash；工具级权限方向 | 答辩「工具怎么给」 | ✅ 有效 |
| [29 M4 交接摘要](handoff/29-m4-handoff.md) | M4 交付/决策/质量数据/已知边界 | 接手 / 理解边界 | ✅ 有效 |
| [30 验收与里程碑总表](testing/30-acceptance-history.md) | **M1–M4 验收**：用例数、缺陷、tag、M4 记录、两批 eval 数据 | 验收 / 答辩自查 | ✅ 有效 |
| [31 Codex 交接原文](31-codex-handoff.txt) | 2026-11-28 的改进建议输入（原始材料） | 追溯来源 | ✅ 输入材料 |
| [32 仓库改进清单](handoff/32-repo-improvements.md) | **P0 竞态/事件归因、P1 MCP/cwd、G2 设计** | 决定改什么 | ✅ 当前优先 |
| [M5 论文大纲](thesis-outline.md) | 8 章 + 17 图 + 16 表 + 主张-证据矩阵 + 写作顺序 | 写论文 / 出 PPT | ✅ 有效 |

**建议阅读顺序**：AGENTS → 本文件 → 05 §0–2（契约）→ 03（终端怎么分层）→ 08（终端怎么建模）→ 04（UI 怎么做）。

---

## 6. 已知的「文档漂移」（别被旧数字误导）

| 位置 | 旧说法 | 以谁为准 |
|---|---|---|
| 已删除的 `02/13/15/19/20/21/22/24/25/26/27` | 旧计划、开工契约、里程碑交接、手工测试脚本 | 结论见 [`30`](testing/30-acceptance-history.md)、M4 见 [`29`](handoff/29-m4-handoff.md)、改进见 [`32`](handoff/32-repo-improvements.md)；原文在 git history |
| 旧数字「260 单测 / 20 条 guard」 | 2026-11 各阶段快照 | **280 / 27 文件；21 条 guard（6/12/3）**；以 `AGENTS §2` / `16` 为准 |
| `propose` 旧剧本 | 「危险命令被 guard 先拦、不预填」 | **会预填**：`policy.beforeSubmit` 先判模式；见 [`17 C`](demo/17-runbook.md) |
| `eval-cases` 结果表 | handback 723–791、recovery 全 0 | **第一批**；当前 `.harness/eval` 是第二批（749–803、3 组 recovery 非 0），见 [`30 §4.1`](testing/30-acceptance-history.md) |
| `18 §7` | 逐字原稿 / DSH session 可查 | 原稿已被 `1a8dcac` 删除、session 不在本机；以 [`18`](handoff/18-pre-m1-context.md) 正文为准 |
| `06 §8` | 「不能发控制键」 | 已改：`bash` 不能内联；`terminal({action:'keys'})` 可发 `ctrl+c` 等 |
| `09 §5` | 工作区 = `process.cwd()` | 默认 `./sandbox`（缺失自动创建），`--dir` 可改 |
| `05 §2` 契约 | 只有 `TerminalSession` | **`05 §2.2`**：`TerminalManager` + `TerminalSession` |
| 多终端 / 第二窗口 | `/attach` 曾列为 P5 | **`04 §3.2b`：`/term`；attach 客户端 T21 已砍**，第二视角用 `/screen` + `--events` + `--record` |

> 处理原则：**新增结论写进对应文档，并在本表登记**；不要四处复制同一段话。

---

## 7. 变更历史（每次讨论改了什么）

| 版本 | 触发 | 改动 |
|---|---|---|
| v0.1 | 初版 | 选题论证、架构初稿、16 周计划 |
| v0.2 | 「本科不要求突破性创新」 | 砍掉受控实验；目标改为「工程完成度 + 一个能讲清的设计主张」 |
| v0.3 | 发现 `pi-interactive-shell` 已实现「可观察可接管」 | 空白重定义（G1 对等 / G2 语义回流 / G3 提交前编辑），提出 **L0–L4 分级** |
| v1.0 | 「只用 CLI」 | 去掉 Ink/React，依赖 8→5，UI 从 1,140 行降到 630 行 |
| v1.0 | 「相信模型，不过度设计」 | 工具从 9 个砍到 4 个；Skill 不设工具（用 `read`） |
| v1.1 | 「终端必须与 Agent 解耦，终端管理是工具」 | 单例 → `TerminalManager`；工具 4→5；显示定为模态互斥 |
| v1.1 | 「Agent 是终端主要使用者」 | 控制权默认 AGENT；人的介入收敛为「看 / 敲一条 / Ctrl+C」 |
| v1.2 | 「接管提示不占屏幕行」 | 提示移窗口标题 + 光标对齐 PTY；修掉退格跳行/虚影（缺陷 #9/#10） |
| v1.2 | 「M1 验收」 | 手工 26 用例全过、10 缺陷修复、3 项回归通过；新增 `docs/12`/`13`/`14` 与 `sandbox/` |
| v1.2 | 「术语澄清」 | `Ctrl+C` = 给终端发 SIGINT；清输入行用 `Ctrl+U`；接管中按键产生 `write` 事件而非 `submit` |
| v1.2 | 「T9 自动化收口」 | 架构不变量 8 条 + 三剧本 e2e 4 条进 `npm test`（共 164）；手工只留真 TTY 项 |
| v1.3 | 「文档按功能分文件夹」 | docs 拆成 overview/architecture/harness/usage/testing/demo/handoff；合并重复的缺陷章节 |
| v1.4 | 「M2 能力扩展」 | Skill（目录即技能、零新工具）+ MCP client（手写 stdio JSON-RPC）+ 能力注册表（单一组装/裁决）+ env 模型（L0–L2/指纹/setup）；权限逻辑不进 `loop` |
| v1.4 | 「M2 手工验收」 | 14 用例全过（`docs/testing/20`）；产品缺陷 0；修 1 条 `terminal create` cwd 竞态；单测 236→237 |
| v1.5 | 「会话记忆放哪」 | **工作区级** `<workspace>/.harness/sessions/`（不同工作区=不同会话）；`sandbox:reset` 保留它 |
| v1.5 | 「M3 最小版」 | 持久化/压缩/子代理/录制回放四项最小实现（+4 文件、+4 CLI 开关、+17 单测，共 254）；新增「npm 11 不转发自定义 flag」等 4 个坑 |
| v1.6 | 「M3 手工验收」 | 9/9 通过（`docs/testing/24`）；挖出并修复 2 个集成缺陷：D1 压缩泄漏进落盘（`mergeTurnDelta`）、D2 reset 删录像（双 `-e`）；单测 254→256；tag `m3-accepted` |
| v1.6 | 「命令行参数坑」 | npm 11 吞自定义 flag（读 `npm_config_*` 兜底）；`--workspace` 是 npm 配置名 → 统一 `--dir`（后已删除）；手测窗口期要冻结环境（并发出 reset 会造假阴性） |
| v1.7 | 「M4 交付层」 | T18 `npm run check` / `npm run demo:check`（5 marker）；T19 离线指标 `npm run metrics` + CSV；T20 `npm run eval` 12 组；T21 attach 砍；单测 256→260 |
| v1.8 | 「T22 文档收口」 | 三份入口文档去重 + 删过期：AGENTS 补 11 号 env 与 29 号交接、入口基线统一 260/25；README 目录树与平台坑改为指针、补 M4 状态；本页接 29、修 attach 残留承诺、漂移表与变更史登记；三处 16 号标签同步为「一键 + 三条基础」 |
| v1.9 | 「M4 验收发现」 | 修复 E3 边界：`terminal create` 的 `cwd` 越界从「可执行」改为**拒绝**（+1 回归，单测 260→261）；eval 识别无效样本；run-tests 技能命令修正；G2 边界写入三处入口文档 |
| v1.10 | 「M4 验收完成」 | 30 号记录表 11 项：A1/A2/B1/C1/E1/E3/F1/F2 通过、D1 跳过（用户选择）、B2/E2 可选跳过；单测 261；tag m4-accepted |
| v1.11 | 「M5 复核 terminal」 | 显式 `setup` 参数生效（+1 回归）；撤销 E3 的 `terminal create` cwd 校验；文档口径同步，单测仍 261 |
| v1.12 | 「文档整理 + Codex 复核」 | 删 11 份已完成里程碑的过程文档（02/13/15/19/20/21/22/24/25/26/27），合并为 `30` 验收总表；`27` 并入 `17`；新增 `31`（原始交接）与 `32`（改进清单）；修正 propose 剧本、260→261、20→21 条、tag/M5 状态、`cd` 规则；`18` 原稿链接标注失效 |
| v1.13 | 「P0/P1 终态修复」 | `submit` 异步抢占竞态（lease id 复核）、`keys(src)` 归因、独立 `interrupt` 事件、`terminal read` 加 `cwd`；metrics 新增 `human_interrupts`；单测 261→266 |
| v1.14 | 「G2 v1 人工介入通知」 | per-terminal `InterventionTracker`：human handback / keys / interrupt 记版本；`runTurn` prompt 前缀中性通知；`appendTurn` 成功后才确认；closed terminal 保留 pending 并明确关闭；单测 266→277 / 27 文件 |
| v1.15 | 「G2 v1 收尾」 | handback 按明确 reason 白名单归因；补齐 closed 晚到 handback、`appendTurn` 失败重试、terminal close 集成测试；`check-all` 改为直连本地 node 入口；单测 277→280 |

---

## 8. 已经过实测的事实（别当假设，也别重复验）

| 事实 | 证据 |
|---|---|
| `node-pty@1.1.0` 在 Windows 免编译可用 | 自带 `win32-x64` prebuilds；ConPTY 实测 |
| `@xterm/headless` 能还原真实 PTY 输出 | 中文/ANSI/清屏/备用屏单测 |
| VS Code 的 `shellIntegration.ps1` 可脱离 VS Code 使用 | `npm run term` → `detectedBy=osc`、`exit_code` 有值 |
| DeepSeek 的 `/anthropic/v1/messages` 四项齐全 | `probe` 4/4：连通/流式/tool_use/回填 |
| 端到端：模型在共享 PTY 里执行、可多终端 | `npm run agent` 实测（含 create/list/kill、skill、MCP 工具与拦截） |
| 单测 280 个全绿 | `npm test`（27 个测试文件） |
| 交付层可反复演 | `npm run check` 全绿、`npm run demo:check` PASS 5/5、`npm run eval` 12/12（两批数据见 `30 §4.1`） |

---

## 9. 现在到哪了

进度、下一步任务与验收标准，唯一权威在 **[AGENTS.md §2 / §12](../AGENTS.md)**；
**到答辩为止的完整清单在 [10-roadmap.md](handoff/10-roadmap.md)**（M4 交接见
[29-m4-handoff.md](handoff/29-m4-handoff.md)）。

- **M1 已完成并冻结**（tag `m1-accepted`，26/26 用例；当时 164 单测）；
- **M2 已验收**（14/14 用例 + tag `m2-accepted`；当时 237 单测）；
- **M3 已验收**（9/9 用例 + tag `m3-accepted`，修 D1/D2；当时 256 单测）；
- **M4 交付层**：T18–T20 已完成（`npm run check` / `demo:check` / `metrics` / `eval`，当前 **280 单测 / 27 文件**），
  **T21 attach 已砍**，**T22 完成、tag `m4-accepted`（D1 跳过）**；
- **G2 v1 已实现**：human handback / keys / interrupt → per-terminal version；下一次 `runTurn` prompt 带中性通知，
  模型自己 `terminal read`。**仍不支持中途接管/实时注入**；完整语义注入仍是未来工作（见 [`32`](handoff/32-repo-improvements.md)）；
- **当前优先：仓库改进**（P0 竞态 / `keys` 归因 / `interrupt` 事件；P1 MCP/cwd），见 [`32`](handoff/32-repo-improvements.md)；
- **M5**：T23 论文大纲完成；T24–T26 待做（[thesis-outline.md](thesis-outline.md)）。

---

## 10. 论文里最能用的三样东西

1. **L0–L4 可观察性分级**（`00 §1.4`）——把「创新」变成可判定等级 + 横评表。
2. **机制/策略分离 + 两部分划分**（`05`）——架构章的主线。
3. **OSC 633 在字节流上解析而非依赖 buffer 位置**（`03 §4.4`）——对抗 ConPTY 重排的技术点。
