/** 一次用户任务。每次交还都换一个信号，旧的异步操作永远无法恢复写权限。 */
export class RunControl {
  private plan = new AbortController();
  private hold?: Promise<void>;
  private release?: () => void;

  get signal(): AbortSignal { return this.plan.signal; }
  get paused(): boolean { return this.hold !== undefined; }

  pause(): void {
    if (this.hold) return;
    this.hold = new Promise<void>(resolve => { this.release = resolve; });
    this.plan.abort();
  }

  resume(): void {
    if (!this.hold) return;
    this.plan = new AbortController();
    this.hold = undefined;
    this.release?.();
    this.release = undefined;
  }

  async ready(): Promise<void> {
    while (this.hold) await this.hold;
  }
}
