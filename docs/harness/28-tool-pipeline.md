# 28 · 工具供给与工具管控（How tools are provided to the agent）

> 回答两个答辩必问的问题：
> 1. **「你是怎么给 agent 提供工具的？」**（§1–§5，全部有代码行号）
> 2. **「为什么四档模式管不住 `write/edit`？工具层面的权限呢？」**（§6–§7，含人类协作者定的方向）
>
> 相关：工具面取舍见 `docs/harness/06-tool-surface.md`；MCP 细节见 `docs/harness/07`；
> 12 组走查的实测证据见 `docs/eval-cases.md §4`（第 6 条）与 §5。

---

## 1. 一句话

**工具 = 本地的一个 `ToolDef`（名字 + 描述 + JSON Schema + `run()`）**。
启动时 `CapabilityRegistry` 把「内置 5 个 + MCP 动态工具」组装成一个数组；
`AgentLoop` 把它转成 provider 的 `tools` 声明发给模型；模型回 `tool_use`，
loop 在本地按名字找到 `ToolDef` 并执行 `run()`，结果作为 `tool_result` 回填，进入下一轮。

**模型只看到「声明」，永远看不到、也调不到 `run` 的实现**——`run` 是本地闭包。

---

## 2. 链路图（带代码锚点）

```
CLI 启动（src/cli/repl.ts:182  new CapabilityRegistry({...})）
│
├─ ALL_TOOLS（src/harness/tools.ts:446）          ← 5 个内置：read/write/edit/bash/terminal
│     ToolDef = { name, description, schema, run }（tools.ts:33）
│
├─ SkillRegistry（capability/skill.ts）            ← 只产出「技能目录文本」，**不进工具面**
│     系统提示里只有「名字 + 一句话 + 路径」，正文由模型 read / bash 自己取
│
├─ McpManager（capability/mcp.ts）                 ← 每个 server：spawn → initialize → tools/list
│     tools/list 结果 → CapabilityTool（types.ts:30）
│       { name: makeToolName(server, tool), description: '[mcp:<server>] …',
│         schema: inputSchema, run: (input) => client.call(tool, input) }   （mcp.ts:751/759）
│
└─ CapabilityRegistry（capability/registry.ts:46）
      init():  await mcp.init() → rebuild()                         （registry.ts:56）
      rebuild(): tools = builtin(5) + mcp(动态)，同名去重、内置优先  （registry.ts:92）
      wrap():    只有 mcp.json 的 ask 名单才包一层人机确认            （registry.ts:109）
      specs():   toSpecs(tools) → Provider 只认 {name, description, schema}（registry.ts:73 / tools.ts:448）
      list():    原样给 runAgent（含 run，模型看不到）                （registry.ts:68）
```

### 一轮对话里发生什么

```
repl.ts:321   tools: registry.list()                    ← 当前工具面
loop.ts:48    const specs = toSpecs(tools)              ← 声明
loop.ts:69    provider.stream({ system, messages, tools: specs })
                     │
                     ▼  模型返回 tool_use { id, name, input }
loop.ts:103   const def = findTool(call.name, tools)    ← 本地按名字找 ToolDef
loop.ts:109   const result = await def.run(input, ctx)  ← 执行；ctx = {cwd, terminals, logDir}
loop.ts:123   messages 追加 { role:'user', content:[{ type:'tool_result', tool_use_id:id, content }] }
                     └──────────────► 下一轮（直到 stop=end_turn 或 maxTurns）
```

- `ToolContext`（tools.ts:21）= `{ cwd, terminals, logDir }`：工具能拿到的东西只有这三样；
- `findTool`（tools.ts:452）：未知工具 → 返回 `未知工具：<name>。可用工具：…`，不抛异常、不中断 loop；
- `bash` 的执行路径：`bashTool.run()` → `session.run(cmd)`（tools.ts:216 起）→ `session.submit('agent', cmd)`
  → **权限判定发生在这里**（见 §6）。

---

## 3. 四个来源，各自怎么进工具面

| 来源 | 怎么来的 | 工具名 | 是否默认可见 |
|---|---|---|---|
| **内置 5 个** | 手写 `ToolDef`，`ALL_TOOLS` 导出（tools.ts:446） | `read` / `write` / `edit` / `bash` / `terminal` | ✅ 固定可见 |
| **MCP 工具** | `McpManager` 连上 server → `tools/list`（≤10 页）→ 映射成 `ToolDef`（mcp.ts:751） | `mcp__<server>__<tool>` | ✅ 只要 server 连上（`trust:true`） |
| **`task`（子代理）** | `makeTaskTool()`（subagent.ts），**只有 `--subagents` 时才拼进 builtin 数组** | `task` | ❌ 默认不可见 |
| **Skill** | **不是工具**：`SkillRegistry.promptSection()` 只往 system prompt 写文本 | — | 不进工具面 |
| MCP 的 `ask` 名单 | `registry.wrap()` 给对应 `ToolDef.run` 套一层 `policy.confirmTool()` | 同 MCP 名 | ✅ 可见，执行时要人确认（仅 share） |

