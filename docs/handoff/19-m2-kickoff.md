# 19 · M2 开工文档（能力扩展：Skill / MCP / 注册表 / env）

> **历史快照（M2 开工契约，2026-11-03）**：本文保留当时的契约、决策与验收标准，不随代码更新。
> M2 已完成并冻结为 `m2-accepted`；当前状态见 [`29-m4-handoff.md`](29-m4-handoff.md) 与
> [`AGENTS.md §2`](../../AGENTS.md)。
>
> **地位**：M2 的**开工契约**。`docs/handoff/10-roadmap.md §3` 只给排期，本文给执行细则。
> 两者冲突时**以本文为准**；本文改动必须在 §12 记一笔。
>
> 写作目的：让「换一个上下文、换一个人」都能照着重做一遍而**不偏离主线**。
> 主线是什么、什么算偏离，见 §1。

---

## 0. 三句话

1. M2 把 harness 从「五个固定工具」变成「**可扩展能力面**」，且扩展出来的东西**和内置工具受同一套权限管辖**。
2. 三项能力各自的最小正确实现：**Skill（不是工具）/ MCP client（host 已就绪）/ env 模型（终端池的一部分）**。
3. 核心工具面**永远 5 个**；MCP 工具是**动态注册**，不占名额。

---

## 1. 主线判据：什么算成功，什么算偏离

**成功 = 这四句话都能一句话说清、并且现场能演示**

| # | 主张 | 演示方式 |
|---|---|---|
| 1 | Skill 是「方法」，不是「工具」 | 说「跑一下测试」→ 模型自己 `read` SKILL.md，然后按里面的步骤做 |
| 2 | 我们实现的是 **MCP client**（host 在 M1 已有） | `/mcp` 显示已连接 + 工具数；模型调用 `mcp__<server>__<tool>` 成功 |
| 3 | 外部工具和内置工具走**同一套权限** | `delegate` 模式下调用 `ask` 名单里的 MCP 工具 → 被拦，有记录 |
| 4 | 终端池的 env 是**声明式重建**，不是隐式继承 | 新终端 heredoc cwd；`env_fingerprint` 可对比；子进程 env 里**没有 API key** |

**偏离信号（见到立刻停下来问，不要自己扩大范围）**

- 想加第 6 个核心工具（`skill.load` / `mcp.call` / `glob` / `grep`…）→ 违反 `AGENTS §5`
- 想引入 MCP 官方 SDK / zod / 任何新运行时依赖 → 违反 `AGENTS §5.7`
- 想在 skill 里加「运行时」（自动装依赖、注入 PATH、执行权限声明）→ 那是在造第二个工具系统
- 想把 MCP 的 resources / prompts / sampling / HTTP 传输也做了 → M2 明确不做
- 想让 skill **隐式收窄工具面**（读文件就改权限）→ 已否决：skill 是方法，权限归 host
- 想动 `src/harness/loop.ts` → M2 不需要（见 §7.1），动了就说明设计跑偏

---

## 2. 范围

### 2.1 做（四项 + 收口）

| 任务 | 产出 |
|---|---|
| **T10 Skill** | `capability/skill.ts`、系统提示列目录、3 个样例 skill、`/skill` 命令 |
| **T11 MCP client** | `capability/mcp.ts`、`scripts/mcp-demo-server.mjs`、`.harness/mcp.json`、`/mcp` 命令 |
| **T12 统一注册 + 权限** | `capability/registry.ts`（唯一组装点 + 唯一权限裁决点）、3 条新架构断言 |
| **T13 env 模型** | `terminal/manager.ts` + `pty.ts` 的 L0–L2 合并、`setup` 重放、`env_fingerprint`、cwd 继承；`docs/11 §9` 状态更新 |
| 收口 | 文档同步（§11）、`npm test` 全绿、三条演示跑通 |

### 2.2 不做（写进论文「局限」）

