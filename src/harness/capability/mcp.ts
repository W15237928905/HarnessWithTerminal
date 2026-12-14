/**
 * MCP client（M2 / T11）—— **只写 client，server 由别人实现**。
 *
 * 角色对照（docs/handoff/19 §1）：
 *   host   = 我们的 harness 进程（M1 已有：loop + tools + policy）
 *   client = 这个文件（每个 server 一条 stdio 连接，1:1）
 *   server = 外部进程（验收用 `sandbox/mcp-demo-server.mjs` 这个 fixture）
 *
 * 传输：**stdio + 换行分隔的 JSON-RPC 2.0**（不是 LSP 的 Content-Length）。
 * 只实现最小正确集：initialize → notifications/initialized → tools/list → tools/call，
 * 外加 `notifications/tools/list_changed` 的重新 list。
 *
 * 明确不做：resources / prompts / sampling / roots / elicitation / HTTP 传输 / OAuth /
 * cancellation / progress。见 19 §2.2。
 */

import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';

import { ALL_TOOLS } from '../tools.js';
import type { CapabilityTool, McpServerConfig, McpStatus } from './types.js';

const CLIENT_INFO = { name: 'harness-with-terminal', version: '0.1.0' };
/** 我们首选的版本；server 回别的、但在支持列表里也接受 */
const PROTOCOL_VERSION = '2025-06-18';
const SUPPORTED_PROTOCOLS = new Set(['2024-11-05', '2025-03-26', '2025-06-18']);

const INIT_TIMEOUT = 10_000;
const LIST_TIMEOUT = 10_000;
const DEFAULT_CALL_TIMEOUT = 30_000;
const MAX_PAGES = 10;
const MAX_RESULT_BYTES = 8 * 1024;
const STDERR_TAIL = 20;

// ───────────────────────── 纯逻辑（可单测，不 spawn） ─────────────────────────

/** 把累积缓冲切成完整行；返回剩下没收到换行的那半行。兼容 CRLF、丢弃空行。 */
export function splitLines(buffer: string): { lines: string[]; rest: string } {
  const parts = buffer.split('\n');
  const rest = parts.pop() ?? '';
  const lines = parts.map((l) => (l.endsWith('\r') ? l.slice(0, -1) : l)).filter((l) => l.trim() !== '');
  return { lines, rest };
}

/**
 * MCP 工具名 → provider 工具名。
 * `mcp__<server>__<tool>`：带前缀是为了**绝不与内置 5 个撞名**；
 * 并且清洗到 Anthropic 允许的 `[A-Za-z0-9_-]{1,64}`。
 */
