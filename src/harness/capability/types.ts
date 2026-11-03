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
}