MCP：`resources` / `prompts` / `sampling` / `roots` / `elicitation` / HTTP-SSE 传输 / OAuth / cancellation / progress 通知。
Skill：依赖安装、版本、执行权限、skill 之间互相引用、`allowed-tools` 强制收窄。
env：运行时 env 快照同步（`env --capture` 侧信道）、env 值的加密存储。
通用：「skill 市场」、MCP server 沙箱隔离、prompt-injection 防护。

---

## 3. 已拍板决策（**不要再论证**）

| # | 决策 | 结论 |
|---|---|---|
| D1 | Skill 是不是工具 | **不是**。目录里放 `.md` 就是 skill；零新工具 |
| D2 | Skill 入口 | `SKILL.md` 优先；不存在且目录内**恰好一个** `.md` 时回退用它，并提示改名 |
| D3 | Skill 里的资源/代码 | **不声明、不枚举、不校验**。由 SKILL.md 正文自述「目录里有什么、怎么用」；代码用 `bash` 跑，资源用 `read` 看 |
| D4 | Skill 的系统提示内容 | 每个 skill 一行：`name: description → 入口路径`。**不列文件清单** |
| D5 | `allowed-tools` | 只解析、只展示（`/skill`），**不强制收窄**。权限归 host |
| D6 | MCP client | **手写**（stdio 换行分隔 JSON-RPC 2.0），不用 SDK |
| D7 | MCP 信任模型 | `trust` 默认 **false**（未声明的 server 不注册）；`ask: [...]` 走同一个 `askHuman` 通道 |
| D8 | MCP 工具命名 | `mcp__<server>__<tool>`，只保留 `[A-Za-z0-9_-]`，≤64 字符，与内置撞名则跳过 |
| D9 | MCP 结果 | text 块拼接；非文本块只留占位（**base64 永不进上下文**）；超 8KB 落 `logDir` 并给路径 |
| D10 | 验收用真实 server 吗 | **不用**。fixture server 是演示主件；第三方 server 只作加分项 |
| D11 | 诊断命令 | 做：`/skill`、`/tools`、`/mcp`（+ `/mcp restart`、`/mcp stderr`） |
| D12 | T12 的形态 | **不做 `Capability` 抽象类**。`registry.ts` 只做两件事：唯一组装点 + 唯一权限裁决点；权限用「包装 ToolDef」实现，`loop.ts` 一行不改 |
| D13 | T13 的形态 | 照 `docs/architecture/11-env-model.md` 施工：`L0 ← L1 ← L2`，**不隐式继承运行时 env**，cwd 默认继承默认终端 |
| D14 | MCP 子进程 env | 与 T13 **同一套规则**：最小白名单 + 配置 `env`。**密钥绝不进子进程** |

---

## 4. 接口契约（实现照抄）

### 4.1 类型（`src/harness/capability/types.ts`）

```ts
import type { ToolDef } from '../tools.js';

export interface SkillInfo {
  name: string;             // frontmatter.name ?? 目录名
  description: string;      // frontmatter.description ?? 正文首个非空行
  dir: string;              // 绝对路径
  entry: string;            // 绝对路径（SKILL.md 或回退的单 md）
  allowedTools?: string[];  // 仅展示
  locals: string[];         // 目录内其它文件（仅用于 /skill 展示，不进系统提示）
}

export interface McpServerConfig {
  command: string;          // "node" 视为 process.execPath
  args?: string[];
  cwd?: string;             // 默认 = workspace
  env?: Record<string, string>;
  trust?: boolean;          // 默认 false
  ask?: string[];           // 原始工具名（不含 mcp__ 前缀）
  timeoutMs?: number;       // 默认 30_000
}

export type CapabilitySource = 'builtin' | `mcp:${string}`;

export interface CapabilityTool extends ToolDef {
  source: CapabilitySource;
}
```

### 4.2 SkillRegistry（`capability/skill.ts`）

