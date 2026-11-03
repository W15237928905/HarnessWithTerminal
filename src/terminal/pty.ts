/**
 * PTY 进程封装。
 *
 * 全项目**只有这里**允许创建 PTY（架构约束 1）。其他任何地方出现 pty.spawn 都是 bug。
 *
 * Windows 注意：
 *  - node-pty 在 Windows 上走 ConPTY，自带预编译，不需要 node-gyp。
 *  - kill() 时 conpty_console_list_agent 可能抛 `AttachConsole failed`，这是已知问题，
 *    必须 try/catch，否则退出路径会污染日志。
 */

import { spawn, type IPty } from 'node-pty';
import { execSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { ShellSpec } from './types.js';

export interface ResolvedShell {
  file: string;
  args: string[];
  /** 该 shell 是否有官方的 shell integration 脚本可用 */
  supportsIntegration: boolean;
  /** 实际注入的脚本路径（没注入则为 null） */
  integrationScript: string | null;
}

// ───────────────────── shell integration 定位（带缓存） ─────────────────────

const siCache = new Map<string, string | null>();

/**
 * 找 VS Code 的 shell integration 脚本。
 * 用 `code --locate-shell-integration-path <shell>`（脚本是 MIT 许可，可原样使用）。
 * 设 HARNESS_SI=0 可整体关闭。
 */
export function findShellIntegration(shell: 'pwsh' | 'bash' | 'zsh' | 'fish'): string | null {
  if (process.env['HARNESS_SI'] === '0') return null;
  if (siCache.has(shell)) return siCache.get(shell) ?? null;

  let found: string | null = null;
  try {
    const out = execSync(`code --locate-shell-integration-path ${shell}`, {
      encoding: 'utf8',
      timeout: 15000,
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (out && existsSync(out)) found = out;
  } catch {
    found = null;
  }
  siCache.set(shell, found);
  return found;
}


/** 在 PATH 里找一个可执行文件（不 spawn，避免额外子进程）。 */
export function findOnPath(name: string, exts = process.platform === 'win32' ? ['.exe', '.cmd', ''] : ['']): string | null {
  const path = process.env['PATH'] ?? process.env['Path'] ?? '';
  const dirs = path.split(process.platform === 'win32' ? ';' : ':');
  for (const dir of dirs) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = join(dir, name + ext);
      try {
        if (existsSync(p)) return p;
      } catch {
        /* 忽略权限问题 */
      }
    }
  }
  return null;
}

export function resolveShell(spec: ShellSpec = {}): ResolvedShell {
  if (spec.file) {
    return { file: spec.file, args: spec.args ?? [], supportsIntegration: false, integrationScript: null };
  }

  const override = process.env['HARNESS_SHELL'];
  if (override) {
    return { file: override, args: spec.args ?? [], supportsIntegration: true, integrationScript: null };
  }

  const wantSi = spec.shellIntegration !== false;

  if (process.platform === 'win32') {
    // 优先 PowerShell 7：Windows 上唯一被 VS Code shell integration 支持的 shell
    const pwsh = findOnPath('pwsh');
    if (pwsh) {
      const si = wantSi ? findShellIntegration('pwsh') : null;
      const siArgs = si ? ['-NoExit', '-Command', `. "${si}"`] : [];
      return {
        file: pwsh,
        args: ['-NoLogo', ...siArgs, ...(spec.args ?? [])],
        supportsIntegration: true,
        integrationScript: si,
      };
    }
    const winps = findOnPath('powershell');
    if (winps) {
      const si = wantSi ? findShellIntegration('pwsh') : null;
      const siArgs = si ? ['-NoExit', '-Command', `. "${si}"`] : [];
      return {
        file: winps,
        args: ['-NoLogo', ...siArgs, ...(spec.args ?? [])],
        supportsIntegration: true,
        integrationScript: si,
      };
    }
    // 兜底：cmd.exe 没有 shell integration，只能靠启发式
    return {
      file: process.env['ComSpec'] ?? 'cmd.exe',
      args: spec.args ?? [],
      supportsIntegration: false,
      integrationScript: null,
    };
  }

  const sh = process.env['SHELL'] ?? '/bin/bash';
  return { file: sh, args: spec.args ?? [], supportsIntegration: true, integrationScript: null };
}

export type DataListener = (chunk: string) => void;
export type ExitListener = (info: { exitCode: number; signal?: number }) => void;

export class PtyProcess {
  readonly proc: IPty;
  private dataListeners = new Set<DataListener>();
  private exitListeners = new Set<ExitListener>();
  private exited = false;

  constructor(shell: ResolvedShell, spec: ShellSpec = {}) {
    // `spec.env` 是**完整**环境（由 Manager 按 L0–L2 合并好）；没给才退回进程 env。
    // 注意：不要再写 `{...process.env, ...spec.env}` —— 那会把进程里的密钥变量又混回来。
    const source = spec.env ?? process.env;
    const env: Record<string, string> = {};
    for (const [k, v] of Object.entries(source)) {
      if (typeof v === 'string') env[k] = v;
    }
    env['TERM'] = env['TERM'] ?? 'xterm-256color';
    env['TERM_PROGRAM'] = 'harness-with-terminal';

    this.proc = spawn(shell.file, shell.args, {
      name: 'xterm-256color',
      cols: spec.cols ?? 120,
      rows: spec.rows ?? 30,
      cwd: spec.cwd ?? process.cwd(),
      env,
      // Windows: 用 ConPTY（node-pty 默认行为）
    });

    this.proc.onData((d) => {
      for (const fn of this.dataListeners) fn(d);
    });
    this.proc.onExit(({ exitCode, signal }) => {
      this.exited = true;
      for (const fn of this.exitListeners) fn({ exitCode, signal });
    });
  }

  get pid(): number {
    return this.proc.pid;
  }

  get isExited(): boolean {
    return this.exited;
  }

  onData(fn: DataListener): () => void {
    this.dataListeners.add(fn);
    return () => this.dataListeners.delete(fn);
  }

  onExit(fn: ExitListener): () => void {
    this.exitListeners.add(fn);
    return () => this.exitListeners.delete(fn);
  }

  write(data: string): void {
    if (this.exited) return;
    this.proc.write(data);
  }

  resize(cols: number, rows: number): void {
    if (this.exited) return;
    try {
      this.proc.resize(cols, rows);
    } catch {
      /* resize 在进程将死时可能抛，忽略 */
    }
  }

  /** 向子进程发 SIGINT（等价于真的按 Ctrl-C）。 */
  interrupt(): void {
    if (this.exited) return;
    try {
      this.proc.kill('SIGINT');
    } catch {
      /* 某些平台不支持带信号 kill，退化为写 ^C */
      this.write('\x03');
    }
  }

  kill(): void {
    if (this.exited) return;
    try {
      this.proc.kill();
    } catch {
      /* 已知问题：ConPTY 退出路径会抛 AttachConsole failed，吞掉 */
    }
  }
}
