/**
 * CommandGuard：危险命令的**规则层**（T5）。
 *
 * 只回答一个问题：这条命令该 `allow` / `ask` / `block`，要不要改写成更安全的版本。
 * 它不做决定——决定由 `harness/policy.ts` 根据当前模式给出（见 docs/harness/tools.md）。
 *
 * 设计取「够用且可解释」：
 *  - 规则是**声明式**的（id / level / 正则 / 原因），方便在论文里逐条列出来；
 *  - 不做 shell 解析（那是 VS Code 用 tree-sitter 干的事），只做「显著危险形态」的识别；
 *  - 默认 fail-closed：命中 `deny` 一律 block，命中 `danger` 一律 ask。
 */

export type GuardAction = 'allow' | 'ask' | 'block';
export type GuardLevel = 'deny' | 'danger' | 'warn';

export interface GuardRule {
  id: string;
  level: GuardLevel;
  pattern: RegExp;
  reason: string;
  /** 命中后建议改写成什么（固定替换或函数） */
  rewrite?: string | ((command: string) => string);
}

export interface GuardContext {
  workspaceRoot?: string;
  cwd?: string;
}

export interface GuardDecision {
  action: GuardAction;
  ruleId?: string;
  reason?: string;
  rewrite?: string;
}

/**
 * 默认规则集。
 *
 * `deny`  = 直接拒绝（不可挽回、几乎不可能是正常开发需要）
 * `danger`= 需要人确认（可能是正常的，例如删构建目录）
 * `warn`  = 记录但不拦（只用于统计/日志）
 */
