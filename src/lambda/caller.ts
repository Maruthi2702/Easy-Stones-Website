/**
 * Who is calling this function (src/lambda/README.md, "Front door"): Render's forwarder (`x-forward-secret`)
 * or CloudFront (`x-origin-verify`, a header it adds itself from the same app secret). Anything else is a person
 * who found API Gateway's own address and is refused. Each door has its own secret, so a secret that leaks from one
 * opens only that one, and a browser can't pretend to be the other by sending its header (CloudFront overwrites
 * `x-origin-verify`; Render's forwarder never reads it).
 */
import { secretMatches } from '../server/socketRelay.ts';
import type { Via } from '../server/requestVia.ts';

type Headers = Record<string, string | undefined>;

export function callerOf(headers: Headers | undefined, env: { FORWARD_SECRET?: string; EDGE_SECRET?: string }): Via | null {
  const h = headers ?? {};
  if (env.FORWARD_SECRET && secretMatches(h['x-forward-secret'], env.FORWARD_SECRET)) return 'render';
  if (env.EDGE_SECRET && secretMatches(h['x-origin-verify'], env.EDGE_SECRET)) return 'edge';
  return null;
}
