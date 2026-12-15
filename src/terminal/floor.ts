/**
 * FloorControl：终端控制权的机制层（T2）。
 *
 * 语义（见 docs/architecture/collaboration.md、docs/usage/guide.md）：
 *  - 终端同一时刻只能有一个「持有者」：`none` / `agent` / `human`。
 *  - Agent 是主要使用者，所以它通过 `request()` 申请，拿到**带租约**的持有权；
 *    租约到期自动归还，避免 agent 卡死后一直占着终端。
 *  - **人永远可以抢占**（`preempt()`），这是课题的核心：人不需要申请，也不需要等待。
 *  - 人交还（`handback()`）后回到 `none`，agent 可以再次申请。
 *
 * 这一层只提供**机制**，不决定策略：
 *  - 「什么模式下允许 agent 自己提交」是 policy 的事（T4）；
 *  - 「提交前要不要拦」是 guard 的事（T5）。
 *
 * 时间可注入（`now`），所以租约过期可以在测试里精确验证，不依赖真实定时器。
 */

export type FloorOwner = 'none' | 'agent' | 'human';

export interface Lease {
  readonly id: string;
  readonly owner: 'agent';
  readonly grantedAt: number;
  readonly expiresAt: number;
}

export type FloorEventType =
  | 'granted'
  | 'renewed'
  | 'released'
  | 'preempted'
  | 'expired'
  | 'denied'
  | 'handback';

export interface FloorEvent {
  type: FloorEventType;
  at: number;
  owner: FloorOwner;
  leaseId?: string;
  reason?: string;
}

export interface FloorSnapshot {
  owner: FloorOwner;
  leaseId?: string;
  /** 租约剩余毫秒（只有 agent 持有时才有意义） */
  remainingMs?: number;
  /** 距上次控制权变更过了多久 */
  sinceMs: number;
  /** 累计变更次数（含 denied） */
  changes: number;
}

export interface FloorOptions {
  now?: () => number;
  /** agent 申请时的默认租约时长 */
  leaseMs?: number;
  onEvent?: (e: FloorEvent) => void;
}

export interface RequestOptions {
  leaseMs?: number;
  reason?: string;
}

export interface RequestResult {
  granted: boolean;
  owner: FloorOwner;
  lease?: Lease;
  reason?: string;
}

const DEFAULT_LEASE_MS = 120_000;

export class FloorControl {
  private currentOwner: FloorOwner = 'none';
  private currentLease: Lease | null = null;
  private leaseSeq = 0;
  private changedAt: number;
  private changeCount = 0;
  private readonly now: () => number;
  private readonly defaultLeaseMs: number;
  private readonly onEvent: ((e: FloorEvent) => void) | undefined;

  constructor(opts: FloorOptions = {}) {
    this.now = opts.now ?? Date.now;
    this.defaultLeaseMs = opts.leaseMs ?? DEFAULT_LEASE_MS;
    this.onEvent = opts.onEvent;
    this.changedAt = this.now();
  }

  // ───────────────────────── 查询 ─────────────────────────

  /** 当前持有者（会先检查租约是否过期）。 */
  get owner(): FloorOwner {
    this.expireIfNeeded();
    return this.currentOwner;
  }

  /** 当前租约快照（无租约时为 null）。 */
  get lease(): Lease | null {
    this.expireIfNeeded();
    return this.currentLease;
  }

  snapshot(): FloorSnapshot {
    this.expireIfNeeded();
    const at = this.now();
    const s: FloorSnapshot = {
      owner: this.currentOwner,
      sinceMs: at - this.changedAt,
      changes: this.changeCount,
    };
    if (this.currentLease) {
      s.leaseId = this.currentLease.id;
      s.remainingMs = Math.max(0, this.currentLease.expiresAt - at);
    }
    return s;
  }

  // ───────────────────────── Agent 侧 ─────────────────────────