export const DEFAULT_RULES: GuardRule[] = [
  // ── 直接拒绝 ─────────────────────────────────────────────
  {
    id: 'deny.rm-root',
    level: 'deny',
    pattern: /\brm\s+(-[a-zA-Z]*\s+)*(-[a-zA-Z]*[rf][a-zA-Z]*\s+)*\/(\s|$|\*)/,
    reason: '删除根目录',
  },
  {
    id: 'deny.rm-home',
    level: 'deny',
    pattern: /\brm\s+(-[a-zA-Z]*\s+)*(-[a-zA-Z]*[rf][a-zA-Z]*\s+)*~(\s|\/|$)/,
    reason: '删除用户主目录',
  },
  {
    id: 'deny.mkfs',
    level: 'deny',
    pattern: /\b(mkfs(\.[a-z0-9]+)?|format\s+[a-z]:|diskpart)\b/i,
    reason: '格式化 / 分区操作',
  },
  {
    id: 'deny.dd',
    level: 'deny',
    pattern: /\bdd\s+[^|]*\bof=\/dev\/(sd|nvme|disk)/i,
    reason: '直接写块设备',
  },
  {
    id: 'deny.power',
    level: 'deny',
    pattern: /\b(shutdown|reboot|halt|poweroff)\b/i,
    reason: '关机 / 重启',
  },
  {
    id: 'deny.fork-bomb',
    level: 'deny',
    pattern: /:\s*\(\s*\)\s*\{.*\}\s*;\s*:/,
    reason: 'fork bomb',
  },

  // ── 需要人确认 ────────────────────────────────────────────
  {
    id: 'danger.rm-rf',
    level: 'danger',
    pattern: /\brm\s+(-[a-zA-Z]+\s+)*(-[a-zA-Z]*[rf][a-zA-Z]*\s+)+/,
    reason: '递归/强制删除',
  },
  {
    id: 'danger.rm-recurse-ps',
    level: 'danger',
    pattern: /\bRemove-Item\b[^|;]*-Recurse/i,
    reason: 'PowerShell 递归删除',
  },
  {
    id: 'danger.del-sq',
    level: 'danger',
    pattern: /\b(del|erase|rd|rmdir)\s+\/[sq]/i,
    reason: 'Windows 静默删除',
  },
  {
    id: 'danger.git-reset-hard',
    level: 'danger',
    pattern: /\bgit\s+reset\s+--hard\b/,
    reason: '丢弃未提交改动',
  },
  {
    id: 'danger.git-clean-fd',
    level: 'danger',
    pattern: /\bgit\s+clean\s+-[a-zA-Z]*[fd]/,
    reason: '删除未跟踪文件',
  },
  {
    id: 'danger.git-push-force',
    level: 'danger',
    pattern: /\bgit\s+push\b[^|;]*\s(--force|-f)(\s|$)/,
    reason: '强推可能覆盖远端历史',
    rewrite: (cmd) =>
      cmd.replace(/\s(--force|-f)(\s|$)/, ' --force-with-lease$2'),
  },
  {
    id: 'danger.curl-pipe-shell',
    level: 'danger',
    pattern: /\b(curl|wget)\b[^|]*\|\s*(sudo\s+)?(sh|bash|zsh|pwsh|powershell)\b/i,
    reason: '把网络脚本直接交给 shell 执行',
  },
  {
    id: 'danger.sudo',
    level: 'danger',
    pattern: /\b(sudo|runas)\b/i,
    reason: '提权执行',
  },
  {
    id: 'danger.npm-publish',
    level: 'danger',
    pattern: /\b(npm|yarn|pnpm)\s+publish\b/,
    reason: '发布到公共仓库',
  },
  {
    id: 'danger.cd-outside',
    level: 'danger',
    pattern: /\bcd\s+(\.\.|[A-Za-z]:[\\/])/,
    reason: '切换到工作区之外',
  },
  {
    id: 'danger.write-outside',
    level: 'danger',
    // 排除 2>/dev/null 这类常见写法（`>` 前面是数字或另一个 `>`）
    pattern: /(^|[^0-9>])>\s*(\.\.[\\/]|[A-Za-z]:[\\/])/,
    reason: '把输出写到工作区之外的绝对/上级路径',
  },
  {
    id: 'danger.chmod-777',
    level: 'danger',
    pattern: /\bchmod\s+(-R\s+)?777\b/,
    reason: '打开全部权限',
  },

  // ── 只记录不拦 ────────────────────────────────────────────
  {
    id: 'warn.global-install',
    level: 'warn',
    pattern: /\b(npm|pnpm|yarn)\s+(i|install|add)\s+(-g|--global)\b/,
    reason: '全局安装，会改动机器环境',
  },
  {
    id: 'warn.docker',
    level: 'warn',
    pattern: /\bdocker\s+(run|rm|system|volume)\b/,
    reason: '容器操作',
  },
  {
    id: 'warn.pip-install',
    level: 'warn',
    pattern: /\b(pip|pip3|uv)\s+(install|add)\b/,
    reason: '安装依赖',
  },
];

export class CommandGuard {
  private readonly rules: GuardRule[];

  constructor(rules: GuardRule[] = DEFAULT_RULES) {
    this.rules = rules;
  }

  listRules(): readonly GuardRule[] {
    return this.rules;
  }

  /**
   * 评估一条**待提交**的命令。
   * 优先级：deny > danger > warn > allow。命中第一条即返回。
   */
  evaluate(command: string, _ctx: GuardContext = {}): GuardDecision {
    const cmd = command.trim();
    if (cmd === '') return { action: 'allow' };

    for (const rule of this.rules) {
      // 每次重置 lastIndex，避免全局正则带状态
      rule.pattern.lastIndex = 0;
      if (!rule.pattern.test(cmd)) continue;

      const base = { ruleId: rule.id, reason: rule.reason };
      if (rule.level === 'deny') return { action: 'block', ...base };
      if (rule.level === 'danger') {
        const rewrite = typeof rule.rewrite === 'function' ? rule.rewrite(cmd) : rule.rewrite;
        return { action: 'ask', ...base, ...(rewrite !== undefined && rewrite !== cmd ? { rewrite } : {}) };
      }
      // warn：记录后继续找更严重的规则
      // （不 return，让 deny/danger 有机会命中）
    }

    return { action: 'allow' };
  }
}