**为什么 Skill 不做成工具**：技能的本质是「文档 + 脚本 + 资源」，用 `read`/`bash` 就能用；
做成工具会让工具面随技能数量膨胀（见 `docs/harness/06` 的取舍）。

**为什么 `task` 默认不注册**：保持「固定 5 个工具」这条主线不被稀释（`AGENTS §5` 第 5 条）。

---

## 4. 模型侧到底看到什么

`toSpecs()`（tools.ts:448）只取三个字段：

```jsonc
// 发给 provider 的 tools[0]（示意）
{ "name": "bash",
  "description": "在共享 PTY 里执行一条命令…",
  "input_schema": { "type": "object", "properties": { "command": {...}, "terminal": {...}, "timeout_ms": {...} } } }
```

`run`、路径校验、权限钩子、MCP 子进程句柄**统统不在声明里**——它们都在本地。
这是「手写 provider」的直接收益：归一化层与工具层解耦，`loop.ts` 无需为权限改动就能接受任意 `ToolDef[]`。

---

## 5. 为什么权限逻辑不进 `loop`（M2 立下的不变量）

- 组装与权限全部在 `CapabilityRegistry` 与 `ToolDef` 装饰器里完成（`registry.ts:109`）；
- `runAgent` 只认 `ToolDef[]`，所以 M2 的 skill / MCP / ask 确认、M3 的 `task` 都是**加法**；
- 代价：**`loop` 不知道「模式」**，因此模式管不到工具面（§6）——这是刻意的最小实现，不是漏洞。

---

## 6. 现状：工具 × 四档模式（权限在哪一层）

四档模式**只装在 `session.submit` 上**：`Policy.attach()`（policy.ts）→ `session.setBeforeSubmit(hook)` →
只有 agent 的 `submit` 会过这个钩子（人提交直接绕过）。所以：

| 工具 | delegate | share | propose | observe | 实际把关的层 |
|---|---|---|---|---|---|
| `bash` | ✅（deny/danger 直接拦） | ✅（danger 问人） | ⛔（预填提案） | ⛔ | floor + 模式 + guard |
| `read` | ✅ | ✅ | ✅ | ✅ | 仅路径边界（`resolveInside`，tools.ts:43） |
| `write` / `edit` | ✅ | ✅ | ✅ | ✅ | **仅路径边界** |
| `terminal`（create/list/read/keys/kill） | ✅ | ✅ | ✅ | ✅ | **无**（`create` 的 `cwd` 不做校验；M4/E3 临时校验已在 M5 撤销） |
| MCP `write_file`（ask 名单） | ⛔ | 问人 | ⛔ | ⛔ | registry + `confirmTool` |
| MCP 其它工具 | ✅ | ✅ | ✅ | ✅ | 仅 server 自己的路径校验 |
| `task` 子代理 | — | — | — | — | 子代理的 `bash` **同一 Policy**；其 `read/write/edit` 与主 agent 同缺口 |

**结论（一句话）**：**四档模式只管 `bash` 的终端提交权（能否按回车执行命令）；
`read` / `write` / `edit` / `terminal` / MCP 工具构成的是另一层面——工具面，不受模式约束。**

- `observe` / `propose` 下 agent 仍然能改文件（`edit` 生效）——这不是 bug，是这条语义边界；
- 实测证据：`observe` 下 `edit` 生效而 `bash` 被拦，`tool-loop` 任务四档全部完成——
  数据在 `docs/eval-cases.md §3`（run-11 / run-12）与 §4（第 6 条）；
- 工具面的**正确收紧方式**与「为什么这版不做」见 §7。

> 为什么最小实现这样做：`read/write/edit` 没有「提交」动作，M1 的四档模式只围绕
> 「谁在按回车」设计；M2 的 MCP 权限另起了一条 `trust + ask` 通道。两条通道没有合并。

---

## 7. 工具管控（Tool Governance）：设计说明，**未实现**

> 本节记录人类协作者 2026-11-03 明确的设计立场，**M4 不改代码**。
> 若将来实现，这里是唯一正确的落点。

### 7.1 立场

1. **四档模式只管控 `bash` 的执行**，不负责工具面；
2. **「告诉模型有哪些工具、能否使用」是另一层面的开关**，最初设计就确定最小实现，故**没有设计这一层**；
3. 因此现状「模型可以任意调用任何工具」**不是缺陷，是范围外的已知边界**；
4. 若真要做工具管控，**正确做法是：让模型在工具列表里看不到这个工具**——
   模型自然访问不到；**而不是在执行层 block**。

### 7.2 为什么「声明层过滤」优于「执行层拦截」