```ts
export class SkillRegistry {
  constructor(opts: { skillsDir: string });          // <workspace>/.harness/skills
  scan(): SkillInfo[];                               // 无目录 → []
  promptSection(): string;                           // 无 skill → ''
  get(name: string): SkillInfo | undefined;
  static parseFrontmatter(text: string): { data: Record<string, string>; body: string };
}
```

- 系统提示段格式（固定，便于测试）：

```
## 可用技能（需要时用 read 加载正文，不要凭猜测）
- run-tests: 本项目测试怎么跑、失败怎么定位 → .harness/skills/run-tests/SKILL.md
```

- frontmatter 只认三个键：`name` / `description` / `allowed-tools`（行内数组 `[read, bash]` 或逗号分隔）。畸形输入不抛错，降级成「跳过该 skill + 记 warning」。

### 4.3 McpClient / McpManager（`capability/mcp.ts`）

```ts
export type McpStatus =
  | { name: string; state: 'connected'; tools: number; serverInfo?: string }
  | { name: string; state: 'failed' | 'dead'; error: string };

export class McpClient {
  constructor(name: string, cfg: McpServerConfig, baseEnv: Record<string, string>);
  connect(opts?: { timeoutMs?: number }): Promise<{ serverInfo?: string; instructions?: string }>;
  listTools(): Promise<Array<{ name: string; description?: string; inputSchema?: unknown }>>;
  callTool(name: string, args: Record<string, unknown>): Promise<{ text: string; isError: boolean }>;
  close(): Promise<void>;
  onExit(cb: () => void): () => void;
  stderrTail(): string[];
}

export class McpManager {
  constructor(opts: { servers: Record<string, McpServerConfig>; workspace: string; logDir: string; baseEnv: Record<string, string> });
  init(): Promise<McpStatus[]>;                          // 并行连接，单个失败不影响其它
  tools(): CapabilityTool[];                             // 命名/撞名/截断都在这里
  status(): McpStatus[];
  restart(name: string): Promise<McpStatus>;
  close(): Promise<void>;
}
```

**协议要点（实现必须按此顺序）**

```
spawn → initialize{protocolVersion:'2025-06-18',capabilities:{},clientInfo:{name,version}}
      → 校验响应（server 版本不在白名单则 warning 继续）
      → notifications/initialized
      → tools/list（跟 nextCursor，≤10 页）
      → notifications/tools/list_changed 时重新 list
```

**错误映射**：JSON-RPC `error` → `MCP 协议错误(<code>): <message>`；`result.isError` → `MCP 工具报错: <text>`；两者都 `isError: true`。
**超时**：initialize/list 10s，call 60s（可配）。超时只失败该次调用，**不杀 server**。
**反向请求**：server 发来 `sampling/*` `roots/*` `elicitation/*` 一律回 `-32601`。

### 4.4 CapabilityRegistry（`capability/registry.ts`）—— 唯一组装 + 唯一裁决

```ts
export class CapabilityRegistry {
  constructor(opts: {
    builtin: ToolDef[];            // ALL_TOOLS
    skills: SkillRegistry;
    mcp: McpManager;
    askHuman?: (req: { text: string; reason: string }) => Promise<'allow' | 'block'> | 'allow' | 'block';
    onGuard?: (info: { tool: string; reason: string }) => void;
  });
  init(): Promise<McpStatus[]>;
  list(): CapabilityTool[];        // builtin + mcp（已包权限）
  specs(): ToolSpec[];
  status(): { tools: Array<{ name: string; source: CapabilitySource }>; mcp: McpStatus[] };
  close(): Promise<void>;
}
```

**权限实现方式（关键）**：`list()` 返回的 MCP 工具是**包装过的** `ToolDef`——它的 `run()` 内部先裁决再调用 client：

```
run(input):
  ask 名单命中?
    ├─ 没有人机通道（如 agent-demo）→ 直接 block（fail-closed）
    ├─ askHuman → allow → 继续；block → 返回 {isError:true, text:'已被人拒绝'}
    └─ delegate/observe 由 policy 决定（复用同一个 askHuman 实现）
  → client.callTool(...)
```

