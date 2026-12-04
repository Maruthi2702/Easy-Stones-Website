import { describe, it, expect } from 'vitest';
import { applySecurityHeaders, SECURITY_HEADERS, HSTS_HEADER } from './securityHeaders.ts';

const sink = () => {
  const headers: Record<string, string> = {};
  return { headers, res: { setHeader: (n: string, v: string) => { headers[n] = v; } } };
};

describe('applySecurityHeaders', () => {
  it('sets every header, and HSTS only over HTTPS', () => {
    const https = sink();
    applySecurityHeaders(https.res, true);
    expect(https.headers).toEqual({ ...SECURITY_HEADERS, 'Strict-Transport-Security': HSTS_HEADER });

    const http = sink();
    applySecurityHeaders(http.res, false);
    expect(http.headers['Strict-Transport-Security']).toBeUndefined();
    expect(http.headers['X-Content-Type-Options']).toBe('nosniff');
  });

  it('keeps the camera, location and microphone for the app itself', () => {
    const p = SECURITY_HEADERS['Permissions-Policy'];
    expect(p).toContain('camera=(self)');
    expect(p).toContain('geolocation=(self)');
    expect(p).toContain('microphone=(self)');
  });

  it('only stops other sites framing the app, with no script or image policy', () => {
    expect(SECURITY_HEADERS['Content-Security-Policy']).toBe("frame-ancestors 'self'");
  });
});