| | 声明层过滤（推荐） | 执行层 block（不推荐） |
|---|---|---|
| 模型能否调用 | **不能**：它不知道有这个工具 | 能调，但被拒 → 浪费一轮、可能换工具绕过 |
| 绕过风险 | 无（`findTool` 都找不到） | 有（模型改用 `bash` 兜底） |
| `/tools` 展示 | 自然一致 | 需要额外解释「列表里有但用不了」 |
| 实现位置 | `CapabilityRegistry.specs()` 按开关过滤 | 每个工具 `run()` 里判断 |
| 代价 | 模型不知道「存在但被禁」 | 错误提示更啰嗦，语义更脏 |

### 7.3 实现草图（如果将来做，预计 ~半天）

```
新增 ToolPolicy（例如 <workspace>/.harness/tools.json 或 mode 档位里加 tools 白名单）
    └─ CapabilityRegistry.specs() 过滤后再 toSpecs()   ← 权限逻辑仍不进 loop
    └─ /tools 打印「已隐藏：write, edit」
```

- 粒度二选一：**按模式**（如 `observe` 只给 `read/terminal read`）或**按名单**（`--tools=read,bash`）；
- 与 `task` 子代理的关系：子代理的工具面是 `ALL_TOOLS` 过滤出来的，过滤函数要复用；
- 需要同步：`/tools` 展示、`16` 验证、`30` 验收总表与 `17 §0.1` 演示 marker、
  `AGENTS §5` 第 5 条（「固定 5 个工具」的表述要区分「内置数量」与「本轮可见数量」）。

### 7.4 当前不做

- M4 属交付层，不引入语义变更；
- 现状写进论文「局限」即可：**模式约束终端提交权；工具面权限由路径约束与 MCP `ask` 名单独立管理**；
- 若评审追问，用 §7.2 那张表回答「我们知道正确的做法是什么，也清楚为什么这版没做」。

---

## 8. 答辩速答（30 秒）

> 「工具是本地 `ToolDef`：名字 + JSON Schema + `run()`。启动时 `CapabilityRegistry` 把内置 5 个和
> MCP 动态工具组装起来，`loop` 只把它们转成声明发给模型；模型回 `tool_use`，我们按名字本地执行、
> 回填 `tool_result`。权限不在 `loop` 里：`bash` 要过控制权与四档模式，文件类工具受工作区路径约束，
> MCP 由 `trust + ask` 名单决定——**控制面的设计取舍就是「最小实现」，工具级权限我留作未来工作**。」

---

## 9. 代码锚点速查

| 位置 | 内容 |
|---|---|
| `src/harness/tools.ts:21` | `ToolContext`（cwd / terminals / logDir） |
| `src/harness/tools.ts:33` | `ToolDef`（name / description / schema / run） |
| `src/harness/tools.ts:43` | `resolveInside()`（工作区路径校验） |
| `src/harness/tools.ts:216` | `bashTool`（→ `session.run()` → `submit('agent')`） |
| `src/harness/tools.ts:314` | `terminalTool`（create/list/read/keys/kill） |
| `src/harness/tools.ts:446` | `ALL_TOOLS`（5 个内置） |
| `src/harness/tools.ts:448` | `toSpecs()`（ToolDef → Provider 声明） |
| `src/harness/tools.ts:452` | `findTool()` |
| `src/harness/loop.ts:48` | `toSpecs(tools)` |
| `src/harness/loop.ts:69` | `provider.stream({ tools: specs })` |
| `src/harness/loop.ts:103` | `findTool(call.name, tools)` |
| `src/harness/loop.ts:109` | `def.run(input, ctx)` |
| `src/harness/loop.ts:123` | `tool_result` 回填 |
| `src/harness/capability/registry.ts:46` | `CapabilityRegistry` |
| `src/harness/capability/registry.ts:56` | `init()`（mcp.init → rebuild） |
| `src/harness/capability/registry.ts:92` | `rebuild()`（builtin + mcp，去重） |
| `src/harness/capability/registry.ts:109` | `wrap()`（ask 名单 → confirmTool） |
| `src/harness/capability/registry.ts:73` | `specs()` |
| `src/harness/capability/types.ts:30` | `CapabilityTool`（ToolDef + source/mcp 元信息） |
| `src/harness/capability/mcp.ts:51` | `makeToolName()`（`mcp__server__tool`） |
| `src/harness/capability/mcp.ts:426` | MCP tool → `inputSchema` 映射 |
| `src/harness/capability/mcp.ts:751/759` | MCP 工具对象（name / run → `call`） |
| `src/harness/capability/mcp.ts:653` | `tools()`（当前可用 MCP 工具） |
| `src/harness/subagent.ts:36` | `makeTaskTool()`（默认不注册） |
| `src/cli/repl.ts:182` | `new CapabilityRegistry({...})` |
| `src/cli/repl.ts:321` | `tools: registry.list()`，每轮喂给 `runAgent` |
