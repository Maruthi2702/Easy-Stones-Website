import { describe, expect, it, vi } from 'vitest';
import { createWebSocketIo, realtimeMode, sendsOverSocketIo, sendsOverWebSocket, teeIo } from './realtimeIo.ts';
import type { IoOperator } from './realtimeIo.ts';

const quiet = { warn: () => {}, error: () => {} };

describe('the mode', () => {
  it('is Socket.IO unless told otherwise, and never guesses', () => {
    expect(realtimeMode({})).toBe('socketio');
    expect(realtimeMode({ REALTIME_MODE: 'BOTH' })).toBe('both');
    expect(realtimeMode({ REALTIME_MODE: ' websocket ' })).toBe('websocket');
    expect(realtimeMode({ REALTIME_MODE: 'yes' })).toBe('socketio');
    expect([sendsOverSocketIo('both'), sendsOverWebSocket('both'), sendsOverSocketIo('websocket'), sendsOverWebSocket('socketio')]).toEqual([true, true, false, false]);
  });
});

describe('io over WebSockets', () => {
  it('holds an emit until flush, with a copy of what was emitted', async () => {
    const emit = vi.fn(async () => ({ recipients: 1, sent: 1, gone: 0, failed: 0 }));
    const { io, flush, pending } = createWebSocketIo({ emit }, { log: quiet });
    const doc = { n: 1 };
    io.to('delivery-location:Seattle').to(['delivery-location:Kent', 'delivery-location:Seattle']).emit('delivery_update', doc);
    io.emit('staff_update');
    doc.n = 2;
    expect(pending()).toBe(2); expect(emit).not.toHaveBeenCalled();
    await flush();
    expect(emit.mock.calls).toEqual([
      [['delivery-location:Seattle', 'delivery-location:Kent'], 'delivery_update', [{ n: 1 }]],
      [[], 'staff_update', []]
    ]);
    expect(pending()).toBe(0);
  });
  it('sends at once on a server that stays up', () => {
    const emit = vi.fn(async () => ({ recipients: 0, sent: 0, gone: 0, failed: 0 }));
    createWebSocketIo({ emit }, { immediate: true, log: quiet }).io.in('r').emit('x', 1);
    expect(emit).toHaveBeenCalledWith(['r'], 'x', [1]);
  });
  it('drops data that is not JSON without throwing', async () => {
    const emit = vi.fn(async () => ({ recipients: 0, sent: 0, gone: 0, failed: 0 }));
    const loop: Record<string, unknown> = {}; loop.self = loop;
    const { io, flush } = createWebSocketIo({ emit }, { log: quiet });
    expect(io.emit('x', loop)).toBe(true);
    await flush(); expect(emit).not.toHaveBeenCalled();
  });
});

describe('both transports at once', () => {
  it('does everything on each, rooms included', () => {
    const make = () => { const calls: unknown[][] = []; const op = (rooms: string[]): IoOperator => ({ emit: (e, ...a) => { calls.push([rooms, e, ...a]); return true; }, to: (r) => op([...rooms, ...[r].flat()]), in: (r) => op([...rooms, ...[r].flat()]) }); return { op: op([]), calls }; };
    const a = make(); const b = make();
    teeIo(a.op, b.op).to('r1').in('r2').emit('ev', 7);
    teeIo(a.op, b.op).emit('all');
    expect(a.calls).toEqual([[['r1', 'r2'], 'ev', 7], [[], 'all']]);
    expect(b.calls).toEqual(a.calls);
  });
});
