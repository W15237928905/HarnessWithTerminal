/**
 * CapabilityRegistry（M2 / T12）：工具面的**唯一组装点**与**唯一权限裁决点**。
 *
 * 为什么需要它：
 *   MCP 工具是**动态**进来的。如果它们从另一条路直接塞进 `tools` 数组，
 *   `delegate` 模式就管不住它们 ——「同一套权限」这句话在答辩时就是假的。
 *
 * 设计（19 §3 D12）：
 *   - 只做两件事：组装（builtin + mcp）+ 裁决（config 的 `ask` 名单走人机确认通道）；
 *   - **不做** `Capability` 抽象类，不做插件系统；
 *   - 权限靠「包装 ToolDef」实现，所以 **`loop.ts` 一行不改** —— `runAgent` 仍然只认 `ToolDef[]`。
 */

import { toSpecs } from '../tools.js';
import type { ToolDef, ToolResult } from '../tools.js';
import type { ToolSpec } from '../provider/types.js';
import type { McpManager } from './mcp.js';
import type { SkillRegistry } from './skill.js';
import type { CapabilitySource, CapabilityTool, McpStatus } from './types.js';

export type HumanToolVerdict = 'allow' | 'block';

export interface AskToolRequest {
  /** provider 侧的工具名（如 `mcp__demo__write_file`） */
  tool: string;
  reason: string;
}

export interface RegistryOptions {
  /** 内置 5 个（`ALL_TOOLS`） */
  builtin: ToolDef[];
  skills: SkillRegistry;
  mcp: McpManager;
  /** 需要人确认时调用。**没提供 → 一律拒绝**（fail-closed，与 19 §8 一致） */
  askHuman?: (req: AskToolRequest) => Promise<HumanToolVerdict> | HumanToolVerdict;
  /** 被拦时回调，便于 CLI 打印一行提示 */
  onGuard?: (info: { tool: string; reason: string }) => void;
}

export interface RegistryStatus {
  tools: Array<{ name: string; source: CapabilitySource }>;
  mcp: McpStatus[];
  skills: string[];
}

export class CapabilityRegistry {
  private tools: CapabilityTool[] = [];
  private readonly builtinNames: Set<string>;

  constructor(private readonly opts: RegistryOptions) {
    this.builtinNames = new Set(opts.builtin.map((t) => t.name));
    this.rebuild();
  }

  /** 连接 MCP 并重算工具面（CLI 启动时调一次）。 */
  async init(): Promise<McpStatus[]> {
    const statuses = await this.opts.mcp.init();
    this.rebuild();
    return statuses;
  }

  /** MCP server 重启 / 崩溃后，工具面要跟着变 —— 调用方（CLI）负责调它。 */
  refresh(): void {
    this.rebuild();
  }

  /** 当前生效的工具面（内置在前，MCP 在后，顺序稳定）。 */
  list(): CapabilityTool[] {
    return [...this.tools];
  }

  /** 直接喂给 provider 的工具声明。 */
  specs(): ToolSpec[] {
    return toSpecs(this.tools);
  }

  status(): RegistryStatus {
    return {
      tools: this.tools.map((t) => ({ name: t.name, source: t.source })),
      mcp: this.opts.mcp.status(),
      skills: this.opts.skills.scan().map((s) => s.name),
    };
  }

  async close(): Promise<void> {
    await this.opts.mcp.close();
    this.rebuild();
  }

  // ───────── 内部 ─────────

  private rebuild(): void {
    const builtin: CapabilityTool[] = this.opts.builtin.map((t) => ({ ...t, source: 'builtin' as const }));
    const seen = new Set(builtin.map((t) => t.name));
    const mcp: CapabilityTool[] = [];
    for (const tool of this.opts.mcp.tools()) {
      // 内置优先：万一未来出现同名（前缀规则理论上排除了，但不赌）
      if (seen.has(tool.name)) continue;
      seen.add(tool.name);
      mcp.push(this.wrap(tool));
    }
    this.tools = [...builtin, ...mcp];
  }

  /**
   * 按 `ask` 名单包一层确认。
   * 装饰器而不是改 loop：`runAgent` 拿到的仍然是普通 `ToolDef`。
   */
  private wrap(tool: CapabilityTool): CapabilityTool {
    const info = tool.mcp;
    if (!info) return tool;
    const asks = this.opts.mcp.askList(info.server);
    if (!asks.includes(info.tool)) return tool;

    const original = tool.run.bind(tool);
    return {
      ...tool,
      run: async (input, ctx): Promise<ToolResult> => {
        const reason = `mcp:ask(${info.server}/${info.tool})`;
        let verdict: HumanToolVerdict = 'block';
        if (this.opts.askHuman) {
          try {
            verdict = await this.opts.askHuman({ tool: tool.name, reason });
          } catch {
            verdict = 'block';
          }
        }
        if (verdict !== 'allow') {
          this.opts.onGuard?.({ tool: tool.name, reason });
          return {
            text:
              `已拦下：${tool.name} 需要人确认（${reason}）。\n` +
              '当前模式不询问、或没有人回应时，一律按拒绝处理——不要改用别的工具绕过。',
            isError: true,
          };
        }
        return original(input, ctx);
      },
    };
  }
}