export function makeToolName(server: string, tool: string): string {
  const clean = (s: string): string =>
    s
      .normalize('NFKD')
      .replace(/[^A-Za-z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '');
  const s = clean(server) || 'server';
  const t = clean(tool) || 'tool';
  return `mcp__${s}__${t}`.slice(0, 64);
}

/**
 * 把 MCP 的 `content` 块数组压成一个字符串。
 * **非文本块只留占位**——base64 图片/音频绝不进模型上下文（安全约束）。
 */
export function flattenContent(content: unknown): string {
  const blocks = Array.isArray(content) ? content : [];
  const parts: string[] = [];
  for (const raw of blocks) {
    if (raw === null || typeof raw !== 'object') continue;
    const block = raw as Record<string, unknown>;
    const type = typeof block['type'] === 'string' ? block['type'] : 'unknown';
    if (type === 'text' && typeof block['text'] === 'string') {
      parts.push(block['text']);
    } else if (type === 'image' || type === 'audio') {
      const mime = typeof block['mimeType'] === 'string' ? block['mimeType'] : '?';
      const data = typeof block['data'] === 'string' ? block['data'] : '';
      const kb = Math.round(((data.length * 3) / 4 / 1024) * 10) / 10;
      parts.push(`[${type} ${mime}, ~${kb}KB（不展开 base64）]`);
    } else if (type === 'resource') {
      const res = block['resource'];
      const uri = res !== null && typeof res === 'object' ? (res as Record<string, unknown>)['uri'] : undefined;
      parts.push(`[resource ${typeof uri === 'string' ? uri : ''}]`);
    } else {
      parts.push(`[${type} block]`);
    }
  }
  return parts.join('\n').trim();
}

/**
 * 结果太长时落盘并截断——**复用 bash 的 `output_log` 模式**，让模型用 `read` 回看。
 */
export function capResult(
  text: string,
  opts: { logDir?: string; tag: string; maxBytes?: number; keepLines?: number },
): { text: string; logPath?: string } {
  const maxBytes = opts.maxBytes ?? MAX_RESULT_BYTES;
  if (Buffer.byteLength(text, 'utf8') <= maxBytes) return { text };

  const lines = text.split('\n');
  const keep = opts.keepLines ?? 120;
  const head = lines.slice(0, keep).join('\n');

  if (opts.logDir === undefined) {
    return { text: `${head}\n…（结果过长已截断）` };
  }
  try {
    mkdirSync(opts.logDir, { recursive: true });
    const file = join(opts.logDir, `mcp-${opts.tag}-${Date.now()}.log`);
    writeFileSync(file, text, 'utf8');
    return { text: `${head}\n…（已截断，共 ${lines.length} 行；完整内容见 ${file}，用 read 回看）`, logPath: file };
  } catch {
    return { text: `${head}\n…（结果过长已截断）` };
  }
}

/**
 * 给 MCP 子进程的最小白名单 env。
 *
 * **不 `{...process.env}`**：那会把我们进程里的一切（包括可能存在的 API key）交给第三方 server。
 * 规则见 19 §3 D14 与 §8.1。
 */
export function baseEnvForMcp(env: NodeJS.ProcessEnv = process.env): Record<string, string> {
  const allow = [
    'PATH',
    'PATHEXT',
    'SYSTEMROOT',
    'SYSTEMDRIVE',
    'WINDIR',
    'COMSPEC',
    'TEMP',
    'TMP',
    'HOME',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'PROGRAMDATA',
    'PROGRAMFILES',
    'PROGRAMFILES(X86)',
    'NUMBER_OF_PROCESSORS',
    'OS',
    'LANG',
    'LC_ALL',
    'TERM',
  ];
  const wanted = new Set(allow);
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v !== 'string') continue;
    if (wanted.has(k.toUpperCase())) out[k] = v;
  }
  return out;
}

export interface LaunchPlan {
  file: string;
  args: string[];
  viaCmd: boolean;
}

/** 在 PATH 里找可执行文件（Windows 上补 .exe/.cmd/.bat）。 */
export function findExecutable(
  name: string,
  pathEnv: string,
  platform: NodeJS.Platform = process.platform,
): string | null {
  const exts = platform === 'win32' ? ['.exe', '.cmd', '.bat', ''] : [''];
  for (const dir of pathEnv.split(platform === 'win32' ? ';' : ':')) {
    if (dir === '') continue;
    for (const ext of exts) {
      const p = join(dir, name + ext);
      if (existsSync(p)) return p;
    }
  }
  return null;
}

/**
 * 决定怎么 spawn 一个 server。
 *
 * 两个 Windows 坑（19 §10）：
 *  1. `.cmd`/`.bat` **不能直接 spawn**（Node ≥18.20 直接 EINVAL）→ 走 `cmd.exe /d /s /c`；
 *  2. `command: "node"` 直接用 `process.execPath`，既避开 PATH 也避开 `.cmd`。
 */
