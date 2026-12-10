/**
 * `node scripts/lambda-deploy.ts --canary-check [--module <name>] [--min-requests 20]` (LAMBDA_ENV picks the environment).
 *
 * Reads each API alias; for every one that has a canary running it reads CloudWatch Logs for the canary's version and for
 * the live version since the canary was published, and says whether it is safe to promote:
 *
 *   clean    enough requests, no 5xx, no crash / timeout lines, 4xx and speed in line with live  → exit 0
 *   wait     nothing wrong yet, but fewer than --min-requests answered by the canary             → exit 2
 *   problem  a 5xx, a crash / timeout / out-of-memory line, or clearly more 4xx than live        → exit 1
 *   moving   a promote is still handing over to warm instances: nothing to judge, wait           → exit 2
 *   none     no canary on that alias (listed, never a failure)                                   → exit 0
 *
 * It only reads: it never moves an alias. The answer prints the exact `--promote` / `--rollback` command.
 * Every rule here is a pure function (`lambda-canary-check.test.ts`); the AWS reads are injected.
 *
 * What a log means (src/lambda/handler.ts): each request ends with one JSON line `{"t":"req","status":200,"ms":47,...}`;
 * a Lambda that dies prints `Task timed out`, `Runtime.ExitError`, `Process exited`, or the handler's own
 * `[lambda] could not load` / `[lambda] not ready`. Stream names are `YYYY/MM/DD/<function>[<version>]<id>`.
 */

/** A canary needs this many requests before "clean" can be said: 4 requests proved nothing on 2026-12-09, 64 did. */
export const MIN_REQUESTS = 20;
/** The canary's 4xx share may be this far (in points of share) above the live version's before it is called a problem. */
export const FOURXX_MARGIN = 0.1;
/** ...and only once it has this many 4xx (one odd request is not a trend). */
export const FOURXX_MIN_COUNT = 3;
/** The canary's p95 is only called slow when it is over this many ms and over twice live's. */
export const SLOW_FLOOR_MS = 1000;

/** Text in a log line that means the function itself failed (not a request answered with an error). */
export const BAD_LOG_MARKERS = ['Task timed out', 'Runtime.', 'Process exited', 'out of memory', '[lambda] could not load', '[lambda] not ready', 'UnhandledPromiseRejection'] as const;

export type AliasState = { version: string; extra?: Record<string, number> };

export type AliasKind =
  | { kind: 'none' }
  | { kind: 'moving'; from: string }                          // a promote's warm-instance hand-over: the old version shows weight 1.0
  | { kind: 'canary'; version: string; weight: number };      // `version` takes `weight` (0–1) of the traffic

/** What the alias is doing. A weight of 0 is the leftover of a rolled-back canary; 1 (or more) is a hand-over, never a canary (--canary is 1–99). */
export function aliasKind(state: AliasState): AliasKind {
  const entries = Object.entries(state.extra ?? {}).filter(([, w]) => w > 0);
  if (!entries.length) return { kind: 'none' };
  const [version, weight] = entries[0];
  if (weight >= 1) return { kind: 'moving', from: version };
  return { kind: 'canary', version, weight };
}

export type LogLine =
  | { kind: 'req'; status: number; ms: number; method: string; route: string }
  | { kind: 'bad'; text: string };

/** One CloudWatch message → a request, a failure line, or nothing. The JSON may follow a `timestamp requestId INFO` prefix. */
export function readLogMessage(message: string): LogLine | null {
  if (message.includes('"t":"req"') && message.includes('{')) {
    try {
      const j = JSON.parse(message.slice(message.indexOf('{')).trim());
      if (j && j.t === 'req' && typeof j.status === 'number') {
        return { kind: 'req', status: j.status, ms: typeof j.ms === 'number' ? j.ms : 0, method: String(j.method ?? ''), route: String(j.route ?? '') };
      }
    } catch { /* a line that only looks like one */ }
    return null;
  }
  if (BAD_LOG_MARKERS.some((m) => message.includes(m))) return { kind: 'bad', text: message.trim().slice(0, 200) };
  return null;
}

export type VersionStats = {
  version: string;
  streams: number;
  requests: number;
  fiveXx: number;
  fourXx: number;
  crashes: number;
  p95: number;
  /** The first few of each, so the answer says what, not just how many. */
  examples: { fiveXx: string[]; crashes: string[] };
};

/** The 95th percentile in ms; with under 20 requests there is no real percentile, so the slowest. */
export function p95Of(msList: number[]): number {
  if (!msList.length) return 0;
  const ms = [...msList].sort((a, b) => a - b);
  return ms.length >= 20 ? ms[Math.ceil(ms.length * 0.95) - 1] : ms[ms.length - 1];
}

