/**
 * Run the start-up seeds (and, when asked, the database migrations) on the jobs function — what Render did at every start.
 *
 *   node scripts/lambda-seeds.ts                        check migrations (refuses to seed while any are pending), then seed
 *   node scripts/lambda-seeds.ts --migrations apply     run the pending migrations first (what `npm run pg:migrate -- --apply` does)
 *   node scripts/lambda-seeds.ts --migrations skip      seed without looking at migrations
 *
 * Do it after every deploy that adds a migration or a permission grant: nothing else gives a new feature's permissions
 * to the standard roles on Lambda. Safe to run again (every step does nothing when it has nothing to do). Waits for the
 * answer and exits 1 when the run failed. LAMBDA_ENV (dev | staging | prod) names the function; AWS credentials as for
 * lambda-deploy.ts. Code: src/services/startupSeeds.ts, src/services/startupJob.ts.
 */
import { fileURLToPath } from 'node:url';
import path from 'node:path';

type Result = { job?: string; ok?: boolean; skipped?: boolean; note?: string; ms?: number };

export function seedsPayload(argv: string[]): { job: string; payload: { migrations: string } } {
  const at = argv.indexOf('--migrations');
  const migrations = at >= 0 ? argv[at + 1] : 'check';
  if (!['check', 'apply', 'skip'].includes(String(migrations))) throw new Error('--migrations is check, apply or skip');
  return { job: 'startup-seeds', payload: { migrations: String(migrations) } };
}

/** What to print and the exit code for what the jobs function answered. */
export function describeResult(result: Result | null, functionError?: string): { text: string; code: number } {
  if (functionError) return { text: `The function failed (${functionError}). See its log.`, code: 1 };
  if (!result) return { text: 'No answer from the function.', code: 1 };
  if (result.skipped) return { text: 'Another run holds the job right now; nothing was done. Try again in a minute.', code: 1 };
  return { text: `${result.ok ? 'OK' : 'FAILED'}: ${result.note ?? ''} (${result.ms ?? '?'} ms)`, code: result.ok ? 0 : 1 };
}

async function main() {
  const env = process.env.LAMBDA_ENV || 'dev';
  const event = seedsPayload(process.argv.slice(2));
  const { LambdaClient, InvokeCommand } = await import('@aws-sdk/client-lambda');
  const lambda = new LambdaClient({ region: process.env.AWS_REGION || 'us-east-2' });
  const FunctionName = `easy-surfaces-${env}-jobs`;
  console.log(`${FunctionName}: ${JSON.stringify(event.payload)} …`);
  const out = await lambda.send(new InvokeCommand({ FunctionName, InvocationType: 'RequestResponse', Payload: Buffer.from(JSON.stringify(event)) }));
  const body = out.Payload ? Buffer.from(out.Payload).toString('utf8') : '';
  let result: Result | null = null;
  try { result = body ? JSON.parse(body) as Result : null; } catch { /* a runtime error is not our JSON */ }
  const { text, code } = describeResult(result, out.FunctionError ? body.slice(0, 300) : undefined);
  console.log(text);
  process.exit(code);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