export function resolveLaunch(
  cfg: McpServerConfig,
  opts: {
    platform?: NodeJS.Platform;
    execPath?: string;
    pathEnv?: string;
    comspec?: string;
    cwd?: string;
  } = {},
): LaunchPlan {
  const platform = opts.platform ?? process.platform;
  const execPath = opts.execPath ?? process.execPath;
  const pathEnv = opts.pathEnv ?? process.env['PATH'] ?? process.env['Path'] ?? '';
  const comspec = opts.comspec ?? process.env['ComSpec'] ?? 'cmd.exe';
  const base = opts.cwd ?? process.cwd();

  const command = cfg.command.trim();
  let file = command;
  if (command === 'node') {
    file = execPath;
  } else if (!isAbsolute(command)) {
    file = findExecutable(command, pathEnv, platform) ?? command;
  }

  // args 里的相对路径按**启动目录**解析（`npm run dev` 的 cwd = 仓库根），
  // 这样 `sandbox/mcp-demo-server.mjs` 在 workspace=sandbox 时也能找到。
  const args = (cfg.args ?? []).map((a) => {
    if (a.startsWith('-') || isAbsolute(a)) return a;
    const guess = resolve(base, a);
    return existsSync(guess) ? guess : a;
  });

  const lower = file.toLowerCase();
  if (platform === 'win32' && (lower.endsWith('.cmd') || lower.endsWith('.bat'))) {
    const quote = (s: string): string => (/[\s"]/.test(s) ? `"${s}"` : s);
    return {
      file: comspec,
      args: ['/d', '/s', '/c', [`"${file}"`, ...args.map(quote)].join(' ')],
      viaCmd: true,
    };
  }
  return { file, args, viaCmd: false };
}

// ───────────────────────── 配置 ─────────────────────────

export interface LoadMcpConfigResult {
  servers: Record<string, McpServerConfig>;
  warnings: string[];
}

/**
 * 读 `<workspace>/.harness/mcp.json`。**坏配置不抛错**（一个语法错误不该让整个 CLI 起不来），
 * 收集成 warnings 交给调用方打印。
 */
export function loadMcpConfig(workspace: string): LoadMcpConfigResult {
  const file = join(workspace, '.harness', 'mcp.json');
  const warnings: string[] = [];
  if (!existsSync(file)) return { servers: {}, warnings };

  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return {
      servers: {},
      warnings: [`${file} 不是合法 JSON（${e instanceof Error ? e.message : String(e)}）`],
    };
  }

  const container =
    raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>)['servers'] : undefined;
  if (container === null || typeof container !== 'object') {
    if (container !== undefined) warnings.push('mcp.json 里没有 servers 对象，忽略');
    return { servers: {}, warnings };
  }

  const servers: Record<string, McpServerConfig> = {};
  for (const [name, value] of Object.entries(container as Record<string, unknown>)) {
    if (value === null || typeof value !== 'object') {
      warnings.push(`${name}: 配置不是对象，跳过`);
      continue;
    }
    const cfg = value as Record<string, unknown>;
    const command = typeof cfg['command'] === 'string' ? cfg['command'].trim() : '';
    if (command === '') {
      warnings.push(`${name}: 缺少 command，跳过`);
      continue;
    }
    // mcp.json 属于工作区：相对 args / cwd 一律相对**工作区根**解析，
    // 与「从哪个目录启动」无关（2026-11-04 修正：原先按启动 cwd 解析是历史遗留）。
    const args = Array.isArray(cfg['args'])
      ? cfg['args'].map((a) => {
          const s = String(a);
          return s.startsWith('-') || isAbsolute(s) ? s : resolve(workspace, s);
        })
      : undefined;
    const cwdCfg = typeof cfg['cwd'] === 'string' ? cfg['cwd'] : undefined;
    const cwd =
      cwdCfg !== undefined && !isAbsolute(cwdCfg) ? resolve(workspace, cwdCfg) : cwdCfg;
    const env =
      cfg['env'] !== null && typeof cfg['env'] === 'object'
        ? Object.fromEntries(
            Object.entries(cfg['env'] as Record<string, unknown>).map(([k, v]) => [k, String(v)]),
          )
        : undefined;
    servers[name] = {
      command,
      ...(args !== undefined ? { args } : {}),
      ...(cwd !== undefined ? { cwd } : {}),
      ...(env !== undefined ? { env } : {}),
      trust: cfg['trust'] === true,
      ...(Array.isArray(cfg['ask']) ? { ask: cfg['ask'].map(String) } : {}),
      ...(typeof cfg['timeoutMs'] === 'number' ? { timeoutMs: cfg['timeoutMs'] } : {}),
    };
  }
  return { servers, warnings };
}

// ───────────────────────── JSON-RPC ─────────────────────────

