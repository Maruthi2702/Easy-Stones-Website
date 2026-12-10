import { describe, expect, it } from 'vitest';
import {
  aliasKind, readLogMessage, p95Of, summarize, judge, checkModules, describeReport, exitCodeFor, runCanaryCheck,
  MIN_REQUESTS, FALLBACK_WINDOW_MS, type VersionStats, type CheckDeps, type ModuleReport
} from './lambda-canary-check.ts';

const req = (status: number, ms = 50, route = '/api/x', method = 'GET') =>
  `2026-12-09T19:00:00.000Z\t9e6150e8-8cfa\tINFO\t${JSON.stringify({ t: 'req', module: 'ops', method, route, status, cold: false, ms })}`;

const stats = (over: Partial<VersionStats> = {}): VersionStats => ({
  version: '12', streams: 2, requests: 50, fiveXx: 0, fourXx: 0, crashes: 0, p95: 300, examples: { fiveXx: [], crashes: [] }, ...over
});

describe('aliasKind: what the alias is doing', () => {
  it('no weights, or none above 0, is no canary (a rolled-back canary leaves a 0.0 behind)', () => {
    expect(aliasKind({ version: '11' })).toEqual({ kind: 'none' });
    expect(aliasKind({ version: '11', extra: {} })).toEqual({ kind: 'none' });
    expect(aliasKind({ version: '11', extra: { '12': 0 } })).toEqual({ kind: 'none' });
  });
  it('a share under 100% is a canary on that version', () => {
    expect(aliasKind({ version: '11', extra: { '12': 0.1 } })).toEqual({ kind: 'canary', version: '12', weight: 0.1 });
  });
  it('the old version at full weight is a promote still handing over, not a canary', () => {
    expect(aliasKind({ version: '12', extra: { '11': 1 } })).toEqual({ kind: 'moving', from: '11' });
  });
});

describe('readLogMessage', () => {
  it('reads the request line behind a timestamp / request id / level prefix', () => {
    expect(readLogMessage(req(502, 1200, '/api/customers/:id', 'POST'))).toEqual({ kind: 'req', status: 502, ms: 1200, method: 'POST', route: '/api/customers/:id' });
  });
  it('reads one that starts at the brace', () => {
    expect(readLogMessage('{"t":"req","status":200,"ms":7}')).toMatchObject({ kind: 'req', status: 200, ms: 7 });
  });
  it('knows every way the function itself fails', () => {
    for (const text of ['Task timed out after 30.01 seconds', 'Runtime.ExitError', 'Process exited before completing request', 'fatal: JavaScript heap out of memory', '[lambda] could not load the app: boom', '[lambda] not ready', 'UnhandledPromiseRejection: x']) {
      expect(readLogMessage(`2026\tabc\tERROR\t${text}`)).toMatchObject({ kind: 'bad' });
    }
  });
  it('ignores ordinary lines, START / END / REPORT and a line that only looks like a request', () => {
    expect(readLogMessage('START RequestId: abc Version: 12')).toBeNull();
    expect(readLogMessage('REPORT RequestId: abc Duration: 685.65 ms Init Duration: 4233.97 ms')).toBeNull();
    expect(readLogMessage('{"t":"req" broken {')).toBeNull();
    expect(readLogMessage('{"t":"req","ms":5}')).toBeNull();   // no status: not a request answer
  });
});

describe('p95Of', () => {
  it('is 0 with nothing, the slowest with under 20, a real percentile from 20', () => {
    expect(p95Of([])).toBe(0);
    expect(p95Of([5, 900, 20])).toBe(900);
    expect(p95Of(Array.from({ length: 100 }, (_, i) => i + 1))).toBe(95);
    expect(p95Of(Array.from({ length: 20 }, (_, i) => i + 1))).toBe(19);
  });
});

