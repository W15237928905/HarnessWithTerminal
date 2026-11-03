/**
 * 终端层公开 API —— 全项目唯一允许被 harness 引用的入口。
 *
 * 依赖方向（架构约束）：
 *   cli ──► terminal
 *   cli ──► harness
 *   harness ──► terminal（只经本文件）
 *   terminal  ──✗──►  harness
 */

export type {
  Origin,
  Detection,
  SessionStateKind,
  SessionStatus,
  ShellSpec,
  Snapshot,
  OscKind,
  OscEvent,
} from './types.js';

export { OscScanner, parseOscBody, decodeOscEscapes } from './osc.js';
export { ScreenModel } from './screen.js';
export { SessionStateMachine, inferWaitingForInput, lastNonEmptyLine } from './state.js';
export { PtyProcess, resolveShell, findOnPath, findShellIntegration, type ResolvedShell } from './pty.js';
export {
  baseEnvSnapshot,
  composeEnv,
  envFingerprint,
  isSecretEnvName,
  loadEnvFile,
  mergeEnv,
  type ComposedEnv,
  type ComposeEnvOptions,
  type EnvFile,
  type EnvProfile,
} from './env.js';
export {
  TerminalSession,
  type ReadOptions,
  type SessionEvent,
  type SessionEventType,
  type SessionMeta,
  type SubmitResult,
  type SubmitHookDecision,
  type SubmitHookRequest,
  type BeforeSubmit,
} from './session.js';
export {
  TerminalManager,
  type TerminalInfo,
  type ManagerEventType,
  type CreateOptions,
  type ManagerOptions,
} from './manager.js';
export {
  EventLog,
  fileSink,
  dirSink,
  memorySink,
  mergeLogs,
  timelineToJSONL,
  type TermEvent,
  type TermEventType,
  type EventLogOptions,
} from './events.js';
export {
  FloorControl,
  type FloorOwner,
  type Lease,
  type FloorEvent,
  type FloorEventType,
  type FloorSnapshot,
  type FloorOptions,
  type RequestOptions,
  type RequestResult,
} from './floor.js';
