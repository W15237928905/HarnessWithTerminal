import { describe, expect, it } from 'vitest';

import { FloorControl, type FloorEvent } from '../../src/terminal/floor.js';
import { TerminalManager } from '../../src/terminal/manager.js';

/** 可推进的假时钟，用来精确验证租约过期。 */
function clock(start = 1000): { now: () => number; advance: (ms: number) => void } {
  let t = start;
  return { now: () => t, advance: (ms) => (t += ms) };
}

describe('FloorControl · 基本流转', () => {
  it('初始没有人持有', () => {
    const f = new FloorControl();
    expect(f.owner).toBe('none');
    expect(f.lease).toBeNull();
    expect(f.snapshot().owner).toBe('none');
  });

  it('agent 申请后获得租约', () => {
    const c = clock();
    const f = new FloorControl({ now: c.now, leaseMs: 5000 });
    const r = f.request({ reason: 'bash' });

    expect(r.granted).toBe(true);
    expect(r.owner).toBe('agent');
    expect(r.lease?.id).toMatch(/^l_/);
    expect(f.owner).toBe('agent');
    expect(f.snapshot().remainingMs).toBe(5000);
  });

  it('agent 再次申请是续租，租约 id 不变', () => {
    const c = clock();
    const f = new FloorControl({ now: c.now, leaseMs: 5000 });
    const first = f.request();
    c.advance(1000);
    const second = f.request({ leaseMs: 9000 });

    expect(second.granted).toBe(true);
    expect(second.lease?.id).toBe(first.lease?.id);
    expect(f.snapshot().remainingMs).toBe(9000);
  });

  it('主动交还后回到 none', () => {
    const f = new FloorControl();
    const { lease } = f.request();
    expect(f.release(lease?.id)).toBe(true);
    expect(f.owner).toBe('none');
    expect(f.lease).toBeNull();
  });

  it('租约 id 不匹配时拒绝交还', () => {
    const f = new FloorControl();
    f.request();
    expect(f.release('l_999')).toBe(false);
    expect(f.owner).toBe('agent');
  });

  it('没有持有时 release 返回 false', () => {
    const f = new FloorControl();
    expect(f.release()).toBe(false);
  });
});

describe('FloorControl · 人永远可抢占', () => {
  it('人抢占 agent 的租约', () => {
    const f = new FloorControl();
    f.request();
    expect(f.preempt('typed')).toBe(true);
    expect(f.owner).toBe('human');
    expect(f.lease).toBeNull();
  });

  it('人持有期间 agent 申请被拒绝', () => {
    const f = new FloorControl();
    f.preempt();
    const r = f.request();
    expect(r.granted).toBe(false);
    expect(r.reason).toBe('human-owns');
    expect(f.owner).toBe('human');
  });

  it('人交还后 agent 可以重新申请', () => {
    const f = new FloorControl();
    f.preempt();
    expect(f.handback()).toBe(true);
    expect(f.owner).toBe('none');
    expect(f.request().granted).toBe(true);
  });

  it('重复抢占是幂等的（返回 false 且不重复发事件）', () => {
    const events: FloorEvent[] = [];
    const f = new FloorControl({ onEvent: (e) => events.push(e) });
    f.preempt();
    expect(f.preempt()).toBe(false);
    expect(events.filter((e) => e.type === 'preempted')).toHaveLength(1);
  });

  it('人不持有的时候 handback 返回 false', () => {
    const f = new FloorControl();
    expect(f.handback()).toBe(false);
  });
});

describe('FloorControl · 租约过期', () => {
  it('到期后自动回到 none，并发出 expired 事件', () => {
    const c = clock();
    const events: FloorEvent[] = [];
    const f = new FloorControl({ now: c.now, leaseMs: 3000, onEvent: (e) => events.push(e) });

    f.request();
    c.advance(2999);
    expect(f.owner).toBe('agent');

    c.advance(2); // 越过 3000ms
    expect(f.owner).toBe('none');
    expect(events.map((e) => e.type)).toContain('expired');
  });

  it('tick 也能触发过期检查', () => {
    const c = clock();
    const f = new FloorControl({ now: c.now, leaseMs: 1000 });
    f.request();
    c.advance(1001);
    f.tick();
    expect(f.owner).toBe('none');
  });

  it('抢占后的旧租约不会在过期时误报', () => {
    const c = clock();
    const events: FloorEvent[] = [];
    const f = new FloorControl({ now: c.now, leaseMs: 1000, onEvent: (e) => events.push(e) });
    f.request();
    f.preempt('human');
    c.advance(5000);
    f.tick();
    expect(events.filter((e) => e.type === 'expired')).toHaveLength(0);
    expect(f.owner).toBe('human');
  });
});

describe('FloorControl · 事件与快照', () => {
  it('事件序列完整：granted → renewed → preempted → handback → granted', () => {
    const events: FloorEvent[] = [];
    const f = new FloorControl({ onEvent: (e) => events.push(e) });

    f.request();
    f.request();
    f.preempt('ctrl+t');
    f.handback();
    f.request();

    expect(events.map((e) => e.type)).toEqual([
      'granted',
      'renewed',
      'preempted',
      'handback',
      'granted',
    ]);
  });

  it('denied 也会产生事件', () => {
    const events: FloorEvent[] = [];
    const f = new FloorControl({ onEvent: (e) => events.push(e) });
    f.preempt();
    f.request({ reason: 'bash' });
    const denied = events.find((e) => e.type === 'denied');
    expect(denied?.reason).toBe('human-owns');
  });

  it('快照带变更次数与持有耗时', () => {
    const c = clock();
    const f = new FloorControl({ now: c.now, leaseMs: 10_000 });
    f.request();
    c.advance(500);
    const s = f.snapshot();
    expect(s.changes).toBeGreaterThan(0);
    expect(s.sinceMs).toBe(500);
    expect(s.remainingMs).toBe(9500);
  });

  it('监听器抛异常不影响状态', () => {
    const f = new FloorControl({
      onEvent: () => {
        throw new Error('boom');
      },
    });
    expect(() => f.request()).not.toThrow();
    expect(f.owner).toBe('agent');
  });
});

describe('@integration TerminalSession 集成', () => {
  it('会话自带 floor，且控制权变化进入事件流', async () => {
    const m = new TerminalManager({ shellIntegration: false, cols: 100, rows: 24 });
    try {
      const s = await m.create({ name: 'f1' });
      const before = s.events.lastSeq;

      expect(s.floor.owner).toBe('none');
      s.floor.request({ leaseMs: 60_000 });
      expect(s.floor.owner).toBe('agent');

      s.floor.preempt('human-input');
      expect(s.floor.owner).toBe('human');

      const floorEvents = s.events.since(before).filter((e) => e.type === 'floor');
      expect(floorEvents.length).toBe(2);
      expect((floorEvents[0]?.payload as { type: string }).type).toBe('granted');
      expect((floorEvents[1]?.payload as { type: string }).type).toBe('preempted');
    } finally {
      await m.killAll();
    }
  }, 40_000);
});