describe('summarize', () => {
  it('counts requests, 5xx, 4xx and crash lines, and keeps the first few examples', () => {
    const s = summarize('12', 3, [req(200, 10), req(404, 20), req(500, 30, '/api/a', 'POST'), req(503, 40, '/api/b'), 'Task timed out after 30 seconds', 'START RequestId: x', req(200, 50)]);
    expect(s).toMatchObject({ version: '12', streams: 3, requests: 5, fiveXx: 2, fourXx: 1, crashes: 1, p95: 50 });
    expect(s.examples.fiveXx).toEqual(['POST /api/a 500', 'GET /api/b 503']);
    expect(s.examples.crashes).toEqual(['Task timed out after 30 seconds']);
  });
  it('keeps no more than three examples', () => {
    const s = summarize('12', 1, Array.from({ length: 6 }, () => req(500)));
    expect(s.fiveXx).toBe(6);
    expect(s.examples.fiveXx).toHaveLength(3);
  });
  it('a crash line is not a request', () => {
    expect(summarize('12', 1, ['Runtime.ExitError']).requests).toBe(0);
  });
});

describe('judge: is it safe to promote', () => {
  it('clean: enough requests, nothing wrong', () => {
    expect(judge(stats(), stats({ version: '11', requests: 800 }))).toEqual({ state: 'clean', reasons: [], notes: [] });
  });
  it('waits when there are too few requests, and says how many', () => {
    const v = judge(stats({ requests: 4 }), stats());
    expect(v.state).toBe('wait');
    expect(v.reasons[0]).toBe(`only 4 requests so far (needs ${MIN_REQUESTS})`);
    expect(judge(stats({ requests: 1 }), stats()).reasons[0]).toContain('only 1 request so far');
  });
  it('the threshold can be set, and is inclusive', () => {
    expect(judge(stats({ requests: 5 }), stats(), 5).state).toBe('clean');
    expect(judge(stats({ requests: 4 }), stats(), 5).state).toBe('wait');
  });
  it('any 5xx is a problem — even on 3 requests, which would otherwise only wait', () => {
    const v = judge(stats({ requests: 3, fiveXx: 1, examples: { fiveXx: ['POST /api/a 500'], crashes: [] } }), stats());
    expect(v.state).toBe('problem');
    expect(v.reasons[0]).toBe('1 request answered 5xx (POST /api/a 500)');
  });
  it('a crash / timeout line is a problem', () => {
    const v = judge(stats({ crashes: 2, examples: { fiveXx: [], crashes: ['Task timed out after 30 seconds'] } }), stats());
    expect(v.state).toBe('problem');
    expect(v.reasons[0]).toBe('2 crash / timeout lines in the log (Task timed out after 30 seconds)');
  });
  it('4xx in line with live is fine and noted (the heavy canary on 2026-12-09: 1 of 10 against 8 of 77)', () => {
    const v = judge(stats({ requests: 30, fourXx: 3 }), stats({ requests: 77, fourXx: 8 }));
    expect(v.state).toBe('clean');
    expect(v.notes[0]).toContain('in line with live');
  });
  it('clearly more 4xx than live is a problem', () => {
    const v = judge(stats({ requests: 30, fourXx: 12 }), stats({ requests: 800, fourXx: 8 }));
    expect(v.state).toBe('problem');
    expect(v.reasons[0]).toBe('4xx on 40% of requests against 1% on live');
  });
  it('one or two stray 4xx never make a problem, however small the sample', () => {
    expect(judge(stats({ requests: 25, fourXx: 2 }), stats({ requests: 800, fourXx: 0 })).state).toBe('clean');
  });
  it('slow is only a note: over 1 s and over twice live', () => {
    const slow = judge(stats({ p95: 2600 }), stats({ requests: 800, p95: 1000 }));
    expect(slow.state).toBe('clean');
    expect(slow.notes[0]).toContain('p95 2600 ms is over twice live');
    expect(judge(stats({ p95: 900 }), stats({ p95: 100 })).notes).toEqual([]);          // under the floor
    expect(judge(stats({ p95: 2000 }), stats({ p95: 1500 })).notes).toEqual([]);        // not twice live's
    expect(judge(stats({ p95: 5000 }), stats({ requests: 3, p95: 100 })).notes).toEqual([]); // live has too little to compare with
  });
});