这就是「**loop 一行不改**」的来源：权限在工具外面包一层，`runAgent` 仍然只认 `ToolDef[]`。

### 4.5 env（`terminal/manager.ts` + `pty.ts`）

```ts
// ShellSpec 增加
env?: Record<string, string>;

// CreateOptions 增加
profile?: string;
setup?: string;

// TerminalInfo / terminal 工具返回值增加
envFingerprint?: string;
```

合并规则：

```
base   = L0（Manager 构造时快照的 process.env 副本）
profile= L1：<workspace>/.harness/env.json 里 profiles[<name>] = { env?, setup? }
over   = L2：调用方显式传入的 env
env    = { ...base, ...L1.env, ...L2 }        // Windows 下键名大小写归一
cwd    = 省略 → 默认终端当前 cwd（status().cwd）；再退到 workspace
setup  = 创建后等 prompt → submit 一次 → 失败要把原因带回来（不静默）
```

**`.harness/env.json` 形状**

```json
{ "profiles": { "py": { "env": { "VIRTUAL_ENV": ".venv" }, "setup": "source .venv/bin/activate" } } }
```

**密钥黑名单**：键名含 `TOKEN`/`KEY`/`SECRET`/`PASSWORD` 或前缀 `AWS_`/`GITHUB_` 的**默认不继承 L0**，除非显式 `allowSecret`。值永不回显。

---

## 5. 文件布局与行数预算

| 文件 | 动作 | 预算 | 职责 |
|---|---|---|---|
| `src/harness/capability/types.ts` | 新增 | ~40 | 类型 |
| `src/harness/capability/skill.ts` | 新增 | ~140 | 扫描 / frontmatter / 提示段 |
| `src/harness/capability/mcp.ts` | 新增 | ~330 | 传输 + 协议 + client + manager |
| `src/harness/capability/registry.ts` | 新增 | ~160 | 组装 + 权限包装 |
| `src/harness/tools.ts` | 改 | +10 | 只加导出，**不动现有 5 个工具** |
| `src/harness/policy.ts` | 改 | +10 | 暴露 `askHuman` 供 registry 复用 |
| `src/terminal/manager.ts` | 改 | +60 | L1/L2 合并、fingerprint、cwd 继承、setup |
| `src/terminal/pty.ts` | 改 | +5 | 透传 env（已有）+ cwd 默认 |
| `src/cli/repl.ts` | 改 | +80 | 组装 registry、`/skill` `/tools` `/mcp` 命令、系统提示带 skills |
| `scripts/mcp-demo-server.mjs` | 新增 | ~90 | fixture server（演示 + 测试共用） |
| `sandbox/.harness/skills/{run-tests,fix-bug}/SKILL.md` | 新增 | ~40 | 形态 A 样例 |
| `sandbox/.harness/skills/csv-summarize/{SKILL.md,summarize.mjs,examples/sales.csv}` | 新增 | ~60 | 形态 B 样例（代码 + 说明 + 资源） |
| `sandbox/.harness/mcp.json` | 新增 | ~12 | 接 demo server |
| `test/capability/{skill,mcp,registry}.test.ts`、`test/terminal/env.test.ts` | 新增 | ~300 | 见 §6 |
| `.gitignore` | 改 | 2 行 | 见 §7.3 |

**总预算：产品代码 ≈ +900 行，测试 ≈ +300 行。**

---

## 6. 任务分解与验收（每条都可机器判定）

### T10 · Skill（1.5d）

| # | 内容 | 验收 |
|---|---|---|
| T10.1 | frontmatter 解析（行内数组 / 逗号 / 缺失字段 / 畸形） | 单测 ≥5 条，畸形输入不抛错 |
| T10.2 | 目录扫描：`SKILL.md` 优先、单 `.md` 回退、无目录返回 `[]` | 单测 3 条（含「两个 md 且无 SKILL.md → 跳过 + warning」） |
| T10.3 | `promptSection()` 格式固定 | 快照式断言（字符串完全相等） |
| T10.4 | 系统提示接入（`buildSystemPrompt` 新增 `skillsText` 入参） | 单测：有/无 skill 两态 |
| T10.5 | 3 个样例 skill + `/skill` 命令 | 真机 `npm run dev` → `/skill` 列出 3 个 |

