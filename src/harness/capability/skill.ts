/**
 * Skill：目录里的「做事方法」，**不是工具**（docs/06 §5、docs/handoff/19 §3 D1–D5）。
 *
 * 目录约定：
 *   <workspace>/.harness/skills/<name>/
 *   ├── SKILL.md          ← 唯一入口（frontmatter: name / description / allowed-tools）
 *   ├── xxx.mjs           ← 可选：代码，模型用 bash 跑
 *   └── examples/…        ← 可选：资源，模型用 read / bash 看
 *
 * harness 只做三件事：**扫描、解析 frontmatter、把「名字 + 一句话 + 路径」写进系统提示**。
 * 目录里的资源不枚举、不校验、不执行——由 SKILL.md 正文自己说明怎么用。
 * 这就是「两级加载、零新工具」的全部实现。
 */

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, relative, sep } from 'node:path';

import type { SkillInfo } from './types.js';

export interface FrontmatterResult {
  /** 只保留 `key: value` 形式的扁平字段，键名统一小写 */
  data: Record<string, string>;
  /** 去掉 frontmatter 之后的正文 */
  body: string;
}

/**
 * 解析 SKILL.md 的 frontmatter。
 *
 * 刻意只支持扁平 `key: value`：技能头只有三个字段，引 YAML 解析器是过度设计。
 * 畸形输入**不抛错**（抛错会让整个 `/skill` 挂掉），能认的认，认不了的忽略。
 */
export function parseFrontmatter(text: string): FrontmatterResult {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== '---') return { data: {}, body: text };

  let end = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === '---') {
      end = i;
      break;
    }
  }
  // 没有闭合的 `---`：当作没有 frontmatter，正文保持原样（宁可多读一点，也不吞内容）
  if (end === -1) return { data: {}, body: text };

  const data: Record<string, string> = {};
  for (const raw of lines.slice(1, end)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const idx = line.indexOf(':');
    if (idx <= 0) continue; // 没有冒号或冒号在开头 → 畸形行，忽略
    const key = line.slice(0, idx).trim().toLowerCase();
    if (key === '') continue;
    let value = line.slice(idx + 1).trim();
    if (value.length >= 2) {
      const q = value[0];
      if ((q === '"' || q === "'") && value.endsWith(q)) value = value.slice(1, -1);
    }
    data[key] = value;
  }
  return { data, body: lines.slice(end + 1).join('\n') };
}

/**
 * `allowed-tools` 支持两种写法：`[read, bash]` 与 `read, bash`。
 * 空值 / 空数组 → undefined（表示不声明）。
 */
