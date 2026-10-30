/**
 * 终端层公共类型。
 *
 * 这一层不认识 LLM、不认识 message、不认识 token —— 只认识「终端现在是什么状态」。
 */

/** 谁在写：agent 还是人。 */
export type Origin = 'agent' | 'human';

/** 状态判定来源：来自 shell integration 的 OSC 序列，还是启发式。 */
export type Detection = 'osc' | 'heuristic';

/**
 * 会话状态。
 * - starting：进程刚起来
 * - prompt：shell 在等命令（可以打字）
 * - running：命令正在执行
 * - done：命令刚结束，还没回到 prompt
 * - exited：shell 进程已退出
 */
export type SessionStateKind = 'starting' | 'prompt' | 'running' | 'done' | 'exited';

export interface ShellSpec {
  file?: string;
  args?: string[];
  cwd?: string;
  env?: Record<string, string>;
  cols?: number;
  rows?: number;
  /**
   * 是否尝试注入 shell integration 脚本（默认 true）。
   * 注入成功后命令边界、退出码、cwd 都来自 OSC 事件而不是启发式。
   */
  shellIntegration?: boolean;
}

export interface SessionStatus {
  state: SessionStateKind;
  /** 来自 OSC 633;P;Cwd 或 1337;CurrentDir */
  cwd?: string;
  /** 来自 OSC 633;E（精确命令行），比从屏幕扒可靠 */
  command?: string;
  /** 来自 OSC 633;D */
  exitCode?: number;
  /** 进程级判断：子进程是不是在等人输入 */
  waitingForInput: boolean;
  detectedBy: Detection;
  /** 处于当前状态多久了（ms） */
  stateAgeMs: number;
}

export interface Snapshot extends SessionStatus {
  /** 捕获时的屏幕指纹，用于判断两次快照是否相同 */
  hash: string;
  /** 可见内容（已去掉尾部空行） */
  lines: string[];
  text: string;
  cursor: { x: number; y: number };
  at: number;
}

// ────────────────────────── OSC ──────────────────────────

export type OscKind =
  | 'prompt_start' // 633;A / 133;A
  | 'prompt_end' // 633;B / 133;B
  | 'command_start' // 633;C / 133;C
  | 'command_end' // 633;D[;exit]
  | 'command_line' // 633;E;<cmd>[;<nonce>]
  | 'cwd' // 633;P;Cwd=... / 1337;CurrentDir=...
  | 'property' // 633;P;<Key>=<Value>
  | 'mark'; // 1337;SetMark

export interface OscEvent {
  kind: OscKind;
  /** OSC 编号：633（VS Code）/ 133（FinalTerm）/ 1337（iTerm2） */
  code: number;
  exitCode?: number;
  command?: string;
  cwd?: string;
  key?: string;
  value?: string;
}
