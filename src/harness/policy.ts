/**
 * Policy：协作模式的**策略层**（T4）。
 *
 * 终端层只提供「提交前有个钩子」，这里决定「什么模式下允许提交、危险命令怎么处理」。
 * 四种模式的参数化见 docs/harness/tools.md、docs/usage/guide.md。
 *
 * | 模式 | agent 能自己提交 | 危险命令 | 人的角色 |
 * |---|---|---|---|
 * | delegate 委托 | ✅ | 直接拦（人只在旁边看） | 监督 |
 * | share    共享 | ✅ | 询问人（可放行/改写） | 共同操作 |
 * | propose  提案 | ❌（只预填草稿） | 交给人 | 审阅后放行 |
 * | observe  观察 | ❌ | 交给人 | 自己操作 |
 */

import { CommandGuard } from './guard.js';
import type { BeforeSubmit, SubmitHookDecision, SubmitHookRequest } from '../terminal/index.js';

export type Mode = 'delegate' | 'share' | 'propose' | 'observe';

export interface ModeProfile {
  label: string;
  /** agent 能否自己按下回车 */
  agentMaySubmit: boolean;
  /** 命中 danger 级命令时的处理 */
  dangerPolicy: 'ask' | 'block' | 'allow';
  /** agent 申请控制权时的租约时长（0 = 不需要租约） */
  leaseMs: number;
}

export const MODE_PROFILES: Record<Mode, ModeProfile> = {
  delegate: { label: '委托', agentMaySubmit: true, dangerPolicy: 'block', leaseMs: 600_000 },
  share: { label: '共享', agentMaySubmit: true, dangerPolicy: 'ask', leaseMs: 120_000 },
  propose: { label: '提案', agentMaySubmit: false, dangerPolicy: 'block', leaseMs: 0 },
  observe: { label: '观察', agentMaySubmit: false, dangerPolicy: 'block', leaseMs: 0 },
};

export function isMode(value: string): value is Mode {
  return Object.hasOwn(MODE_PROFILES, value);
}

export type HumanVerdict = 'allow' | 'block' | { rewrite: string };

export interface AskRequest {
  text: string;
  reason: string;
  ruleId?: string;
  /** guard 建议的安全替代写法 */
  suggested?: string;
}

export interface PolicyOptions {
  mode?: Mode;
  guard?: CommandGuard;
  /** 需要人确认时调用；没提供则按 block 处理（fail-closed） */
  askHuman?: (req: AskRequest) => Promise<HumanVerdict> | HumanVerdict;
  /** propose 模式：把 agent 想执行的命令交给 UI 预填 */
  onPropose?: (text: string, reason: string, terminalId: string) => void;
  /** 被拦截/改写时回调，便于 CLI 打印 */
  onGuardEvent?: (info: { action: 'block' | 'rewrite'; reason: string; text: string }) => void;
}

export class Policy {
  private currentMode: Mode;
  private readonly guard: CommandGuard;
  private readonly askHuman: ((req: AskRequest) => Promise<HumanVerdict> | HumanVerdict) | undefined;
  private readonly onPropose: ((text: string, reason: string, terminalId: string) => void) | undefined;
  private readonly onGuardEvent:
    | ((info: { action: 'block' | 'rewrite'; reason: string; text: string }) => void)
    | undefined;

  constructor(opts: PolicyOptions = {}) {
    if (opts.mode !== undefined && !isMode(opts.mode)) throw new Error(`未知模式：${opts.mode}`);
    this.currentMode = opts.mode ?? 'share';
    this.guard = opts.guard ?? new CommandGuard();
    this.askHuman = opts.askHuman;
    this.onPropose = opts.onPropose;
    this.onGuardEvent = opts.onGuardEvent;
  }

  get mode(): Mode {
    return this.currentMode;
  }

  get profile(): ModeProfile {
    return MODE_PROFILES[this.currentMode];
  }

  /** 切换模式（CLI 的 `/mode` 调用这里）。 */
  setMode(mode: Mode): void {
    this.currentMode = mode;
  }

  get commandGuard(): CommandGuard {
    return this.guard;
  }

  /** 状态行用的一行摘要。 */
  describe(): string {
    const p = this.profile;
    return `mode=${this.currentMode}(${p.label}) submit=${p.agentMaySubmit ? 'agent' : 'human-only'} danger=${p.dangerPolicy}`;
  }

  /** 可直接交给 `session.setBeforeSubmit()` 的钩子。 */
  get hook(): BeforeSubmit {
    return (req: SubmitHookRequest) => this.beforeSubmit(req);
  }

  /** 装配到一个会话上（钩子 + 租约时长）。 */
  attach(session: {
    setBeforeSubmit(hook: BeforeSubmit | undefined): void;
    setLeaseMs(ms: number | undefined): void;
  }): void {
    session.setBeforeSubmit(this.hook);
    session.setLeaseMs(this.profile.leaseMs > 0 ? this.profile.leaseMs : undefined);
  }