export function parseAllowedTools(value: string | undefined): string[] | undefined {
  if (value === undefined) return undefined;
  let body = value.trim();
  if (body.startsWith('[') && body.endsWith(']')) body = body.slice(1, -1);
  const items = body
    .split(',')
    .map((s) => s.trim().replace(/^[`'"]|[`'"]$/g, ''))
    .filter((s) => s !== '');
  return items.length > 0 ? items : undefined;
}

/** 正文首个非空行，去掉 markdown 标题符号，用于 description 兜底。 */
function firstContentLine(body: string): string {
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.trim().replace(/^#+\s*/, '');
    if (line !== '') return line;
  }
  return '';
}

/** 递归列出目录内文件（跳过隐藏项与 node_modules），按名字排序保证确定性。 */
function walkFiles(dir: string): string[] {
  const out: string[] = [];
  let entries: Array<{ name: string; dir: boolean; file: boolean }>;
  try {
    entries = readdirSync(dir, { withFileTypes: true }).map((e) => ({
      name: e.name,
      dir: e.isDirectory(),
      file: e.isFile(),
    }));
  } catch {
    return out;
  }
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (e.name.startsWith('.') || e.name === 'node_modules') continue;
    const p = join(dir, e.name);
    if (e.dir) out.push(...walkFiles(p));
    else if (e.file) out.push(p);
  }
  return out;
}

export interface SkillRegistryOptions {
  /** 工作区根：用于把绝对路径显示成相对路径 */
  workspace: string;
  /** 技能目录，默认 `<workspace>/.harness/skills` */
  skillsDir?: string;
  /** 目录不存在 = 没有技能，不算错；其余异常走这个回调（默认静默） */
  onWarn?: (message: string) => void;
}

/**
 * 扫描技能目录。**只读 frontmatter 与目录结构**，不读正文（正文由模型自己 read）。
 */
export class SkillRegistry {
  private infos: SkillInfo[] = [];
  private loaded = false;
  private readonly warn: (m: string) => void;

  constructor(private readonly opts: SkillRegistryOptions) {
    this.warn = opts.onWarn ?? (() => {});
  }

  get skillsDir(): string {
    return this.opts.skillsDir ?? join(this.opts.workspace, '.harness', 'skills');
  }

  /** 首次调用时扫描一次；之后返回缓存。 */
  scan(): SkillInfo[] {
    if (!this.loaded) {
      this.infos = this.load();
      this.loaded = true;
    }
    return this.infos;
  }

  /** 强制重新扫描（`/skill` 会调它，这样刚写的技能立刻可见）。 */
  refresh(): SkillInfo[] {
    this.infos = this.load();
    this.loaded = true;
    return this.infos;
  }

  get(name: string): SkillInfo | undefined {
    return this.scan().find((s) => s.name === name);
  }

  /**
   * 系统提示里的一段（没有技能时返回空串）。
   * 格式固定，`test/capability/skill.test.ts` 用相等断言锁住。
   */
  promptSection(): string {
    const list = this.scan();
    if (list.length === 0) return '';
    const lines = ['## 可用技能（需要时用 read 加载正文，不要凭猜测）'];
    for (const s of list) lines.push(`- ${s.name}: ${s.description} → ${this.rel(s.entry)}`);
    return lines.join('\n');
  }

  /** 相对工作区、统一用 `/` 的路径（Windows 上给人看也顺眼）。 */
  rel(p: string): string {
    return relative(this.opts.workspace, p).split(sep).join('/');
  }

  // ───────────────────────── 内部 ─────────────────────────

  private load(): SkillInfo[] {
    const dir = this.skillsDir;
    if (!existsSync(dir)) return [];

    let names: string[];
    try {
      names = readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && !e.name.startsWith('.'))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
    } catch (e) {
      this.warn(`技能目录读不了：${dir}（${e instanceof Error ? e.message : String(e)}）`);
      return [];
    }

    const out: SkillInfo[] = [];
    const seen = new Set<string>();

    for (const dirName of names) {
      const abs = join(dir, dirName);
      const entry = this.resolveEntry(abs, dirName);
      if (entry === undefined) continue;

      let text: string;
      try {
        text = readFileSync(entry, 'utf8');
      } catch (e) {
        this.warn(`${dirName}: 入口读不了（${e instanceof Error ? e.message : String(e)}）`);
        continue;
      }
      const fm = parseFrontmatter(text);

      const declared = fm.data['name']?.trim();
      if (declared !== undefined && declared !== '' && declared !== dirName) {
        this.warn(`${dirName}: frontmatter 的 name 是 "${declared}"，与目录名不一致（以 name 为准）`);
      }
      const name = (declared !== undefined && declared !== '' ? declared : dirName).replace(/\s+/g, '-');
      if (seen.has(name)) {
        this.warn(`技能名重复：${name}（${dirName}），跳过`);
        continue;
      }

      const rawDesc = fm.data['description']?.trim() || firstContentLine(fm.body);
      const description = (rawDesc || name).replace(/\s+/g, ' ').slice(0, 140);
      const allowedTools = parseAllowedTools(fm.data['allowed-tools']);
      const locals = walkFiles(abs)
        .filter((f) => f !== entry)
        .map((f) => this.rel(f))
        .slice(0, 20);

      out.push({
        name,
        description,
        dir: abs,
        entry,
        ...(allowedTools !== undefined ? { allowedTools } : {}),
        locals,
      });
      seen.add(name);
    }
    return out;
  }

  /**
   * 入口规则（19 §3 D2）：`SKILL.md` 优先；否则目录**顶层**恰好一个 `.md` 时用它。
   * 其余情况跳过并给出可操作的提示（不猜、不递归找）。
   */
  private resolveEntry(abs: string, dirName: string): string | undefined {
    let top: string[];
    try {
      top = readdirSync(abs, { withFileTypes: true })
        .filter((e) => e.isFile() && e.name.toLowerCase().endsWith('.md'))
        .map((e) => e.name)
        .sort((a, b) => a.localeCompare(b));
    } catch (e) {
      this.warn(`${dirName}: 目录读不了（${e instanceof Error ? e.message : String(e)}）`);
      return undefined;
    }

    const named = top.find((n) => n.toLowerCase() === 'skill.md');
    if (named !== undefined) return join(abs, named);
    if (top.length === 1) {
      this.warn(`${dirName}: 入口是 ${top[0]}，建议改名 SKILL.md（约定入口，模型更好找）`);
      return join(abs, top[0]!);
    }
    if (top.length === 0) {
      this.warn(`${dirName}: 目录里没有 .md，跳过（技能必须有一个说明文件）`);
      return undefined;
    }
    this.warn(`${dirName}: 有 ${top.length} 个 .md 但没有 SKILL.md，无法确定入口，跳过`);
    return undefined;
  }
}

/** 便于测试/调试：给一个入口文件，返回它属于哪个技能目录名。 */
export function skillNameFromEntry(entry: string): string {
  return basename(join(entry, '..'));
}