export class McpError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
    this.name = 'McpError';
  }
}

interface Pending {
  resolve: (v: unknown) => void;
  reject: (e: Error) => void;
  timer: NodeJS.Timeout;
  method: string;
}

interface McpTool {
  name: string;
  description: string;
  inputSchema: unknown;
}

export class McpClient {
  readonly name: string;
  private readonly cfg: McpServerConfig;
  private readonly env: Record<string, string>;
  private child: ReturnType<typeof spawn> | undefined;
  private nextId = 1;
  private readonly pending = new Map<number, Pending>();
  private buffer = '';
  private toolsCache: McpTool[] = [];
  private listVersion = 0;
  private stderrRing: string[] = [];
  private readonly noise: string[] = [];
  private readonly exitHandlers = new Set<() => void>();
  private closed = false;
  private intentionalClose = false;
  serverInfo: string | undefined;
  instructions: string | undefined;

  constructor(name: string, cfg: McpServerConfig, env: Record<string, string> = baseEnvForMcp()) {
    this.name = name;
    this.cfg = cfg;
    this.env = env;
  }

  get connected(): boolean {
    return this.child !== undefined && !this.closed;
  }

  tools(): McpTool[] {
    return [...this.toolsCache];
  }

  stderrTail(): string[] {
    return [...this.stderrRing];
  }

  /** 协议层的“噪音”（server 往 stdout 打了非 JSON）：只给人看，绝不进上下文。 */
  noiseTail(): string[] {
    return [...this.noise];
  }

  onExit(cb: () => void): () => void {
    this.exitHandlers.add(cb);
    return () => this.exitHandlers.delete(cb);
  }