**人工验收**：说「跑一下测试」→ 轨迹里出现 `read .harness/skills/run-tests/SKILL.md`，随后按正文步骤执行。

### T11 · MCP（2d）

| # | 内容 | 验收 |
|---|---|---|
| T11.1 | 帧切分（跨 chunk / CRLF / 非 JSON 行 / 空行） | 纯逻辑单测 ≥5 条（喂字符串，不 spawn） |
| T11.2 | fixture server：initialize / tools/list / tools/call / list_changed / `--crash-after=N` | 手工 `node scripts/mcp-demo-server.mjs` 能自报可用（stderr 打一行） |
| T11.3 | 握手 + list + call 往返 | 集成测（真子进程） |
| T11.4 | 错误映射（协议错 / 工具错 / 超时 100ms / 崩溃后摘除） | 集成测 4 条 |
| T11.5 | 命名、撞名跳过、>64 截断、schema 透传、结果 flatten + 大结果落盘 | 单测 4 条 |
| T11.6 | 配置加载（`command:"node"` → execPath；相对 args 按启动目录解析） | 单测 2 条 |
| T11.7 | `/mcp`、`/mcp restart`、`/mcp stderr` | 真机 |

### T12 · 注册表 + 权限（0.5d）

| # | 内容 | 验收 |
|---|---|---|
| T12.1 | `list()` = builtin ++ mcp，顺序稳定、名字唯一 | 单测 |
| T12.2 | `trust:false` 的 server 不注册；`ask` 命中的工具被包装 | 单测 2 条 |
| T12.3 | 无 `askHuman` 时 fail-closed（返回 isError） | 单测 |
| T12.4 | 新增 3 条架构断言（§7.2） | `npm test` |
| T12.5 | e2e：`delegate` 下调 `ask` 工具 → 被拦 | 1 条 e2e |

### T13 · env（1.5d）

| # | 内容 | 验收 |
|---|---|---|
| T13.1 | L0 快照（Manager 构造时一次） | 单测：构造后改 `process.env` 不影响 |
| T13.2 | L1 profile 读取 + 合并顺序 `L0←L1←L2` | 单测 3 条（含 Windows 大小写归一） |
| T13.3 | 密钥黑名单不继承 | 单测（含 `ANTHROPIC_AUTH_TOKEN` 一例） |
| T13.4 | `env_fingerprint` 稳定且区分环境 | 单测（同输入同值；PATH 不同则不同） |
| T13.5 | `setup` 重放（真终端） | 集成测：`setup:"echo READY"` 后屏幕含 READY |
| T13.6 | cwd 继承默认终端 | 集成测：默认终端 `cd app` 后 create → 新终端 cwd 在 app |
| T13.7 | **MCP 子进程 env 里不含 API key** | 单测（用 `baseEnvForMcp()` 纯函数断言） |

### 收口（0.5d）

`npm run typecheck` 干净 → `npm test` 全绿（预期 **164 → ≈190**）→ `npm run term` 仍 `detectedBy=osc` → `npm run dev` 三条演示 → 文档同步（§11）→ 一个 commit（或按任务拆 4 个 commit）。

---

## 7. 不可破坏的不变量

### 7.1 既有（`AGENTS §5`）

1. PTY 只在 `pty.ts` 创建 —— MCP **不用 PTY**，用 `child_process.spawn` + 管道（它不需要 TTY）
2. `terminal` 层永不 import `harness` / LLM 概念 —— capability 全在 `harness/` 下，符合方向
3. `write()` / `submit()` 分离 —— 不碰
4. 状态变化产事件 —— M2 的 MCP 状态**不进** terminal `EventLog`（那是终端事件），走 CLI 输出 + 本地日志；论文里如实说明
5. 核心工具面 5 个 —— MCP 动态注册不占名额
6. `ProviderEvent` 唯一归一化层 —— 不碰
7. 依赖清单 —— **M2 不新增任何运行时依赖**（手写 MCP ≠ 加 SDK）
8. 不拆 monorepo —— 不碰