const alias = (version: string, extra?: Record<string, number>) => ({ version, extra });

function fakeDeps(over: Partial<CheckDeps> & { aliases?: Record<string, ReturnType<typeof alias>>; logs?: Record<string, string[]> } = {}) {
  const calls: Array<{ fn: string; version: string; since: string }> = [];
  const aliases = over.aliases ?? {};
  const logs = over.logs ?? {};
  const deps: CheckDeps = {
    functionName: (m) => `easy-surfaces-prod-api-${m}`,
    getAlias: async (fn) => aliases[fn] ?? alias('1'),
    publishedAt: async () => new Date('2026-12-09T19:05:00.000Z'),
    readVersion: async (fn, version, since) => { calls.push({ fn, version, since: since.toISOString() }); const m = logs[`${fn}:${version}`] ?? []; return { streams: m.length ? 1 : 0, messages: m }; },
    now: () => new Date('2026-12-09T22:00:00.000Z'),
    ...over
  };
  return { deps, calls };
}

describe('checkModules', () => {
  it('lists a module with no canary and reads no logs for it', async () => {
    const { deps, calls } = fakeDeps({ aliases: { 'easy-surfaces-prod-api-auth': alias('14') } });
    expect(await checkModules(['auth'], deps)).toEqual([{ module: 'auth', functionName: 'easy-surfaces-prod-api-auth', state: 'none' }]);
    expect(calls).toEqual([]);
  });
  it('reports a promote still moving without judging it', async () => {
    const { deps, calls } = fakeDeps({ aliases: { 'easy-surfaces-prod-api-ops': alias('12', { '11': 1 }) } });
    expect(await checkModules(['ops'], deps)).toMatchObject([{ module: 'ops', state: 'moving', from: '11' }]);
    expect(calls).toEqual([]);
  });
  it('reads the canary and live versions over the same window, starting when the canary was published', async () => {
    const fn = 'easy-surfaces-prod-api-ops';
    const { deps, calls } = fakeDeps({
      aliases: { [fn]: alias('11', { '12': 0.1 }) },
      logs: { [`${fn}:12`]: Array.from({ length: 25 }, () => req(200)), [`${fn}:11`]: Array.from({ length: 100 }, () => req(200)) }
    });
    const [r] = await checkModules(['ops'], deps);
    expect(r).toMatchObject({ module: 'ops', state: 'clean', live: '11', canary: '12', weight: 0.1, since: '2026-12-09T19:05:00.000Z' });
    expect(calls.map((c) => [c.version, c.since])).toEqual([['12', '2026-12-09T19:05:00.000Z'], ['11', '2026-12-09T19:05:00.000Z']]);
  });
  it('falls back to the last two hours when the version has no publish time', async () => {
    const fn = 'easy-surfaces-prod-api-ops';
    const { deps, calls } = fakeDeps({ aliases: { [fn]: alias('11', { '12': 0.1 }) }, publishedAt: async () => null });
    await checkModules(['ops'], deps);
    expect(calls[0].since).toBe(new Date(new Date('2026-12-09T22:00:00.000Z').getTime() - FALLBACK_WINDOW_MS).toISOString());
  });
  it('a canary with nothing in the logs waits; one with a 5xx is a problem', async () => {
    const fn = 'easy-surfaces-prod-api-heavy';
    const quiet = fakeDeps({ aliases: { [fn]: alias('12', { '13': 0.1 }) } });
    expect(await checkModules(['heavy'], quiet.deps)).toMatchObject([{ state: 'wait' }]);
    const bad = fakeDeps({ aliases: { [fn]: alias('12', { '13': 0.1 }) }, logs: { [`${fn}:13`]: [req(500)] } });
    expect(await checkModules(['heavy'], bad.deps)).toMatchObject([{ state: 'problem' }]);
  });
  it('checks every module it is given, in order', async () => {
    const { deps } = fakeDeps({ aliases: { 'easy-surfaces-prod-api-ops': alias('11', { '12': 0.1 }) } });
    const reports = await checkModules(['auth', 'ops', 'files'], deps);
    expect(reports.map((r) => [r.module, r.state])).toEqual([['auth', 'none'], ['ops', 'wait'], ['files', 'none']]);
  });
});