  async connect(opts: { timeoutMs?: number } = {}): Promise<{ serverInfo?: string; instructions?: string }> {
    const { file, args, viaCmd } = resolveLaunch(this.cfg);
    const child = spawn(file, args, {
      cwd: this.cfg.cwd ?? process.cwd(),
      env: { ...this.env, ...(this.cfg.env ?? {}) },
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      ...(viaCmd ? { windowsVerbatimArguments: true } : {}),
    });
    this.child = child;
    this.closed = false;

    child.stdout?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => this.onStdout(chunk));
    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => this.onStderr(chunk));
    child.on('error', (e: Error) => this.failAll(new Error(`MCP 子进程启动失败：${e.message}`)));
    child.on('exit', (code: number | null, signal: string | null) => this.onChildExit(code, signal));

    const init = await this.request<Record<string, unknown>>(
      'initialize',
      { protocolVersion: PROTOCOL_VERSION, capabilities: {}, clientInfo: CLIENT_INFO },
      opts.timeoutMs ?? INIT_TIMEOUT,
    );

    const pv = typeof init['protocolVersion'] === 'string' ? init['protocolVersion'] : '';
    if (pv !== '' && !SUPPORTED_PROTOCOLS.has(pv)) {
      this.pushNoise(`server 的协议版本 ${pv} 不在支持列表内（按最小集继续）`);
    }
    const info = init['serverInfo'];
    if (info !== null && typeof info === 'object') {
      const name = (info as Record<string, unknown>)['name'];
      const version = (info as Record<string, unknown>)['version'];
      this.serverInfo = `${typeof name === 'string' ? name : this.name}@${typeof version === 'string' ? version : '?'}`;
    }
    if (typeof init['instructions'] === 'string' && init['instructions'].trim() !== '') {
      this.instructions = init['instructions'].trim();
    }

    this.send({ jsonrpc: '2.0', method: 'notifications/initialized' });
    await this.refreshTools();
    return { ...(this.serverInfo !== undefined ? { serverInfo: this.serverInfo } : {}), ...(this.instructions !== undefined ? { instructions: this.instructions } : {}) };
  }

  private async refreshTools(): Promise<void> {
    const version = ++this.listVersion;
    const tools = await this.listTools();
    // 连续通知可能乱序返回，旧响应不得覆盖最近一次工具声明。
    if (this.connected && version === this.listVersion) this.toolsCache = tools;
  }

  async listTools(): Promise<McpTool[]> {
    const all: McpTool[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < MAX_PAGES; page++) {
      const res = await this.request<Record<string, unknown>>(
        'tools/list',
        cursor !== undefined ? { cursor } : {},
        LIST_TIMEOUT,
      );
      const tools = Array.isArray(res['tools']) ? res['tools'] : [];
      for (const raw of tools) {
        if (raw === null || typeof raw !== 'object') continue;
        const t = raw as Record<string, unknown>;
        if (typeof t['name'] !== 'string') continue;
        all.push({
          name: t['name'],
          description: typeof t['description'] === 'string' ? t['description'] : '',
          inputSchema: t['inputSchema'],
        });
      }
      const next = res['nextCursor'];
      cursor = typeof next === 'string' && next !== '' ? next : undefined;
      if (cursor === undefined) break;
    }
    return all;
  }

  async callTool(name: string, args: Record<string, unknown>, signal?: AbortSignal): Promise<{ text: string; isError: boolean }> {
    const res = await this.request<Record<string, unknown>>(
      'tools/call',
      { name, arguments: args },
      this.cfg.timeoutMs ?? DEFAULT_CALL_TIMEOUT, signal,
    );
    const isError = res['isError'] === true;
    const text = flattenContent(res['content']);
    return { text: isError ? `MCP 工具报错: ${text}` : text, isError };
  }

  async close(): Promise<void> {
    if (this.intentionalClose) return;
    this.intentionalClose = true;
    this.closed = true;
    const child = this.child;
    this.child = undefined;
    this.failAll(new Error('MCP 连接已关闭'));
    if (!child) return;

    await new Promise<void>((done) => {
      const timer = setTimeout(() => {
        try {
          child.kill();
        } catch {
          /* 可能已退出 */
        }
        done();
      }, 800);
      timer.unref?.();
      child.once('exit', () => {
        clearTimeout(timer);
        done();
      });
      try {
        child.stdin?.end();
      } catch {
        /* ignore */
      }
      try {
        child.kill();
      } catch {
        /* ignore */
      }
    });
  }

  // ───────── 内部 ─────────

  private send(msg: Record<string, unknown>): void {
    const stdin = this.child?.stdin;
    if (!stdin || stdin.destroyed) throw new Error('MCP 连接已关闭');
    stdin.write(`${JSON.stringify(msg)}\n`);
  }

  private request<T>(method: string, params: unknown, timeoutMs: number, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted();
    const id = this.nextId++;
    const abort = (): void => {
      const call = this.pending.get(id);
      if (!call) return;
      this.pending.delete(id);
      clearTimeout(call.timer);
      call.reject(new Error('人工介入，已停止等待。请求已发出，结果未知，请先核实。'));
    };
    signal?.addEventListener('abort', abort, { once: true });
    return new Promise<T>((resolvePromise, rejectPromise) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        rejectPromise(new Error(`MCP 超时（${method}，${timeoutMs}ms 无响应）`));
      }, timeoutMs);
      timer.unref?.();
      this.pending.set(id, {
        resolve: (v) => resolvePromise(v as T),
        reject: rejectPromise,
        timer,
        method,
      });
      try {
        this.send({ jsonrpc: '2.0', id, method, params });
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        rejectPromise(e instanceof Error ? e : new Error(String(e)));
      }
    }).finally(() => signal?.removeEventListener('abort', abort));
  }

  private onStdout(chunk: string): void {
    this.buffer += chunk;
    const { lines, rest } = splitLines(this.buffer);
    this.buffer = rest;
    for (const line of lines) this.handleLine(line);
  }

  private handleLine(line: string): void {
    let msg: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(line);
      if (parsed === null || typeof parsed !== 'object') throw new Error('不是对象');
      msg = parsed as Record<string, unknown>;
    } catch {
      // server 往 stdout 打了日志：记下来给人看，不当协议错误
      this.pushNoise(line);
      return;
    }

    const id = typeof msg['id'] === 'number' ? msg['id'] : undefined;

    // 响应
    if (id !== undefined && (msg['result'] !== undefined || msg['error'] !== undefined)) {
      const pending = this.pending.get(id);
      if (!pending) return;
      this.pending.delete(id);
      clearTimeout(pending.timer);
      if (msg['error'] !== undefined) {
        const err = msg['error'] as Record<string, unknown>;
        const code = typeof err['code'] === 'number' ? err['code'] : -32000;
        const message = typeof err['message'] === 'string' ? err['message'] : '未知错误';
        pending.reject(new McpError(code, `MCP 协议错误(${code}): ${message}`));
      } else {
        pending.resolve(msg['result']);
      }
      return;
    }

    // 服务端 → 客户端的请求：我们没声明这些能力，一律回 -32601
    if (id !== undefined && typeof msg['method'] === 'string') {
      try {
        this.send({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `不支持客户端方法：${msg['method']}` },
        });
      } catch {
        /* 连接已断 */
      }
      return;
    }

    // 通知
    if (msg['method'] === 'notifications/tools/list_changed') {
      void this.refreshTools().catch(() => {
        /* 保持旧缓存 */
      });
    }
  }

  private onStderr(chunk: string): void {
    for (const line of chunk.split(/\r?\n/)) {
      if (line.trim() === '') continue;
      this.stderrRing.push(line);
      if (this.stderrRing.length > STDERR_TAIL) this.stderrRing.shift();
    }
  }

  private pushNoise(line: string): void {
    this.noise.push(line.slice(0, 200));
    if (this.noise.length > STDERR_TAIL) this.noise.shift();
  }

  private onChildExit(code: number | null, signal: string | null): void {
    const wasIntentional = this.intentionalClose;
    this.closed = true;
    this.failAll(new Error(`MCP server 已退出（code=${code ?? '-'} signal=${signal ?? '-'}）`));
    if (!wasIntentional) for (const cb of this.exitHandlers) cb();
  }

  private failAll(error: Error): void {
    for (const [id, pending] of this.pending) {
      clearTimeout(pending.timer);
      this.pending.delete(id);
      pending.reject(error);
    }
  }
}

