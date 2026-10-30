import { describe, expect, it } from 'vitest';

import { ScreenModel } from '../../src/terminal/screen.js';

const mk = (cols = 40, rows = 10): ScreenModel => new ScreenModel({ cols, rows });

async function feed(s: ScreenModel, data: string): Promise<void> {
  s.write(data);
  await s.drain();
}

describe('ScreenModel', () => {
  it('还原纯文本', async () => {
    const s = mk();
    await feed(s, 'line one\r\nline two\r\n');
    expect(s.text()).toBe('line one\nline two');
    expect(s.tail(1)).toEqual(['line two']);
  });

  it('去掉 ANSI 颜色序列', async () => {
    const s = mk(60);
    await feed(s, '\x1b[31mFAIL\x1b[0m  src/a.test.ts\r\n');
    expect(s.text()).toBe('FAIL  src/a.test.ts');
  });

  it('清屏与光标定位', async () => {
    const s = mk();
    await feed(s, 'junk\r\nmore junk\r\n\x1b[2J\x1b[H');
    await feed(s, 'after clear\r\n');
    expect(s.text()).toBe('after clear');
  });

  it('光标位置可读', async () => {
    const s = mk();
    await feed(s, 'abc> ');
    expect(s.cursor()).toEqual({ x: 5, y: 0 });
    await feed(s, '\r\ndef');
    expect(s.cursor().y).toBe(1);
  });

  it('中文与宽字符不破坏行结构', async () => {
    const s = mk();
    await feed(s, '中文输出 ok\r\n第二行\r\n');
    expect(s.text()).toBe('中文输出 ok\n第二行');
  });

  it('尾部空行被去掉，中间空行保留', async () => {
    const s = mk();
    await feed(s, 'a\r\n\r\nb\r\n\r\n\r\n');
    expect(s.text()).toBe('a\n\nb');
    expect(s.tail(3)).toEqual(['a', '', 'b']);
  });

  it('hash 随内容变化，内容相同时稳定', async () => {
    const a = mk();
    const b = mk();
    await feed(a, 'hello\r\n');
    await feed(b, 'hello\r\n');
    expect(a.hash()).toBe(b.hash());
    await feed(a, 'world\r\n');
    expect(a.hash()).not.toBe(b.hash());
  });

  it('能识别备用屏（vim 之类）', async () => {
    const s = mk();
    await feed(s, 'normal\r\n');
    expect(s.isAlternateBuffer()).toBe(false);
    await feed(s, '\x1b[?1049h');
    expect(s.isAlternateBuffer()).toBe(true);
  });

  it('tail 请求超过实际行数时返回全部', async () => {
    const s = mk();
    await feed(s, 'only\r\n');
    expect(s.tail(100)).toEqual(['only']);
  });

  it('OSC 序号不会污染屏幕文本', async () => {
    const s = mk();
    await feed(s, '\x1b]633;A\x07PS C:\\>\x1b]633;B\x07');
    expect(s.text()).toBe('PS C:\\>');
  });
});
