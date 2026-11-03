# 15 · M1 交接摘要（压缩版）

> **历史快照（M1 验收，2026-11-03）**：本文保留当时的叙述、命令与数字（164 条单测等），不随代码更新。
> 当前状态见 [`29-m4-handoff.md`](29-m4-handoff.md) 与 [`AGENTS.md §2`](../../AGENTS.md)。
>
> 把「T1 → M1 验收」这段开发+测试压成一页。要细节看 `docs/00`–`docs/14` 与 commit message；
> 这一篇只保证：**换个上下文也能立刻接着干**。
> 冻结标记：`git tag m1-accepted`（= `10cf479`，与当时的 master 同点）。

---

## 0. 一句话

一个「把终端从 Agent 独占的 I/O 管道变成人与 Agent 共同工作空间」的最小 Harness：
**共享 PTY + 控制权协商（租约/抢占/交还）+ 五工具 + CLI 接管**。
手工 26 用例全过、单测 164 条全绿、10 个缺陷已修。

---

## 1. 已交付（按任务编号）

| 任务 | 产出 | 文件 |
|---|---|---|
| T0 终端资源化 | `TerminalManager`（create/list/get/kill、命名、优雅关闭） | `terminal/manager.ts` |
| T1 事件流 | 带 `seq` 的 `EventLog`、JSONL 落盘、`since/watch` 合流 | `terminal/events.ts` |
| T2 控制权 | `FloorControl`：agent 租约 / 人强占 / 过期 / `handback` | `terminal/floor.ts` |
| T3 门面接线 | `submit()` 申请 floor、`BeforeSubmit` 钩子、人写入自动抢占、`submitAndRead` | `terminal/session.ts` |
| T4 策略 | 四档模式 delegate/share/propose/observe、propose 预填回调 | `harness/policy.ts` |
| T5 拦截 | 20 条命令规则（deny/danger/warn）、`--force-with-lease` 改写 | `harness/guard.ts` |
| T6–T8 CLI | 三类输出块、readline/非 TTY 双后端、raw mode、输入路由、REPL 九命令 | `cli/print.ts` `prompt.ts` `raw.ts` `input-router.ts` `repl.ts` |
| T9 自动化 | 架构不变量 8 条 + 三剧本 e2e 4 条 | `test/arch.test.ts`、`test/e2e/scenarios.test.ts` |
| 配套 | `sandbox/` 测试工作区 + `--dir=<path>` + `npm run sandbox:reset` | `sandbox/`、`src/index.ts` |

---

## 2. 不能破坏的语义（违反即 bug）

1. **`write()` ≠ `submit()`**：write 只键入，submit 才回车（提案/预填的唯一落点）。
2. **PTY 只在 `terminal/pty.ts` 建**；`terminal` 永不 import `harness`。
3. **控制权**：agent 持租约（delegate 600s / share 120s）；人任意写入即抢占；退出接管/`/run` 后必须 `handback`，否则 agent 永久 blocked。
4. **四档模式**：delegate 危险命令直接拦；share 询问；propose 不自己回车（命令预填为 `/run ...` 给用户）；observe 完全不写。
5. **五工具固定**：`read/write/edit/bash/terminal`；bash 管执行，terminal 管生命周期。
6. **`ProviderEvent` 是唯一归一化层**，loop 以上不出现厂商格式。

---

## 3. 质量数据

- 测试：**164 passed / 16 files**（含 11s 的 e2e、2s 的 floor 集成、4 条密钥安全回归）。
- 手工验收：**26/26**（A 基础 5 · B 模式 8 · C 拦截 3 · D 接管 6 · E 交互 2 · F 多终端 4 · G 收尾 4）。
- 缺陷：**10 个全修**（#1 edit+CRLF、#2 guard 字面绕过→缓解、#3 propose 文案、#4 命令块配对、#5 handback、#6 sandbox 基线、#7 问句漏判、#8 PTY 尺寸、#9 resize 重绘回归、#10 横幅占行）；回归复测 3/3。
- 已知风险（不修）：`bash` 可读工作区外路径（设计边界，`docs/13 §16.1`）。

---

## 4. 目录与命令速查

```
src/
├── terminal/  pty screen osc state session manager events floor types index
├── harness/   provider/{types,anthropic} loop tools guard policy
└── cli/       print prompt raw input-router repl
sandbox/       calc.js(bug) calc.test.js slow.js ask.js notes.md legacy/
test/          terminal/ harness/ arch.test.ts e2e/ security/ tools config
docs/          00–15
```

```powershell
npm run typecheck        # tsc --noEmit
npm test                 # 164 tests
npm run term             # 终端层 6 场景（detectedBy=osc）
npm run agent -- "<任务>" # 一次性真实模型任务
npm run dev              # 交互 REPL（--mode= --dir= --events）
npm run sandbox:reset    # 测试区恢复基线（pass 1 / fail 2）
```

---

## 5. 接手必知的坑（完整 16 条见 `AGENTS §10`）

1. `@xterm/headless` CJS → `createRequire`；`write()` 是异步 → `drain()`。
2. `read` 的「安静」判定以开始时间为基准（`sawNewOutput`）。
3. OSC 633;P 值里也有转义 → `decodeOscEscapes`。
4. ConPTY 固定打印 `AttachConsole failed` 堆栈（子进程），不是失败。
5. `Ctrl+C` = 给终端发 SIGINT，**不清行**；清行 `Ctrl+U`。
6. 接管提示放**窗口标题**，不占屏幕行（PTY 绝对行号重绘会错位）。
7. ConPTY 相同尺寸 resize 也会整屏重绘 → 只在不同尺寸时才 resize。
8. 提交前**别 `git add -A`**：sandbox 里可能躺着 agent 的改动（#6 教训）。

---

## 6. 当前状态 / 下一步

- `master` = `10cf479` = tag `m1-accepted`；工作区干净；sandbox 基线正确。
- **M1 已验收冻结**。下一步 **M2**（`docs/10 §3`）：T10 Skill → T11 MCP → T12 注册表 → T13 环境模型。
- T10 起点：`.harness/skills/*/SKILL.md`（frontmatter：`name/description/allowed-tools`），系统提示只列名字+描述，正文用 `read` 加载，`allowed-tools` 收窄工具面。

---

## 7. 文档地图

| 文档 | 用途 |
|---|---|
| `docs/04` | CLI 交互规格（命令/键位/输出块） |
| `docs/05` | 两部分边界与接口契约、架构测试 |
| `docs/10` | M1–M5 路线图与任务清单 |
| `docs/12` | 使用手册（怎么用这个 agent） |
| `docs/13` | 26 个端到端用例 + 重置协议 |
| `docs/14` | 测试期缺陷与修复总结（答辩素材） |
| `docs/15` | 本篇：M1 压缩交接 |
