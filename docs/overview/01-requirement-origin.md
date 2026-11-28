# 01 · 需求溯源（提炼自 2026-10 的一次 ChatGPT 讨论）

> 原文：`docs/conversation_export.txt`（2,798 行，由你从 ChatGPT 分享页导出）
> 原始链接 `https://chatgpt.com/share/6ae4049f-...` 在写作时**网络层不可达**（TLS 握手失败），因此以导出文件为准，不依赖链接。
> 本文是提炼版，用于论文「1.1 研究动机」与答辩开场，**不替代原文**。
> 需求如何落成系统，见 [00](00-thesis-architecture.md)（论证与分级）、[10](../handoff/10-roadmap.md)（当前路线图）、[05](../architecture/05-project-structure.md)（契约）；本文只负责「出处」。

---

## 1. 真实动机：不是「想看终端」，是「不放心」

对话的第一句话是你给的原话：

> 「说实话，我对 AI 的使用并不完全放心。当我使用 Claude Code 这些工具时，有时我想看一看这些 AI 工具执行了哪些操作，但是我并不能看见 AI 使用的终端。」

抽象之后是：

> **Agent 的执行过程对用户是黑箱；用户需要的是 process transparency，而不只是结果正确。**

对话里自己给出的升级版判断也很关键：

> Sandbox 是第一道防线，Terminal visibility 是第二道，Human takeover 是第三道。

也就是说：**可见性 ≠ 安全**，但可见性是可接管性的前提。这句可以直接进论文。

## 2. 需求被收敛成 5 条

| # | 需求 | 对话中的原话/例证 |
|---|---|---|
| ① | AI 可自主执行 | 不用每行都人手动复制 |
| ② | 看到真实执行过程 | 不是「AI：我运行了 npm test，测试通过」，而是 `$ npm test` 的完整输出 |
| ③ | 可介入 | 卡在 `Enter password:` 能自己输；`Are you sure? [y/N]` 能按 y；发现要 `rm -rf` 能 Ctrl+C |
| ④ | **AI 与人操作同一个执行环境** | 不是「AI 的 terminal + 你的 terminal」两个互不相关的 shell，而是 `真实 PTY ← {AI, 你}` |
| ⑤ | 有权限边界 | `git status` 自动 / `curl` 询问 / `rm` 询问 / `sudo` 强制询问 / SSH key 禁止 |

第 ④ 条是整个课题的种子。

## 3. 对话自己识别出的核心技术问题

> 「真正的问题不是 attach terminal，而是**谁拥有 stdin**。」
> 「需要设计 AI mode / Human takeover / Shared mode / Read-only observer，而不是简单地 attach terminal。」

**这四态也是本课题 §2.3「四档协作模式」的来源。**
明确记录：它来自你的前期探索，不是本课题的新发明；本课题负责把它**形式化（floor 状态机）+ 落地实现 + 分级评测**。写论文时必须这样交代，否则是学术不端。

## 4. 对话里已经查到的现成方案（必须承认的前作）

| 方案 | 已经做到什么 |
|---|---|
| **VS Code Copilot / Agent** | Terminal 是宿主基础设施；agent 通过内置 terminal tool 在集成终端里执行；输出可进 chat，人可打开终端并输入 |
| **pi-interactive-shell**（npm 0.18.0，52 个版本） | **真实 PTY overlay**；agent 控制子进程，人实时看、随时接管；四种 supervision 模式 |
| **pi-persistent-term**（0.5.0） | 常驻 PTY 面板，cwd / 虚拟环境 / 环境变量保留 |
| **pi-unified-exec**（0.13.1） | Codex 风格 `unified_exec`：长驻 shell + `write_stdin` 轮询（Ctrl-C、方向键、REPL、ssh、dev server） |
| **Claude Code / Codex + tmux** | 外部 workaround：观察 agent 所在终端并可接管 |

> 以上除 tmux 外都在 npm 上核实过确实存在（见 §5 对结论的修正）。

## 5. 对话结论的「过期点」——这条最重要

对话结论是：

> 「理想架构 = Permission → PTY → {AI, 人}」，并倾向于认为「只有 VS Code 能做到」。

**这个判断现在已经不成立。** 我核实后确认：

- `pi-interactive-shell@0.18.0` 的 README 首页就写着：*"lets Pi autonomously run interactive CLIs in an observable TUI overlay. Pi controls the subprocess while you watch - **take over anytime**."*
- 它明确列出 **User watches / User takes over / Agent monitors**，支持 `vim`、`htop`、`psql`、`ssh`、`git rebase -i`、`npm run dev`。
- PTY 用 `zigpty` 预编译二进制，不需要 node-gyp。
- 四种模式：**Interactive / Hands-free / Dispatch / Monitor**。

含义有两个，一坏一好：

- **坏**：如果课题定位成「做一个可观察、可接管的终端」，这是**已实现且已开源**的东西，答辩第一轮就会被问死。
- **好**：它证明这个需求真实、技术可行、有人愿意做——你的方向没错，只是坐标要挪。

## 6. 挪到哪里：它的设计轴不是「人机协作」

把 `pi-interactive-shell` 的四种模式摆出来看，它们的差别是：

| 模式 | 差异维度 |
|---|---|
| Interactive | agent 是否等待 |
| Hands-free | agent 怎么轮询 |
| Dispatch | 结束时怎么唤醒 agent（`triggerTurn`） |
| Monitor | 什么事件唤醒 agent |

**四条全部是「agent 如何监督一个子进程」的调度轴，没有一条是「人和 agent 如何共享控制权」。**
它的人机关系是**单向的**：agent 拥有 subprocess，人「type anything to gain control」= 无协商抢占；agent 通过轮询感知状态，而不是通过事件得知「人刚才改了命令行」。

于是本课题剩下的空间非常清楚，就三条：

| # | 空白 | 说明 |
|---|---|---|
| **G1 对等性** | 人是「借用 agent 的终端」还是「共同持有会话」 | 需要显式所有权 / 租约 / 交还协议，而不是「谁先敲键盘算谁的」 |
| **G2 语义回流** | 人的动作不进 agent 上下文 | 人改了什么、何时接管、基于何种屏幕状态，应成为结构化事件进下一轮 |
| **G3 提交前可编辑** | 现有全部是「批准 / 拒绝」二元 | 缺「命令已落在输入行上、人改完再回车」这一档 |

## 7. 对本课题的三句话结论

1. **动机不变，而且更强**：pi-interactive-shell 的存在证明了需求真实、可实现。
2. **「可观察 + 可接管」不再是空白**；空白在**协作语义（G1/G2/G3）**。
3. **贡献重写**：从「提出一种范式」改为「在自研最小 harness 里把该能力做成一等公民 + 形式化控制权模型 + 给出分级与实测」。

---

## 8. 可直接引用的原句（写作时用）

- 「AI 能不能执行命令」和「我能不能清楚地看到 AI 到底执行了什么命令」是两件不同的事。
- 我把 AI coding agent 当成「一个拥有你电脑部分权限的实习程序员」，而不是「一个很聪明的聊天机器人」。
- 真正的问题不是 attach terminal，而是谁拥有 stdin。
- 你真正想要的可能不是「让我看见 AI 的终端」，而是「让我拥有一个可信的 audit trail」。
- Agent 的「可观察执行环境」应该成为一等公民，而不是 Agent UI 的附属动画。
