import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { afterEach, describe, expect, it } from 'vitest';

import {
  SkillRegistry,
  parseAllowedTools,
  parseFrontmatter,
} from '../../src/harness/capability/skill.js';

/** 全部用临时目录 + 合成文件，不依赖真实工作区、不依赖网络。 */
const roots: string[] = [];
afterEach(() => {
  for (const r of roots.splice(0)) rmSync(r, { recursive: true, force: true });
});

function makeWorkspace(): string {
  const root = mkdtempSync(join(tmpdir(), 'harness-skill-'));
  roots.push(root);
  mkdirSync(join(root, '.harness', 'skills'), { recursive: true });
  return root;
}

function writeSkill(root: string, dirName: string, entryName: string, text: string): void {
  const dir = join(root, '.harness', 'skills', dirName);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, entryName), text, 'utf8');
}

describe('parseFrontmatter', () => {
  it('解析扁平字段并切出正文', () => {
    const r = parseFrontmatter('---\nname: run-tests\ndescription: 怎么跑测试\n---\n# 标题\n正文\n');
    expect(r.data['name']).toBe('run-tests');
    expect(r.data['description']).toBe('怎么跑测试');
    expect(r.body.trim()).toBe('# 标题\n正文');
  });

  it('没有 frontmatter 时原样返回正文', () => {
    const text = '# 只有正文\n没有头部\n';
    const r = parseFrontmatter(text);
    expect(r.data).toEqual({});
    expect(r.body).toBe(text);
  });

  it('`---` 未闭合时当作没有 frontmatter（不吞内容）', () => {
    const text = '---\nname: broken\n# 正文其实还在\n';
    const r = parseFrontmatter(text);
    expect(r.data).toEqual({});
    expect(r.body).toBe(text);
  });

  it('畸形行被忽略，不抛错', () => {
    const r = parseFrontmatter('---\n这不是键值\n: 没有键\n# 注释\nok: yes\n---\nbody');
    expect(r.data['ok']).toBe('yes');
    expect(Object.keys(r.data)).toEqual(['ok']);
  });

  it('兼容 CRLF 与引号', () => {
    const r = parseFrontmatter('---\r\nname: "quoted"\r\ndescription: \'single\'\r\n---\r\nbody\r\n');
    expect(r.data['name']).toBe('quoted');
    expect(r.data['description']).toBe('single');
  });
});

describe('parseAllowedTools', () => {
  it('支持行内数组', () => {
    expect(parseAllowedTools('[read, bash]')).toEqual(['read', 'bash']);
  });

  it('支持逗号分隔与反引号', () => {
    expect(parseAllowedTools('read, `bash`')).toEqual(['read', 'bash']);
  });

  it('空值 / 空数组 → undefined（= 不声明）', () => {
    expect(parseAllowedTools(undefined)).toBeUndefined();
    expect(parseAllowedTools('[]')).toBeUndefined();
    expect(parseAllowedTools('   ')).toBeUndefined();
  });
});

