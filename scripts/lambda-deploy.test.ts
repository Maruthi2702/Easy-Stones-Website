import fs from 'node:fs';
import path from 'node:path';
import { X509Certificate } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { RUNTIME_FILES, targetFor } from './lambda-deploy.ts';

describe('Lambda Postgres TLS assets', () => {
  it('ships the RDS trust bundle at the path the bundled connection code reads', () => {
    const ca = 'src/db/rds-ca/global-bundle.pem';
    expect(RUNTIME_FILES).toContain(ca);
    const pem = fs.readFileSync(path.resolve(import.meta.dirname, '..', ca), 'utf8');
    const certs = pem.match(/-----BEGIN CERTIFICATE-----[\s\S]+?-----END CERTIFICATE-----/g)!;
    expect(certs.length).toBeGreaterThan(0);
    expect(certs.every(cert => new X509Certificate(cert).ca)).toBe(true);
  });
});

describe('which function a deploy targets', () => {
  it('names the three kinds the way the infra does', () => {
    expect(targetFor('api', 'ops', 'dev')).toMatchObject({ functionName: 'easy-surfaces-dev-api-ops', entry: 'src/lambda/handler.ts' });
    expect(targetFor('jobs', undefined, 'prod')).toMatchObject({ functionName: 'easy-surfaces-prod-jobs', entry: 'src/lambda/jobs.ts' });
    expect(targetFor('realtime', undefined, 'dev')).toMatchObject({ functionName: 'easy-surfaces-dev-realtime', entry: 'src/lambda/realtime.ts' });
  });
  it('refuses an API function with no usable module name', () => {
    expect(() => targetFor('api', undefined, 'dev')).toThrow(/--module/);
    expect(() => targetFor('api', '../x', 'dev')).toThrow(/--module/);
  });
  it('builds from entry files that exist and export a handler', () => {
    for (const kind of ['api', 'jobs', 'realtime'] as const) {
      const t = targetFor(kind, 'ops', 'dev');
      const text = fs.readFileSync(path.resolve(import.meta.dirname, '..', t.entry), 'utf8');
      expect(text).toMatch(/export const handler\b/);
    }
  });
});
