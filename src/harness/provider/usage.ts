/** 一次请求内的 usage 是累计快照。有些帧只给一项，缺失项在旧录像中为 0。 */
export class UsageCounter {
  private input = 0;
  private output = 0;
  private totalInput = 0;
  private totalOutput = 0;

  beginRequest(): void {
    this.input = this.output = 0;
  }

  observe(snapshot: { inputTokens?: number; outputTokens?: number }): void {
    const nextInput = snapshot.inputTokens ?? 0;
    const nextOutput = snapshot.outputTokens ?? 0;
    if (Number.isFinite(nextInput) && nextInput > this.input) {
      this.totalInput += nextInput - this.input;
      this.input = nextInput;
    }
    if (Number.isFinite(nextOutput) && nextOutput > this.output) {
      this.totalOutput += nextOutput - this.output;
      this.output = nextOutput;
    }
  }

  totals(): { inputTokens: number; outputTokens: number } {
    return { inputTokens: this.totalInput, outputTokens: this.totalOutput };
  }
}