**新增（M2 专属）**

9. **`loop.ts` 一行不改**。工具面动态性通过「每轮传入不同的 `tools` 数组」实现（`repl` 每轮调 `registry.list()`）
10. **只有 `registry.ts` 能组装工具面**；其它模块不许自己拼 `ToolDef[]`
11. **skill 不产生任何权限副作用**（读 SKILL.md 不改变工具可见性）

### 7.2 新增架构断言（写进 `test/arch.test.ts`）

```
① 除 capability/registry.ts 外，src/ 下没有第二处把 MCP 工具拼进工具面的代码
② 所有 MCP 工具名以 'mcp__' 开头，且不与内置 5 个重名
③ src/harness/capability/ 不 import ../cli 与 ../terminal/pty
```

### 7.3 `.gitignore` 必须改（否则样例 skill 提交不上去）

```diff
-.harness/
+/.harness/
+sandbox/.harness/logs/
```

原因：`.harness/` 未锚定会连 `sandbox/.harness/` 一起忽略；而样例 skill / `mcp.json` 必须能被 `npm run sandbox:reset` 复位（= 必须被跟踪）。

---

## 8. 安全约束（M2 期内逐条自查）

1. **API key 绝不进 MCP 子进程**：子进程 env = 最小白名单（PATH / PATHEXT / SystemRoot / COMSPEC / TEMP / HOME…）+ 配置 `env`。**不 `{...process.env}`**。
   （现状事实：`config.ts` 只把 `.env` 读进返回值、不写 `process.env`，所以这条现在天然成立——但必须用测试锁住，别被后续「顺手合并 process.env」破坏。）
2. **stderr / 非协议输出 / base64 永不进模型上下文**。
3. **`trust` 默认 false**，未声明的 server 不注册、不猜。
4. skill 目录只能被 `read`（工作区内，`resolveInside` 已兜住越界）；但 **skill 里的代码会被 `bash` 执行**——它是"项目里的代码"同一信任级别，写进局限。
5. 不在文档/日志/测试里出现任何真实 key 形态字符串（`test/security/no-secrets.test.ts` 守住）。

---

## 9. 验收证据（交给用户/答辩的三条）

1. **Skill**：说「跑一下测试」→ 轨迹含 `read ..../SKILL.md` → 按步骤执行；`/skill` 列出 3 个。
2. **MCP**：`/mcp` → `demo: connected, 6 tools`（fixture 实际工具数）→ 让它列目录 → `mcp__demo__list_dir` 返回结果。
3. **权限**：`delegate` 模式下让它 `mcp__demo__write_file`（在 `ask` 名单）→ **被拦**，输出含 `reason`。

**DoD 命令**

```bash
npx tsc -p tsconfig.json --noEmit
npm test                      # 预期 ≈190 passed
npm run term                  # 仍 detectedBy=osc
npm run dev                   # 手工跑上面三条
npm run sandbox:reset && npm test
```

---

## 10. 风险、兜底与降级顺序