export function summarize(version: string, streams: number, messages: string[]): VersionStats {
  const times: number[] = [];
  const fives: string[] = [];
  const bad: string[] = [];
  let four = 0;
  let requests = 0;
  let fiveCount = 0;
  let crashes = 0;
  for (const m of messages) {
    const line = readLogMessage(m);
    if (!line) continue;
    if (line.kind === 'bad') { crashes++; if (bad.length < 3) bad.push(line.text); continue; }
    requests++;
    times.push(line.ms);
    if (line.status >= 500) { fiveCount++; if (fives.length < 3) fives.push(`${line.method} ${line.route} ${line.status}`); }
    else if (line.status >= 400) four++;
  }
  return { version, streams, requests, fiveXx: fiveCount, fourXx: four, crashes, p95: p95Of(times), examples: { fiveXx: fives, crashes: bad } };
}

export type Verdict = { state: 'clean' | 'wait' | 'problem'; reasons: string[]; notes: string[] };

/** Is the canary safe to promote, judged against the live version over the same window. Problems win over "wait": a 5xx on 3 requests still stops you. */
export function judge(canary: VersionStats, live: VersionStats, minRequests = MIN_REQUESTS): Verdict {
  const reasons: string[] = [];
  const notes: string[] = [];
  if (canary.fiveXx) reasons.push(`${canary.fiveXx} request${canary.fiveXx === 1 ? '' : 's'} answered 5xx${canary.examples.fiveXx.length ? ` (${canary.examples.fiveXx.join('; ')})` : ''}`);
  if (canary.crashes) reasons.push(`${canary.crashes} crash / timeout line${canary.crashes === 1 ? '' : 's'} in the log${canary.examples.crashes.length ? ` (${canary.examples.crashes[0]})` : ''}`);
  const canaryShare = canary.requests ? canary.fourXx / canary.requests : 0;
  const liveShare = live.requests ? live.fourXx / live.requests : 0;
  if (canary.fourXx >= FOURXX_MIN_COUNT && canaryShare > liveShare + FOURXX_MARGIN) {
    reasons.push(`4xx on ${pct(canaryShare)} of requests against ${pct(liveShare)} on live`);
  } else if (canary.fourXx) {
    notes.push(`${canary.fourXx} 4xx (live: ${live.fourXx} of ${live.requests}) — in line with live`);
  }
  if (live.requests >= minRequests && canary.p95 > SLOW_FLOOR_MS && canary.p95 > live.p95 * 2) {
    notes.push(`p95 ${canary.p95} ms is over twice live's ${live.p95} ms — look before promoting`);
  }
  if (reasons.length) return { state: 'problem', reasons, notes };
  if (canary.requests < minRequests) return { state: 'wait', reasons: [`only ${canary.requests} request${canary.requests === 1 ? '' : 's'} so far (needs ${minRequests})`], notes };
  return { state: 'clean', reasons: [], notes };
}

const pct = (x: number) => `${Math.round(x * 100)}%`;

export type ModuleReport =
  | { module: string; functionName: string; state: 'none' }
  | { module: string; functionName: string; state: 'moving'; from: string }
  | { module: string; functionName: string; state: 'clean' | 'wait' | 'problem'; live: string; canary: string; weight: number; since: string; canaryStats: VersionStats; liveStats: VersionStats; verdict: Verdict };

export type CheckDeps = {
  functionName: (module: string) => string;
  getAlias: (functionName: string) => Promise<AliasState>;
  /** When a version was published (the deploy writes `deployed <ISO>` in its description), or null. */
  publishedAt: (functionName: string, version: string) => Promise<Date | null>;
  /** The version's log lines since `since`, and how many log streams held them. */
  readVersion: (functionName: string, version: string, since: Date) => Promise<{ streams: number; messages: string[] }>;
  now: () => Date;
};

/** How far back to look when a version has no readable publish time. */
export const FALLBACK_WINDOW_MS = 2 * 3600 * 1000;

export async function checkModules(modules: readonly string[], deps: CheckDeps, minRequests = MIN_REQUESTS): Promise<ModuleReport[]> {
  const out: ModuleReport[] = [];
  for (const module of modules) {
    const functionName = deps.functionName(module);
    const state = await deps.getAlias(functionName);
    const kind = aliasKind(state);
    if (kind.kind === 'none') { out.push({ module, functionName, state: 'none' }); continue; }
    if (kind.kind === 'moving') { out.push({ module, functionName, state: 'moving', from: kind.from }); continue; }
    const since = (await deps.publishedAt(functionName, kind.version)) ?? new Date(deps.now().getTime() - FALLBACK_WINDOW_MS);
    const [c, l] = await Promise.all([deps.readVersion(functionName, kind.version, since), deps.readVersion(functionName, state.version, since)]);
    const canaryStats = summarize(kind.version, c.streams, c.messages);
    const liveStats = summarize(state.version, l.streams, l.messages);
    const verdict = judge(canaryStats, liveStats, minRequests);
    out.push({ module, functionName, state: verdict.state, live: state.version, canary: kind.version, weight: kind.weight, since: since.toISOString(), canaryStats, liveStats, verdict });
  }
  return out;
}

const stat = (s: VersionStats) => `requests ${String(s.requests).padStart(4)}  5xx ${s.fiveXx}  4xx ${s.fourXx}  crashes ${s.crashes}  p95 ${s.p95} ms`;

