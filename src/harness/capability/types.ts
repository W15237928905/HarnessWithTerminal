/**
 * 能力扩展的公共类型（M2）。
 *
 * 关键约定见 `docs/handoff/19-m2-kickoff.md` §4：
 *  - skill 是「方法」，不是工具，所以这里没有任何「执行入口」，只有描述与路径；
 *  - MCP 工具是**动态注册**的，靠 `source` 标出来源，不占核心工具面（5 个）的名额。
 */

import type { ToolDef } from '../tools.js';

/** 一个技能目录的元信息。正文不进内存，模型需要时自己 `read`。 */
export interface SkillInfo {
  /** frontmatter.name ?? 目录名 */
  name: string;
  /** frontmatter.description ?? 正文首个非空行 */
  description: string;
  /** 技能目录绝对路径 */
  dir: string;
  /** 入口文件绝对路径（SKILL.md，或目录内唯一的 .md） */
  entry: string;
  /** 仅展示用：声明这个流程需要哪些工具。**不强制收窄**（见 19 §3 D5） */
  allowedTools?: string[];
  /** 目录内其它文件（相对工作区），仅用于 `/skill` 展示 */
  locals: string[];
}

export type CapabilitySource = 'builtin' | `mcp:${string}`;

/** 注册表对外暴露的工具：内置的 + MCP 的，都带来源标记。 */
export interface CapabilityTool extends ToolDef {
  source: CapabilitySource;
  /** MCP 工具：原始 server / tool 名（权限判断与调试用；内置工具没有这个字段） */
  mcp?: { server: string; tool: string };
}

// ───────────────────────── MCP ─────────────────────────

/**
 * `.harness/mcp.json` 里一个 server 的声明。
 * **人写的配置就是授权书**：没写 `trust: true` 的一律不注册（fail-closed，决策 D7）。
 */
export interface McpServerConfig {
  /** `"node"` 视为 `process.execPath`（避免 Windows 上 PATH/`.cmd` 问题） */
  command: string;
  args?: string[];
  /** 子进程 cwd，默认 = workspace */
  cwd?: string;
  /** 追加/覆盖到最小白名单 env 之上 */
  env?: Record<string, string>;
  /** 默认 false：不信任的 server 连都不连 */
  trust?: boolean;
  /** 需要人确认的工具名（原始名，不含 `mcp__` 前缀），由 registry 走 policy */
  ask?: string[];
  /** tools/call 超时，默认 30000 */
  timeoutMs?: number;
}

export type McpStatus =
  | { name: string; state: 'connected'; tools: number; serverInfo?: string }
  | { name: string; state: 'failed' | 'dead'; error: string };