describe('describeReport and exitCodeFor', () => {
  const base = { module: 'ops', functionName: 'f', live: '11', canary: '12', weight: 0.1, since: '2026-12-09T19:05:00.000Z', canaryStats: stats(), liveStats: stats({ version: '11', requests: 800 }) };
  const report = (state: 'clean' | 'wait' | 'problem', reasons: string[] = [], notes: string[] = []): ModuleReport => ({ ...base, state, verdict: { state, reasons, notes } });

  it('clean prints the exact promote command', () => {
    const text = describeReport(report('clean'), 'LAMBDA_ENV=prod node scripts/lambda-deploy.ts').join('\n');
    expect(text).toContain('ops: live v11, canary v12 at 10% since 2026-12-09 19:05Z');
    expect(text).toContain('CLEAN — promote with: LAMBDA_ENV=prod node scripts/lambda-deploy.ts --module ops --promote');
    expect(text).toContain('requests   50  5xx 0  4xx 0  crashes 0  p95 300 ms');
  });
  it('a problem prints why and the rollback command, never the promote one', () => {
    const text = describeReport(report('problem', ['1 request answered 5xx (GET /api/a 500)'])).join('\n');
    expect(text).toContain('PROBLEM — 1 request answered 5xx');
    expect(text).toContain('--module ops --rollback');
    expect(text).not.toContain('--promote');
  });
  it('a wait says nothing is wrong so far and offers no command that moves the alias', () => {
    const text = describeReport(report('wait', ['only 4 requests so far (needs 20)'])).join('\n');
    expect(text).toContain('WAIT — only 4 requests so far (needs 20). Nothing wrong so far.');
    expect(text).not.toContain('--promote');
  });
  it('notes are printed', () => {
    expect(describeReport(report('clean', [], ['p95 2600 ms is over twice live'])).join('\n')).toContain('note: p95 2600 ms is over twice live');
  });
  it('none and moving read plainly', () => {
    expect(describeReport({ module: 'auth', functionName: 'f', state: 'none' })).toEqual(['auth: no canary running.']);
    expect(describeReport({ module: 'ops', functionName: 'f', state: 'moving', from: '11' })[0]).toContain('still handing over');
  });
  it('exit code: 1 for any problem, else 2 if anything must wait, else 0', () => {
    const none: ModuleReport = { module: 'a', functionName: 'f', state: 'none' };
    expect(exitCodeFor([])).toBe(0);
    expect(exitCodeFor([none, report('clean')])).toBe(0);
    expect(exitCodeFor([none, report('clean'), report('wait')])).toBe(2);
    expect(exitCodeFor([{ module: 'o', functionName: 'f', state: 'moving', from: '11' }])).toBe(2);
    expect(exitCodeFor([report('wait'), report('problem'), report('clean')])).toBe(1);
  });
});

describe('runCanaryCheck refuses bad input before it reads anything', () => {
  const names = ['auth', 'ops'];
  it('an unknown module', async () => {
    await expect(runCanaryCheck('prod', 'nope', 20, names, (m) => m)).rejects.toThrow('not an API module');
  });
  it('a bad --min-requests', async () => {
    await expect(runCanaryCheck('prod', 'ops', 0, names, (m) => m)).rejects.toThrow('--min-requests');
    await expect(runCanaryCheck('prod', 'ops', Number('abc'), names, (m) => m)).rejects.toThrow('--min-requests');
  });
});
