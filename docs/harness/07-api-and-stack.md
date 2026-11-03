# 07 · API 格式与技术栈

> **决定（已定稿）**：API 用 **Anthropic Messages**（`/anthropic/v1/messages`）；语言 **TypeScript**，不用框架。
> 工具调用能力已确认可用（国产模型普遍提供原生 Anthropic Messages 格式），`probe/api-probe.mjs` 保留为可选的连通性自检。

---

## 1. 为什么选 Anthropic Messages

| 维度 | **Messages** `/anthropic/v1/messages` | Responses `/v1/responses` | 对本课题 |
|---|---|---|---|
| **状态模型** | **无状态**：每轮传完整 `messages` 数组 | 服务端可持有会话（`store` / `previous_response_id`） | **决定项**：毕设的立论就是「上下文由 harness 自己管」。用 Responses 很容易不知不觉把会话交给服务端，`session` / `压缩` / `回放` 三块全部失去意义 |
| **工具循环** | `tool_use` 块 + `tool_result` 块，用 `tool_use_id` 一一对应，回填就是 append | `function_call` + `function_call_output`，要额外维护 `call_id` 与 item 的配对 | Messages 的循环是「拼数组」，Responses 的循环是「簿记」 |
| **流式事件** | `message_start → content_block_delta → message_delta(stop_reason) → message_stop`，边界干净 | `response.*` 事件层级更多 | 我们的 EventLog 要一一映射，Messages 直接可用 |
| **长工具结果** | 直接塞 `tool_result.content`，还能带 `is_error` | 要包成 `function_call_output.output`，多一层 | `bash` 的输出天然是长文本 |
| **生态** | 国内多家厂商为兼容 Claude Code 提供 anthropic 端点 | 兼容度参差 | 换模型时迁移成本低 |
| **推理内容** | `thinking` block（可选） | `reasoning` item（可选） | 都不需要，MVP 先不开 |

**一句话**：Responses API 的世界观是「服务端管会话」，Messages 的世界观是「客户端管会话」。**你在做的事就是客户端那个会话管理器**，所以用 Messages 是顺着方向走，用 Responses 是逆着走。

而且它让论文好写：`messages` 数组就是你的上下文，压缩前后的对比可以原样画出来；换到 Responses 就得先解释「哪些是服务端状态」。

---

## 2. 前置验证门（已通过；换网关/换模型时需要重跑，约 10 分钟）

Messages 格式能不能用，**只取决于你的网关是否实现了 `tools`**。有些网关只转文本、不转工具调用，那就废了。

```powershell
$env:PROBE_STYLE="anthropic"
$env:PROBE_URL="https://<你的网关>/anthropic/v1/messages"
$env:PROBE_KEY="sk-..."
$env:MODEL="<网关上的模型名>"
node probe/api-probe.mjs
```

`probe/api-probe.mjs` 零依赖，测四件事：

| # | 测什么 | 不通过意味着 |
|---|---|---|
| 1 | 非流式连通 | 地址或 key 错 |
| 2 | 流式可用 + 首字延迟 | 只能退化为非流式（体验差，但能做） |
| 3 | **模型能触发 `tool_use`** | **这个格式不能做 harness** |
| 4 | `tool_result` 回填后模型能继续 | 工具循环不完整，需要人工补偿 |

**决策树**：

```
Messages 四项全通        → 用 Messages（预期结果）
Messages 缺 tool_use     → 试 /v1/responses
两者都缺 tool_use        → 用 OpenAI Chat Completions 兼容格式（第三备选）
全都不通                 → 换网关 / 换供应商
```

> **已实测（2026-10-30）**：该网关的 Anthropic Messages **四项全通**（连通 / 流式 / `tool_use` / 回填），
> 因此 Provider 按 `/anthropic/v1/messages` 实现（`src/harness/provider/anthropic.ts`）。
> `probe/api-probe.mjs` 保留为**换网关时的 10 分钟自检**；本文不记录任何 key / 网关地址（见 `AGENTS §9`）。

---

## 3. 语言与框架

### 3.1 语言：TypeScript

理由只有一条是决定性的：**已经在你机器上实测过关键路径**。

| 项 | 状态 |
|---|---|
| Node.js | 26.5.0 ✅ |
| `node-pty@1.1.0` | 自带 `win32-x64` 预编译，17 秒装完，ConPTY 实测可用 ✅ |
| `@xterm/headless@6.0.0` | 喂真实 ConPTY 字节流，屏幕与光标还原正确 ✅ |
| VS Code shell integration 脚本 | 本机可取（`code --locate-shell-integration-path pwsh`）✅ |
| pwsh | 7.6.9 ✅（`cmd.exe` 无 shell integration，作降级路径） |

Python 路线（Textual + pywinpty）在 Python 3.14 上的轮子可用性无法保证，**毕设最怕的不是难，是中途换地基**。

### 3.2 框架：**不用**