// ───────────────────────── Manager ─────────────────────────

export interface McpManagerOptions {
  servers: Record<string, McpServerConfig>;
  workspace: string;
  /** MCP 大结果的落盘目录（与 bash 的 output_log 同一个地方） */
  logDir: string;
  /** 便于测试注入；默认 = baseEnvForMcp() */
  baseEnv?: Record<string, string>;
  onWarn?: (message: string) => void;
}

/**
 * 管一堆 McpClient。单点负责：连接、状态、把工具转成 `CapabilityTool`（带 `mcp:` 来源）。
 * 权限判断不在这里（T12 registry 负责），这里只保证「能不能调到」。
 */
export class McpManager {
  private readonly clients = new Map<string, McpClient>();
  private readonly statuses = new Map<string, McpStatus>();
  private readonly builtinNames = new Set(ALL_TOOLS.map((t) => t.name));
  private readonly warn: (m: string) => void;

  constructor(private readonly opts: McpManagerOptions) {
    this.warn = opts.onWarn ?? (() => {});
  }

  async init(): Promise<McpStatus[]> {
    const names = Object.keys(this.opts.servers).sort((a, b) => a.localeCompare(b));
    await Promise.all(names.map((name) => this.connectOne(name)));
    return this.status();
  }

  status(): McpStatus[] {
    return [...this.statuses.values()]
      .map((s) =>
        s.state === 'connected'
          ? { ...s, tools: this.clients.get(s.name)?.tools().length ?? s.tools }
          : s,
      )
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  /** 当前可用的 MCP 工具（已按 `mcp__` 命名；不含权限包装，那是 registry 的事）。 */
  tools(): CapabilityTool[] {
    return this.collectTools();
  }

  stderrTail(name: string): string[] {
    const client = this.clients.get(name);
    if (!client) return [];
    return [...client.stderrTail(), ...client.noiseTail()];
  }

  /** 某个 server 里「需要人确认」的工具名（原始名，来自配置的 `ask` 名单）。 */
  askList(server: string): string[] {
    return [...(this.opts.servers[server]?.ask ?? [])];
  }

  /** server 声明的 `instructions`，拼成系统提示里的一段（没有则空串）。 */
  instructionsText(): string {
    const lines: string[] = [];
    for (const name of [...this.clients.keys()].sort((a, b) => a.localeCompare(b))) {
      const text = this.clients.get(name)?.instructions;
      if (this.statuses.get(name)?.state !== 'connected' || !text) continue;
      lines.push(`- [mcp:${name}] ${text}`);
    }
    if (lines.length === 0) return '';
    return ['## 外部工具服务器（MCP）的说明', ...lines].join('\n');
  }

  async restart(name: string): Promise<McpStatus> {
    const old = this.clients.get(name);
    if (old) await old.close();
    this.clients.delete(name);
    this.statuses.delete(name);
    await this.connectOne(name);
    const st = this.statuses.get(name);
    if (!st) throw new Error(`没有配置 server：${name}`);
    return st;
  }

  async close(): Promise<void> {
    await Promise.all([...this.clients.values()].map((c) => c.close().catch(() => {})));
    this.clients.clear();
    this.statuses.clear();
  }

  // ───────── 内部 ─────────

  private async connectOne(name: string): Promise<void> {
    const cfg = this.opts.servers[name];
    if (!cfg) return;
    if (cfg.trust !== true) {
      this.statuses.set(name, {
        name,
        state: 'failed',
        error: '未声明 trust: true，不注册（fail-closed）',
      });
      return;
    }

    const client = new McpClient(
      name,
      { ...cfg, cwd: cfg.cwd ?? this.opts.workspace },
      this.opts.baseEnv ?? baseEnvForMcp(),
    );
    this.clients.set(name, client);
    client.onExit(() => {
      if (this.clients.get(name) !== client) return;
      this.statuses.set(name, { name, state: 'dead', error: 'MCP server 已退出（可 /mcp restart 重连）' });
    });

    try {
      const info = await client.connect();
      this.statuses.set(name, {
        name,
        state: 'connected',
        tools: client.tools().length,
        ...(info.serverInfo !== undefined ? { serverInfo: info.serverInfo } : {}),
      });
    } catch (e) {
      const error = e instanceof Error ? e.message : String(e);
      this.statuses.set(name, { name, state: 'failed', error });
      this.warn(`mcp ${name}: ${error}`);
      await client.close().catch(() => {});
    }
  }

  /** 只在 client 缓存声明；每次读取按当前连接和声明构建快照。 */
  private collectTools(): CapabilityTool[] {
    const out: CapabilityTool[] = [];
    const seen = new Set<string>();
    for (const name of [...this.clients.keys()].sort((a, b) => a.localeCompare(b))) {
      const client = this.clients.get(name);
      if (!client || this.statuses.get(name)?.state !== 'connected') continue;
      for (const tool of client.tools()) {
        const toolName = makeToolName(name, tool.name);
        // 前缀保证不会与内置撞名；这里仍然检查一遍，防御 `mcp__x__y` 这类人为构造的重名
        if (this.builtinNames.has(toolName) || seen.has(toolName)) continue;
        seen.add(toolName);
        out.push({
          name: toolName,
          description: `[mcp:${name}] ${tool.description}`.slice(0, 600),
          schema:
            tool.inputSchema !== null && typeof tool.inputSchema === 'object'
              ? (tool.inputSchema as Record<string, unknown>)
              : { type: 'object' },
          source: `mcp:${name}`,
          mcp: { server: name, tool: tool.name },
          run: async (input, ctx) => {
            const args =
              input !== null && typeof input === 'object' ? (input as Record<string, unknown>) : {};
            try {
              const res = await client.callTool(tool.name, args, ctx.signal);
              const capped = capResult(res.text, {
                logDir: this.opts.logDir,
                tag: `${name}-${tool.name.replace(/[^A-Za-z0-9_-]/g, '_')}`,
              });
              return { text: capped.text, ...(res.isError ? { isError: true } : {}) };
            } catch (e) {
              const message = e instanceof Error ? e.message : String(e);
              return { text: `MCP 调用失败（${name}/${tool.name}）：${message}`, isError: true };
            }
          },
        });
      }
    }
    return out;
  }
}
