/**
 * Sends one frame to one WebSocket connection through API Gateway's connection API:
 * `POST {endpoint}/@connections/{connectionId}` signed with SigV4 (service `execute-api`).
 *
 * Written against the signer directly instead of `@aws-sdk/client-apigatewaymanagementapi`: that client
 * is one more package in every bundle for a single request. 410 means the connection is gone (the
 * caller deletes its row); anything else that is not 2xx is an error the caller logs and moves past.
 */
import { createHash, createHmac } from 'node:crypto';
import { SignatureV4 } from '@smithy/signature-v4';
import type { HttpRequest } from '@smithy/types';

export type PostResult = 'ok' | 'gone';
export type Poster = (connectionId: string, data: string) => Promise<PostResult>;

type Credentials = { accessKeyId: string; secretAccessKey: string; sessionToken?: string };

/** `new Sha256(secret?)` the way the signer wants it, over node:crypto. */
export class Sha256 {
  private chunks: Uint8Array[] = [];
  private secret?: string | Uint8Array;
  constructor(secret?: string | Uint8Array) { this.secret = secret; }
  update(data: string | Uint8Array) { this.chunks.push(typeof data === 'string' ? Buffer.from(data) : data); }
  async digest(): Promise<Uint8Array> {
    const h = this.secret !== undefined ? createHmac('sha256', this.secret) : createHash('sha256');
    for (const c of this.chunks) h.update(c);
    return new Uint8Array(h.digest());
  }
  reset() { this.chunks = []; }
}

export function regionOf(endpoint: string): string {
  const m = /\.execute-api\.([a-z0-9-]+)\.amazonaws\.com/.exec(endpoint);
  if (!m) throw new Error(`REALTIME_WS_ENDPOINT "${endpoint}" is not an API Gateway address (https://<id>.execute-api.<region>.amazonaws.com/<stage>)`);
  return m[1];
}

/** A SigV4 signer for `service` over node:crypto (checked against AWS's published test vectors in realtime.test.ts). */
export const signerFor = (service: string, region: string, credentials: () => Promise<Credentials>, { applyChecksum = true }: { applyChecksum?: boolean } = {}) =>
  new SignatureV4({ service, region, sha256: Sha256 as never, credentials, applyChecksum });

export function createApiGatewayPoster({
  endpoint, credentials, fetchImpl = (...a) => globalThis.fetch(...a), now = () => new Date(), timeoutMs = 4000
}: {
  endpoint: string;
  credentials?: () => Promise<Credentials>;
  fetchImpl?: typeof fetch;
  now?: () => Date;
  timeoutMs?: number;
}): Poster {
  const url = new URL(endpoint);
  const region = regionOf(endpoint);
  const base = url.pathname.replace(/\/$/, '');
  let provider = credentials;
  const signer = signerFor('execute-api', region, async () => {
    provider ??= (await import('@aws-sdk/credential-provider-node')).defaultProvider() as () => Promise<Credentials>;
    return provider();
  });

  return async (connectionId, data) => {
    const request: HttpRequest = {
      method: 'POST', protocol: 'https:', hostname: url.hostname, port: undefined,
      path: `${base}/@connections/${encodeURIComponent(connectionId)}`,
      headers: { host: url.hostname, 'content-type': 'application/json' }, query: {}, body: data
    };
    const signed = await signer.sign(request, { signingDate: now() });
    const res = await fetchImpl(`https://${url.hostname}${signed.path}`, {
      method: 'POST', headers: signed.headers as Record<string, string>, body: data, signal: AbortSignal.timeout(timeoutMs)
    });
    if (res.status === 410) return 'gone';
    if (!res.ok) throw new Error(`API Gateway answered ${res.status} for a connection`);
    return 'ok';
  };
}