  /**
   * 核心判定。必须保持「可解释」：每个 block 都要说清是模式拦的还是规则拦的。
   */
  async beforeSubmit(req: SubmitHookRequest): Promise<SubmitHookDecision> {
    const profile = this.profile;

    // PTY 和 readline 都会解释控制字符。只允许单行文本进入审批或提案。
    if (/[\x00-\x1f\x7f-\x9f]/.test(req.text)) {
      const reason = 'guard:single-line（命令含换行或控制字符，请拆成单行）';
      this.onGuardEvent?.({ action: 'block', reason, text: req.text });
      return { action: 'block', reason };
    }

    // ① 模式是否允许 agent 自己提交
    if (!profile.agentMaySubmit) {
      const reason = `mode:${this.currentMode}`;
      if (this.currentMode === 'propose') this.onPropose?.(req.text, reason, req.terminalId);
      this.onGuardEvent?.({ action: 'block', reason, text: req.text });
      return { action: 'block', reason };
    }

    // ② 命令规则
    const decision = this.guard.evaluate(req.text);
    if (decision.action === 'allow') return { action: 'allow' };

    if (decision.action === 'block') {
      const reason = `guard:${decision.ruleId ?? 'deny'}（${decision.reason ?? '危险命令'}）`;
      this.onGuardEvent?.({ action: 'block', reason, text: req.text });
      return { action: 'block', reason };
    }

    // ③ danger：按模式处理
    if (profile.dangerPolicy === 'allow') return { action: 'allow' };
    if (profile.dangerPolicy === 'block') {
      const reason = `guard:${decision.ruleId ?? 'danger'}（${decision.reason ?? '需确认'}；当前模式不询问）`;
      this.onGuardEvent?.({ action: 'block', reason, text: req.text });
      return { action: 'block', reason };
    }

    // ask：交给人
    if (!this.askHuman) {
      const reason = `guard:${decision.ruleId ?? 'danger'}（${decision.reason ?? '需确认'}；无人可询问，按拒绝处理）`;
      this.onGuardEvent?.({ action: 'block', reason, text: req.text });
      return { action: 'block', reason };
    }

    let verdict: HumanVerdict;
    try {
      verdict = await this.askHuman({
        text: req.text,
        reason: decision.reason ?? '需确认',
        ...(decision.ruleId !== undefined ? { ruleId: decision.ruleId } : {}),
        ...(decision.rewrite !== undefined ? { suggested: decision.rewrite } : {}),
      });
    } catch {
      const reason = `guard:${decision.ruleId ?? 'danger'}（询问失败，按拒绝处理）`;
      this.onGuardEvent?.({ action: 'block', reason, text: req.text });
      return { action: 'block', reason };
    }

    if (profile !== this.profile) return { action: 'block', reason: 'mode:changed-during-confirmation' };
    if (verdict === 'allow') return { action: 'allow' };
    if (verdict === 'block') {
      const reason = `guard:${decision.ruleId ?? 'danger'}（用户拒绝）`;
      this.onGuardEvent?.({ action: 'block', reason, text: req.text });
      return { action: 'block', reason };
    }
    this.onGuardEvent?.({ action: 'rewrite', reason: '用户改写', text: req.text });
    return { action: 'rewrite', text: verdict.rewrite };
  }

  /**
   * 非终端工具的确认通道（M2 / T12：MCP 的 `ask` 名单走这里）。
   *
   * 语义与终端 danger 保持一致，**fail-closed**：
   *  - `share`（dangerPolicy=ask）→ 问人；
   *  - 其它模式（delegate / propose / observe）→ 直接拦，不打扰人；
   *  - 没有 askHuman（非交互环境）→ 拦。
   *
   * 工具调用没有「改写」这一档，`{rewrite}` 一律按 block 处理。
   */
  async confirmTool(req: { tool: string; reason?: string }): Promise<'allow' | 'block'> {
    const profile = this.profile;
    const reason = req.reason ?? `工具调用需要确认（${req.tool}）`;

    if (profile.dangerPolicy !== 'ask') {
      this.onGuardEvent?.({ action: 'block', reason: `mode:${this.currentMode}（当前模式不询问工具调用）`, text: req.tool });
      return 'block';
    }
    if (!this.askHuman) {
      this.onGuardEvent?.({ action: 'block', reason: '无人可询问，按拒绝处理', text: req.tool });
      return 'block';
    }
    try {
      const verdict = await this.askHuman({ text: req.tool, reason });
      if (verdict === 'allow' && profile === this.profile) return 'allow';
      this.onGuardEvent?.({ action: 'block', reason: '用户拒绝', text: req.tool });
      return 'block';
    } catch {
      this.onGuardEvent?.({ action: 'block', reason: '询问失败，按拒绝处理', text: req.tool });
      return 'block';
    }
  }
}
