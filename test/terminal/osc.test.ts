import { describe, expect, it } from 'vitest';

import { OscScanner, decodeOscEscapes, parseOscBody } from '../../src/terminal/osc.js';

const ESC = '\x1b';
const BEL = '\x07';
const ST = `${ESC}\\`;

function osc(body: string, terminator: 'bel' | 'st' = 'bel'): string {
  return `${ESC}]${body}${terminator === 'bel' ? BEL : ST}`;
}

describe('parseOscBody', () => {
  it('识别 633 的 A/B/C', () => {
    expect(parseOscBody('633;A')).toEqual({ kind: 'prompt_start', code: 633 });
    expect(parseOscBody('633;B')).toEqual({ kind: 'prompt_end', code: 633 });
    expect(parseOscBody('633;C')).toEqual({ kind: 'command_start', code: 633 });
  });

  it('633;D 带与不带退出码', () => {
    expect(parseOscBody('633;D')).toEqual({ kind: 'command_end', code: 633 });
    expect(parseOscBody('633;D;0')).toEqual({ kind: 'command_end', code: 633, exitCode: 0 });
    expect(parseOscBody('633;D;127')).toEqual({ kind: 'command_end', code: 633, exitCode: 127 });
    expect(parseOscBody('633;D;-1')).toEqual({ kind: 'command_end', code: 633, exitCode: -1 });
  });

  it('633;E 解转义', () => {
    const ev = parseOscBody('633;E;echo "a\\x3bb"');
    expect(ev?.kind).toBe('command_line');
    expect(ev?.command).toBe('echo "a;b"');
  });

  it('633;P 的 Cwd 与普通属性', () => {
    expect(parseOscBody('633;P;Cwd=C:\\work')).toEqual({
      kind: 'cwd',
      code: 633,
      cwd: 'C:\\work',
      key: 'Cwd',
      value: 'C:\\work',
    });
    const p = parseOscBody('633;P;HasRichCommandDetection=True');
    expect(p?.kind).toBe('property');
    expect(p?.key).toBe('HasRichCommandDetection');
    expect(p?.value).toBe('True');
  });

  it('633;P 的值也会做 \\xAB 反转义（Windows 路径）', () => {
    const ev = parseOscBody('633;P;Cwd=C:\\x5cwork\\x5csub');
    expect(ev?.cwd).toBe('C:\\work\\sub');
  });

  it('支持 FinalTerm 的 OSC 133 与 iTerm2 的 OSC 1337', () => {
    expect(parseOscBody('133;A')?.kind).toBe('prompt_start');
    expect(parseOscBody('133;D;2')).toEqual({ kind: 'command_end', code: 133, exitCode: 2 });
    expect(parseOscBody('1337;CurrentDir=/home/me')?.cwd).toBe('/home/me');
    expect(parseOscBody('1337;SetMark')?.kind).toBe('mark');
  });

  it('无关内容返回 null', () => {
    expect(parseOscBody('0;title')).toBeNull();
    expect(parseOscBody('633;Z')).toBeNull();
    expect(parseOscBody('')).toBeNull();
    expect(parseOscBody('not-a-number;A')).toBeNull();
  });
});

describe('decodeOscEscapes', () => {
  it('还原反斜杠与十六进制', () => {
    expect(decodeOscEscapes('a\\\\b')).toBe('a\\b');
    expect(decodeOscEscapes('a\\x0ab')).toBe('a\nb');
    expect(decodeOscEscapes('a\\x3bb')).toBe('a;b');
    expect(decodeOscEscapes('no-escape')).toBe('no-escape');
  });
});

describe('OscScanner', () => {
  it('从普通输出里抽出事件，且不打乱顺序', () => {
    const s = new OscScanner();
    const chunk = `hello\r\n${osc('633;A')}PS C:\\> ${osc('633;B')}echo hi\r\nhi\r\n${osc('633;E;echo hi')}${osc('633;C')}${osc('633;D;0')}`;
    const kinds = s.feed(chunk).map((e) => e.kind);
    expect(kinds).toEqual([
      'prompt_start',
      'prompt_end',
      'command_line',
      'command_start',
      'command_end',
    ]);
    expect(s.sawIntegration).toBe(true);
  });

  it('支持 ST 终止符', () => {
    const s = new OscScanner();
    const evs = s.feed(osc('633;D;3', 'st'));
    expect(evs).toEqual([{ kind: 'command_end', code: 633, exitCode: 3 }]);
  });

  it('序列被 chunk 边界切断时仍能解析', () => {
    const s = new OscScanner();
    const full = osc('633;D;42');
    const events = [];
    for (const ch of full.split('')) {
      events.push(...s.feed(ch));
    }
    expect(events).toEqual([{ kind: 'command_end', code: 633, exitCode: 42 }]);
  });

  it('无 OSC 的纯文本不会积累缓冲', () => {
    const s = new OscScanner();
    for (let i = 0; i < 200; i++) s.feed('x'.repeat(1000));
    expect(s.sawIntegration).toBe(false);
    // 再喂一个真实序列，仍能正确解析（说明缓冲没有失控）
    expect(s.feed(osc('633;B'))).toEqual([{ kind: 'prompt_end', code: 633 }]);
  });

  it('未识别的 OSC 不影响后续识别', () => {
    const s = new OscScanner();
    const evs = s.feed(`${osc('0;window-title')}${osc('633;A')}`);
    expect(evs.map((e) => e.kind)).toEqual(['prompt_start']);
  });
});