| 常见选择 | 为什么不用 |
|---|---|
| Express / Fastify | 没有 HTTP 服务 |
| Ink / React / blessed | UI 只要 CLI（见 04 文档），`src/cli` 实际约 1,080 行 |
| LangChain / LlamaIndex / Vercel AI SDK | **会把 agent loop 藏起来**，与毕设主题直接冲突 |
| OpenAI / Anthropic 官方 SDK | 见 §3.4 |
| commander / yargs | 参数解析手写（`src/index.ts` 65 行） |
| 任何校验库（含 zod） | **实际不引入**：工具 schema 直接写成 JSON Schema 对象交模型端，参数在工具实现里按需断言（`AGENTS §5`） |

**所谓「框架」在这里就是三样自己写的东西**：
1. 模块结构（`terminal` / `harness` / `cli`）；
2. `AgentLoop`（async generator）；
3. `Provider` 适配层。

### 3.3 运行时依赖：**2 个**（实际）

| 包 | 用途 | 说明 |
|---|---|---|
| `node-pty` | PTY / ConPTY | 不可替代 |
| `@xterm/headless` | VT 解析 + 屏幕缓冲 | 不自己写 |

开发依赖：`vitest`、`tsx`、`typescript`、`@types/node`（`package.json` 为准）。

> **v1.0 曾计划 4 个运行时依赖**（另加 `zod` + `@modelcontextprotocol/sdk`）：实际两者**都刻意不引入**
> ——zod 不需要（schema 手写 JSON Schema），MCP client 手写 stdio JSON-RPC（见 [06 §6](06-tool-surface.md)）。
> 依赖红线见 `AGENTS §5.7`。

### 3.4 为什么不用官方 SDK，手写 Provider

1. **网关路径非标准**：`/anthropic/v1/messages` 这种前缀说明是代理层，SDK 的默认路径拼接、重试、header 行为在这种网关上有不确定性。
2. **录制回放需要原始事件**：我们要把 SSE 事件原样落盘，自己做解析最直接。
3. **少一个依赖**，符合「最小实现」的主题。
4. **出错能看懂**：SSE 解析出问题时，调试自己的 40 行比调试 SDK 快。

**实际结果**：`src/harness/provider/anthropic.ts` **198 行**，SSE 在 2 天内跑通，**没有启用「换官方 SDK」退路**。
（若将来某网关的 SSE 异常超过 2 天仍修不好，再考虑 SDK；这条写在文档里，将来好意思改。）

---

## 4. Provider 接口（先定契约）

关键设计：**在 Provider 层做事件归一化**，上层只认一种事件。

```ts
export interface Provider {
  readonly name: string;
  readonly model: string;
  stream(req: ProviderRequest): AsyncGenerator<ProviderEvent>;
}

export interface ProviderRequest {
  system: string;
  messages: Message[];           // 我们自己维护的完整上下文
  tools: ToolSpec[];
  maxTokens?: number;
  temperature?: number;
}

export type ProviderEvent =
  | { type: 'text';      delta: string }
  | { type: 'tool_use';  id: string; name: string; input: unknown }
  | { type: 'usage';     inputTokens: number; outputTokens: number }
  | { type: 'stop';      reason: 'end_turn' | 'tool_use' | 'max_tokens' | 'refusal' };
```

**这条设计有一个很实际的收益**：录制/回放包装在 `ProviderEvent` 层，

```
真 Provider ──► Recorder ──► ProviderEvent 流 ──► AgentLoop
```

所以**换 API 格式不会让已录的演示数据失效**。答辩兜底和数据可复现都靠这条。

---

## 5. 三层归一

```
原始 SSE（Anthropic / Responses / OpenAI Chat 三种格式）
      │  provider/*.ts   ← 只有这一层知道 API 长什么样
      ▼
ProviderEvent（4 种，与厂商无关）
      │  loop.ts
      ▼
Message（我们的会话模型，可序列化、可压缩、可回放）
      │  cli/print.ts
      ▼
终端文本
```

**只有第一层需要随 API 格式变化。** 这也是为什么换格式的成本可控（当前 Provider 约 200 行）。

---

## 6. v1.0 待确认（**均已拍板，保留为决策溯源**）

| # | 问题 | 结果 |
|---|---|---|
| 1 | 网关地址 + key + 模型名 | **由 `.env` 配置**（`ANTHROPIC_BASE_URL` / `ANTHROPIC_API_KEY` / `ANTHROPIC_MODEL`，另有 `HARNESS_*` 可覆盖）；文档不记录任何值 |
| 2 | 模型名是否可配（`--model`）？ | **可配，但走配置文件/环境变量**（`ANTHROPIC_MODEL` 或 `HARNESS_MODEL`），不硬编码、不新增 CLI flag |
| 3 | 是否需要 `temperature`？ | **不暴露给 CLI**；默认 0.3，可用 `HARNESS_TEMPERATURE` 覆盖（`src/config.ts`） |