/** The lines printed for one module (a function so the wording is tested). `command` is the deploy script's invocation. */
export function describeReport(r: ModuleReport, command = 'LAMBDA_ENV=prod node scripts/lambda-deploy.ts'): string[] {
  if (r.state === 'none') return [`${r.module}: no canary running.`];
  if (r.state === 'moving') return [`${r.module}: a promote is still handing over to warm instances (version ${r.from} shows full weight). Nothing to judge — wait a few minutes.`];
  const head = `${r.module}: live v${r.live}, canary v${r.canary} at ${Math.round(r.weight * 100)}% since ${r.since.slice(0, 16).replace('T', ' ')}Z`;
  const lines = [head, `  canary v${r.canary}  ${stat(r.canaryStats)}`, `  live   v${r.live}  ${stat(r.liveStats)}`];
  for (const n of r.verdict.notes) lines.push(`  note: ${n}`);
  const mod = `--module ${r.module}`;
  if (r.state === 'clean') lines.push(`  CLEAN — promote with: ${command} ${mod} --promote`);
  else if (r.state === 'wait') lines.push(`  WAIT — ${r.verdict.reasons.join('; ')}. Nothing wrong so far. Use the app (or check again later).`);
  else lines.push(`  PROBLEM — ${r.verdict.reasons.join('; ')}`, `  Undo with: ${command} ${mod} --rollback`);
  return lines;
}

/** 1 if any module has a problem, 2 if none do but something must still wait, else 0. */
export function exitCodeFor(reports: ModuleReport[]): number {
  if (reports.some((r) => r.state === 'problem')) return 1;
  if (reports.some((r) => r.state === 'wait' || r.state === 'moving')) return 2;
  return 0;
}

// ---- the AWS side: reads only -------------------------------------------------------------------------------------

const region = () => process.env.AWS_REGION || 'us-east-2';

export async function awsDeps(functionName: (module: string) => string): Promise<CheckDeps> {
  const { LambdaClient, GetAliasCommand, GetFunctionConfigurationCommand } = await import('@aws-sdk/client-lambda');
  const logs = await import('@aws-sdk/client-cloudwatch-logs');
  const lambda = new LambdaClient({ region: region() });
  const cw = new logs.CloudWatchLogsClient({ region: region() });
  return {
    functionName,
    now: () => new Date(),
    async getAlias(fn) {
      const a = await lambda.send(new GetAliasCommand({ FunctionName: fn, Name: 'live' }));
      return { version: a.FunctionVersion!, extra: a.RoutingConfig?.AdditionalVersionWeights };
    },
    async publishedAt(fn, version) {
      const c = await lambda.send(new GetFunctionConfigurationCommand({ FunctionName: fn, Qualifier: version }));
      const iso = /^deployed (\S+)/.exec(c.Description ?? '')?.[1];
      const d = iso ? new Date(iso) : null;
      return d && !Number.isNaN(d.getTime()) ? d : null;
    },
    async readVersion(fn, version, since) {
      const group = `/aws/lambda/${fn}`;
      const names: string[] = [];
      let next: string | undefined;
      do {
        const page = await cw.send(new logs.DescribeLogStreamsCommand({ logGroupName: group, orderBy: 'LastEventTime', descending: true, nextToken: next }));
        let older = false;
        for (const s of page.logStreams ?? []) {
          if ((s.lastEventTimestamp ?? 0) < since.getTime()) { older = true; break; }   // newest first: everything after is older still
          if (s.logStreamName?.includes(`[${version}]`)) names.push(s.logStreamName);
        }
        next = older ? undefined : page.nextToken;
      } while (next);
      const messages: string[] = [];
      for (const name of names) {
        let token: string | undefined;
        for (;;) {
          const page = await cw.send(new logs.GetLogEventsCommand({ logGroupName: group, logStreamName: name, startFromHead: true, startTime: since.getTime(), nextToken: token }));
          for (const e of page.events ?? []) if (e.message) messages.push(e.message);
          if (!page.events?.length || !page.nextForwardToken || page.nextForwardToken === token) break;
          token = page.nextForwardToken;
        }
      }
      return { streams: names.length, messages };
    }
  };
}

/** The command: reads, prints, and returns the exit code. */
export async function runCanaryCheck(env: string, onlyModule: string | undefined, minRequests: number, allModules: readonly string[], functionName: (module: string) => string): Promise<number> {
  if (onlyModule && !allModules.includes(onlyModule)) throw new Error(`--module ${onlyModule}: not an API module (${allModules.join(', ')})`);
  if (!Number.isInteger(minRequests) || minRequests < 1) throw new Error('--min-requests is a whole number, 1 or more');
  const reports = await checkModules(onlyModule ? [onlyModule] : allModules, await awsDeps(functionName), minRequests);
  const command = `LAMBDA_ENV=${env} node scripts/lambda-deploy.ts`;
  for (const r of reports) for (const line of describeReport(r, command)) console.log(line);
  const running = reports.filter((r) => r.state !== 'none').length;
  if (!running) console.log('No canary is running on any checked module.');
  return exitCodeFor(reports);
}
