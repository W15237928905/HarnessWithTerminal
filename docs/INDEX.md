# Docs 索引 · 设计总览（v1.1）

> **如果你只想读一份文档，读这份。**
> 它把 `docs/00`–`docs/08` 的结论收敛成一页，并标明每份文档「谁说了算」、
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

---

## 4. 终端模型（`08` 的四问四答）

| 问题 | 结论 |
|---|---|
| 一个还是多个终端 | **默认一个 + 按需新建**。默认会话常驻（cwd/env 跨调用保持），需要隔离时 `terminal create` |
| 终端是子进程吗 | **不是**。PTY 是内核通道，shell 才是子进程，对外是「会话对象」 |
| 对话与终端会不会混 | **不会**，靠两条：模态互斥（chat / attach）+ 对话流里永不出现原始 ANSI |
| 要不要两个窗口 | 单窗口为主；`attach` 客户端做可选第二窗口（P5） |

**人的角色：轻度使用者。** Agent 是终端的主要使用者（大量执行命令），人只做三件事：
**看**（`/screen`、`/attach`）、**敲一条**（`/take` 后输入）、**Ctrl+C**。
所以：控制权默认在 AGENT；人的介入是「干预」，必须足够便宜。

---

## 5. 文档地图（谁说了算）

| 文档 | 一句话 | 权威范围 | 状态 |
|---|---|---|---|
| [00 选题论证](00-thesis-architecture.md) | 为什么做、L0–L4 可观察性分级、四档协作模式、风险 | 论文 1/2 章、答辩 | ✅ 有效（工具数见 06） |
| [01 需求溯源](01-requirement-origin.md) | 需求从哪来（一次 ChatGPT 讨论的提炼） | 论文「研究动机」 | ✅ 有效 |
| [02 实现计划](02-implementation-plan.md) | 依赖清单、模块预算、16 周里程碑 | 排期与工作量口径 | ⚠️ **部分过期**，见 §6 |
| [03 终端分层](03-terminal-layering.md) | VS Code 五层拆解、复用清单、OSC 633 详解 | 动终端层前必读 | ✅ 有效 |
| [04 CLI 交互规格](04-cli-ux-spec.md) | 命令表、两种输入模态、四档模式、M1 验收 | 做 CLI 前必读 | ✅ 有效（多终端命令待补） |
| [05 项目结构](05-project-structure.md) | 两部分边界、机制/策略分离、接口契约 | 动目录/接口前 | ✅ 有效 |
| [06 工具面](06-tool-surface.md) | 五个工具的取舍、`bash` 与 `terminal` 为何分开 | 想加工具前 | ✅ 有效 |
| [07 API 与技术栈](07-api-and-stack.md) | Messages vs Responses、Provider 契约、三层归一 | 动 provider 前 | ✅ 有效 |
| [08 终端模型](08-terminal-model.md) | 多终端、进程形态、显示模态、attach | 动 terminal/CLI 前 | ✅ 有效 |
| [AGENTS.md](../AGENTS.md) | 接手须知：状态表、陷阱、任务、DoD | 任何接手者第一份 | ✅ 有效 |
| [09 终端原理速查](09-terminal-primer.md) | PTY/行规程/ConPTY、Ctrl+C 语义、提案自查 8 问 | 听到终端建议时 | ✅ 有效 |
| [10 剩余工作清单](10-roadmap.md) | **到答辩为止的全部任务**：M1–M5、依赖、估时、砍功能预案 | 排期 / 交接 | ✅ 有效 |
| [11 环境变量模型](11-env-model.md) | L0–L3、为什么不继承运行时 env、`setup` 重放、安全 | 动 env / 新建终端前 | ✅ 有效 |

**建议阅读顺序**：AGENTS → 本文件 → 05 §0–2（契约）→ 03（终端怎么分层）→ 08（终端怎么建模）→ 04（UI 怎么做）。

---

## 6. 已知的「文档漂移」（别被旧数字误导）

| 位置 | 旧说法 | 以谁为准 |
|---|---|---|
| `02` 全文 | 目录树写 `src/broker/`、`src/agent/`、`src/ui/`；P2 写「TUI 分栏」 | **`05` + `AGENTS §6`**：`src/terminal` / `src/harness` / `src/cli`；UI 只有 CLI。`02` 顶部已加过期横幅 |
| `02` P1/P2 描述 | 「terminal 四工具」 | **`06`（五工具）+ `04`（CLI 接管）** |
| `00 §4.2` | 「Agent 侧只暴露 4 个终端工具（term.send/submit/read/snapshot）」 | **`00` 已就地更新**：5 个工具，`bash` 执行 / `terminal` 生命周期 |
| `00 §6` 周计划 | TUI、`term.send/submit/read` | **已就地改为 CLI 与 `bash`** |
| `05 §2` 契约 | 只有 `TerminalSession` | **`05 §2.2`**：`TerminalManager` + `TerminalSession` |
| 环境变量 | 各处未系统说明 | **`11-env-model.md`**（L0–L3、不继承运行时 env、`setup` 重放） |
| 多终端命令 | `04` 命令表只覆盖单终端 | **`04 §3.2b`**：`/term`、`/attach`、`/popout`(P5) |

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

---

## 8. 已经过实测的事实（别当假设，也别重复验）

| 事实 | 证据 |
|---|---|
| `node-pty@1.1.0` 在 Windows 免编译可用 | 自带 `win32-x64` prebuilds；ConPTY 实测 |
| `@xterm/headless` 能还原真实 PTY 输出 | 中文/ANSI/清屏/备用屏单测 |
| VS Code 的 `shellIntegration.ps1` 可脱离 VS Code 使用 | `npm run term` → `detectedBy=osc`、`exit_code` 有值 |
| DeepSeek 的 `/anthropic/v1/messages` 四项齐全 | `probe` 4/4：连通/流式/tool_use/回填 |
| 端到端：模型在共享 PTY 里执行、可多终端 | `npm run agent` 实测（含 create/list/kill） |
| 单测 68 个全绿 | `npm test` |

---

## 9. 现在到哪了

进度、下一步任务与验收标准，唯一权威在 **[AGENTS.md §2 / §12](../AGENTS.md)**；
**到答辩为止的完整清单在 [10-roadmap.md](10-roadmap.md)**。
当前一句话：终端层与 Harness 层跑通，**缺 floor（控制权）、events（事件流）、CLI（接管）**。

---

## 10. 论文里最能用的三样东西

1. **L0–L4 可观察性分级**（`00 §1.4`）——把「创新」变成可判定等级 + 横评表。
2. **机制/策略分离 + 两部分划分**（`05`）——架构章的主线。
3. **OSC 633 在字节流上解析而非依赖 buffer 位置**（`03 §4.4`）——对抗 ConPTY 重排的技术点。