| 风险 | 兜底 |
|---|---|
| `.cmd`/`npx` 在 Windows 上 spawn 失败 | 配置里 `command:"node"` → `process.execPath` 直接 spawn，绕过 shell；`.cmd` 走 `cmd.exe /c` 并记进 AGENTS 陷阱 |
| fixture server 与真实 server 行为不一致 | fixture 严格按规范实现（含 `nextCursor` 分页、`isError`），并在文档注明「只覆盖 tools」 |
| 真实第三方 server 演示时起不来 | 演示只依赖 fixture；第三方 server 打 `scripts/mcp-probe.ts` 预热 |
| skill 正文过长挤占上下文 | 样例都控制在 60 行内；`/skill` 显示每个 skill 行数 |
| T13 改动 `manager.ts` 引起 M1 回归 | 先加测试再改（T13.1/2/6），`npm test` 必须仍绿；`npm run term` 复查 |
| 时间不够 | **降级顺序**：① `/mcp stderr`、分页、`instructions` → ② T13 的 `fingerprint`/`setup`（保留 L0–L2 合并与 cwd 继承）→ ③ MCP 的 `list_changed` 自动刷新。**不降级**：Skill 主体、MCP 握手+list+call、权限通道 |

---

## 11. 收口时同步哪些文档

| 文档 | 改什么 |
|---|---|
| `docs/harness/06-tool-surface.md` | §5 增「Skill 目录规范」（入口/回退/资源自述/**不许裸 cd**）；§6 增「MCP 实现」小节（角色、命名、权限、结果 flatten） |
| `docs/architecture/11-env-model.md` | §9「现状」改为已实现；补 `env.json` 形状与 `fingerprint` 算法 |
| `docs/handoff/10-roadmap.md` | §3 的 T10–T13 标 ✅ + 实际估时 |
| `docs/INDEX.md` | 文档地图加本文（19）；`§6 漂移表` 如出现新漂移则登记 |
| `AGENTS.md` | §2 状态表（Skill/MCP/registry ✅）、§5.7 依赖清单（确认未新增）、§10 陷阱（`.cmd` spawn）、§14 加 19 |
| `README.md` | 进度表 + 文档列表加 19 |
| `docs/usage/12-usage.md` | 新增 `/skill` `/tools` `/mcp` 三个命令（含截图式示例） |

---

## 12. 变更登记

| 日期 | 改了什么 | 谁 |
|---|---|---|
| 2026-11-03 | 立项。确定范围（T10–T13）、14 条决策、契约、验收 | 讨论后定稿 |
| 2026-11-03 | **T10 完成**：`capability/{types,skill}.ts`、系统提示接入、`/skill`、3 个样例（run-tests / fix-bug / csv-summarize）、17 条单测；`npm test` 164→181 | 实现 |
| 2026-11-03 | **T11 完成**：`capability/mcp.ts`（手写 stdio JSON-RPC）、`scripts/mcp-demo-server.mjs`（fixture，兼测试件）、`sandbox/.harness/mcp.json`、`/mcp` 命令；工具动态并入工具面（权限通道留给 T12）；21 条单测；`npm test` 181→202。顺带修 Windows 上 e2e 清理 EPERM 与套件并发导致的 PTY 误判（`maxWorkers: 3`） | 实现 |
| 2026-11-03 | **T12 完成**：`capability/registry.ts`（唯一组装点 + 唯一裁决点）、`policy.confirmTool`（share 问人 / 其余模式拦 / 无通道 fail-closed）、3 条架构断言、11 条单测（含真 server 拦截）；`repl`/`agent-demo` 改用 registry，新增 `/tools`；`loop.ts` 一行未改；`npm test` 202→216 | 实现 |
| 2026-11-03 | **T13 完成**：`terminal/env.ts`（L0 快照 / 合并 / 指纹 / profile 解析）+ `manager`（profile/setup/指纹/cwd 继承/L0 过滤密钥）+ `pty`（`spec.env` 改为完整环境，不再叠 `process.env`）+ `terminal` 工具 create 参数；20 条单测（含真 PTY：L2/env、profile+setup、指纹、cwd 继承）；`npm test` 216→236 | 实现 |
| 2026-11-03 | **M2 收口 + 手工验收**：按 `docs/testing/20-m2-test-plan.md` 跑 **14/14 通过**（0 失败/0 跳过）；产品缺陷 0，修 1 条 `terminal create` 返回值 cwd 竞态（+1 回归测试）；修正测试文档 5 处；`npm test` 236→237；`git status` 干净 | 验收 |
| | | |