  /**
   * 申请控制权。
   * - `none` → 授予并返回租约
   * - `agent` → 续租（租约 id 不变）
   * - `human` → 拒绝（人持有期间 agent 不能写）
   */
  request(opts: RequestOptions = {}): RequestResult {
    this.expireIfNeeded();
    const at = this.now();

    if (this.currentOwner === 'human') {
      this.emit({
        type: 'denied',
        at,
        owner: 'human',
        reason: 'human-owns',
        ...(opts.reason !== undefined ? { note: opts.reason } : {}),
      });
      return { granted: false, owner: 'human', reason: 'human-owns' };
    }

    if (this.currentOwner === 'agent' && this.currentLease) {
      const leaseMs = opts.leaseMs ?? this.defaultLeaseMs;
      const renewed: Lease = {
        id: this.currentLease.id,
        owner: 'agent',
        grantedAt: this.currentLease.grantedAt,
        expiresAt: at + leaseMs,
      };
      this.currentLease = renewed;
      this.changedAt = at;
      this.changeCount++;
      this.emit({ type: 'renewed', at, owner: 'agent', leaseId: renewed.id });
      return { granted: true, owner: 'agent', lease: renewed };
    }

    const leaseMs = opts.leaseMs ?? this.defaultLeaseMs;
    const lease: Lease = {
      id: `l_${++this.leaseSeq}`,
      owner: 'agent',
      grantedAt: at,
      expiresAt: at + leaseMs,
    };
    this.currentOwner = 'agent';
    this.currentLease = lease;
    this.changedAt = at;
    this.changeCount++;
    this.emit({ type: 'granted', at, owner: 'agent', leaseId: lease.id });
    return { granted: true, owner: 'agent', lease };
  }

  /** 主动交还。只有当前租约匹配才生效。 */
  release(leaseId?: string): boolean {
    this.expireIfNeeded();
    if (this.currentOwner !== 'agent' || !this.currentLease) return false;
    if (leaseId !== undefined && leaseId !== this.currentLease.id) return false;
    const id = this.currentLease.id;
    const at = this.now();
    this.currentOwner = 'none';
    this.currentLease = null;
    this.changedAt = at;
    this.changeCount++;
    this.emit({ type: 'released', at, owner: 'none', leaseId: id });
    return true;
  }

  // ───────────────────────── 人侧 ─────────────────────────

  /**
   * 抢占。**人永远可以抢占**，不需要理由，也不需要等待。
   * 返回是否真的发生了变更（已经由人持有时返回 false）。
   */
  preempt(reason = 'human-input'): boolean {
    this.expireIfNeeded();
    if (this.currentOwner === 'human') return false;
    const at = this.now();
    const previous = this.currentOwner;
    const leaseId = this.currentLease?.id;
    this.currentOwner = 'human';
    this.currentLease = null;
    this.changedAt = at;
    this.changeCount++;
    this.emit({
      type: 'preempted',
      at,
      owner: 'human',
      ...(leaseId !== undefined ? { leaseId } : {}),
      reason: `${reason}${previous === 'none' ? ' (was none)' : ''}`,
    });
    return true;
  }

  /** 人交还控制权（回到 none，agent 可重新申请）。 */
  handback(reason = 'handback'): boolean {
    this.expireIfNeeded();
    if (this.currentOwner !== 'human') return false;
    const at = this.now();
    this.currentOwner = 'none';
    this.changedAt = at;
    this.changeCount++;
    this.emit({ type: 'handback', at, owner: 'none', reason });
    return true;
  }

  // ───────────────────────── 内部 ─────────────────────────

  /** 供外部驱动（例如会话在轮询时调用），检查租约是否过期。 */
  tick(): void {
    this.expireIfNeeded();
  }

  private expireIfNeeded(): void {
    if (this.currentOwner !== 'agent' || !this.currentLease) return;
    const at = this.now();
    if (at < this.currentLease.expiresAt) return;
    const id = this.currentLease.id;
    this.currentOwner = 'none';
    this.currentLease = null;
    this.changedAt = at;
    this.changeCount++;
    this.emit({ type: 'expired', at, owner: 'none', leaseId: id });
  }

  private emit(e: FloorEvent): void {
    try {
      this.onEvent?.(e);
    } catch {
      /* 监听器异常不影响控制权状态 */
    }
  }
}
