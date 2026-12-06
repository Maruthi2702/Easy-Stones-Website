import { describe, expect, it } from 'vitest';
import { callerOf } from './caller.ts';

const env = { FORWARD_SECRET: 'render-secret', EDGE_SECRET: 'edge-secret' };

describe('who is calling the function', () => {
  it('knows Render by its forward secret and CloudFront by its origin-verify one', () => {
    expect(callerOf({ 'x-forward-secret': 'render-secret' }, env)).toBe('render');
    expect(callerOf({ 'x-origin-verify': 'edge-secret' }, env)).toBe('edge');
  });

  it('refuses everyone else, API Gateway’s own address included', () => {
    expect(callerOf({}, env)).toBeNull();
    expect(callerOf(undefined, env)).toBeNull();
    expect(callerOf({ 'x-forward-secret': 'guess' }, env)).toBeNull();
    expect(callerOf({ 'x-origin-verify': '' }, env)).toBeNull();
  });

  it('keeps the two doors apart: each secret opens only its own header', () => {
    expect(callerOf({ 'x-origin-verify': 'render-secret' }, env)).toBeNull();
    expect(callerOf({ 'x-forward-secret': 'edge-secret' }, env)).toBeNull();
  });

  it('a wrong header next to a right one does not matter', () => {
    expect(callerOf({ 'x-forward-secret': 'junk', 'x-origin-verify': 'edge-secret' }, env)).toBe('edge');
  });

  it('a door with no secret configured is closed, even to an empty header', () => {
    expect(callerOf({ 'x-origin-verify': 'anything' }, { FORWARD_SECRET: 'render-secret' })).toBeNull();
    expect(callerOf({ 'x-forward-secret': 'render-secret' }, { EDGE_SECRET: 'edge-secret' })).toBeNull();
    expect(callerOf({ 'x-forward-secret': '', 'x-origin-verify': '' }, { FORWARD_SECRET: '', EDGE_SECRET: '' })).toBeNull();
  });
});