describe('SkillRegistry 扫描', () => {
  it('没有技能目录时返回空数组（不算错）', () => {
    const root = mkdtempSync(join(tmpdir(), 'harness-skill-empty-'));
    roots.push(root);
    const skills = new SkillRegistry({ workspace: root });
    expect(skills.scan()).toEqual([]);
    expect(skills.promptSection()).toBe('');
  });

  it('SKILL.md 优先，读出描述、allowed-tools 与目录内其它文件', () => {
    const root = makeWorkspace();
    writeSkill(
      root,
      'run-tests',
      'SKILL.md',
      '---\nname: run-tests\ndescription: 怎么跑测试\nallowed-tools: [read, bash]\n---\n正文\n',
    );
    writeFileSync(join(root, '.harness', 'skills', 'run-tests', 'run.mjs'), 'export {};\n', 'utf8');

    const skills = new SkillRegistry({ workspace: root });
    const list = skills.scan();
    expect(list).toHaveLength(1);
    const s = list[0]!;
    expect(s.name).toBe('run-tests');
    expect(s.description).toBe('怎么跑测试');
    expect(s.allowedTools).toEqual(['read', 'bash']);
    expect(s.locals).toEqual(['.harness/skills/run-tests/run.mjs']);
    expect(s.entry.endsWith('SKILL.md')).toBe(true);
  });

  it('没有 SKILL.md 但顶层只有一个 .md 时回退用它，并给出改名提示', () => {
    const root = makeWorkspace();
    const warns: string[] = [];
    writeSkill(root, 'single', 'how-to.md', '# 只有正文\n做法：先跑测试\n');

    const skills = new SkillRegistry({ workspace: root, onWarn: (m) => warns.push(m) });
    const list = skills.scan();
    expect(list).toHaveLength(1);
    expect(list[0]!.name).toBe('single');
    // 没有 description 时用正文首个非空行兜底
    expect(list[0]!.description).toBe('只有正文');
    expect(warns.join('\n')).toContain('建议改名 SKILL.md');
  });

  it('多个 .md 且没有 SKILL.md → 跳过（无法确定入口）', () => {
    const root = makeWorkspace();
    const warns: string[] = [];
    writeSkill(root, 'ambiguous', 'a.md', '# a\n');
    writeFileSync(join(root, '.harness', 'skills', 'ambiguous', 'b.md'), '# b\n', 'utf8');

    const skills = new SkillRegistry({ workspace: root, onWarn: (m) => warns.push(m) });
    expect(skills.scan()).toEqual([]);
    expect(warns.join('\n')).toContain('无法确定入口');
  });

  it('目录里没有 .md → 跳过', () => {
    const root = makeWorkspace();
    mkdirSync(join(root, '.harness', 'skills', 'code-only'), { recursive: true });
    writeFileSync(join(root, '.harness', 'skills', 'code-only', 'run.mjs'), 'export {};\n', 'utf8');

    const warns: string[] = [];
    const skills = new SkillRegistry({ workspace: root, onWarn: (m) => warns.push(m) });
    expect(skills.scan()).toEqual([]);
    expect(warns.join('\n')).toContain('没有 .md');
  });

  it('frontmatter 的 name 与目录名不一致时以 name 为准，并警告', () => {
    const root = makeWorkspace();
    const warns: string[] = [];
    writeSkill(root, 'dir-name', 'SKILL.md', '---\nname: real-name\ndescription: x\n---\n正文\n');

    const skills = new SkillRegistry({ workspace: root, onWarn: (m) => warns.push(m) });
    expect(skills.scan()[0]!.name).toBe('real-name');
    expect(warns.join('\n')).toContain('不一致');
  });

  it('重名技能只保留第一个', () => {
    const root = makeWorkspace();
    const warns: string[] = [];
    writeSkill(root, 'a', 'SKILL.md', '---\nname: same\ndescription: first\n---\n');
    writeSkill(root, 'b', 'SKILL.md', '---\nname: same\ndescription: second\n---\n');

    const skills = new SkillRegistry({ workspace: root, onWarn: (m) => warns.push(m) });
    const list = skills.scan();
    expect(list).toHaveLength(1);
    expect(list[0]!.description).toBe('first');
    expect(warns.join('\n')).toContain('技能名重复');
  });

  it('promptSection 的格式固定（系统提示依赖它）', () => {
    const root = makeWorkspace();
    writeSkill(root, 'run-tests', 'SKILL.md', '---\nname: run-tests\ndescription: 怎么跑测试\n---\n');
    writeSkill(root, 'fix-bug', 'SKILL.md', '---\ndescription: 修 bug 的流程\n---\n');

    const skills = new SkillRegistry({ workspace: root });
    expect(skills.promptSection()).toBe(
      [
        '## 可用技能（需要时用 read 加载正文，不要凭猜测）',
        '- fix-bug: 修 bug 的流程 → .harness/skills/fix-bug/SKILL.md',
        '- run-tests: 怎么跑测试 → .harness/skills/run-tests/SKILL.md',
      ].join('\n'),
    );
  });

  it('refresh 能读到会话期间新增的技能', () => {
    const root = makeWorkspace();
    const skills = new SkillRegistry({ workspace: root });
    expect(skills.scan()).toEqual([]);

    writeSkill(root, 'late', 'SKILL.md', '---\ndescription: 后加的\n---\n');
    expect(skills.scan()).toEqual([]); // 缓存
    expect(skills.refresh().map((s) => s.name)).toEqual(['late']);
    expect(skills.get('late')?.description).toBe('后加的');
  });
});
