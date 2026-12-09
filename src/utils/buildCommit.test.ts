import { describe, expect, it } from 'vitest';
import { runningCommit } from './buildCommit.ts';

describe('which commit is running', () => {
  it('is Render\'s commit, cut to seven characters', () => {
    expect(runningCommit({ RENDER_GIT_COMMIT: 'a665c4391234567890' }, undefined)).toBe('a665c43');
  });
  it('is the commit stamped into a Lambda bundle when Render sets none', () => {
    expect(runningCommit({}, 'a665c43')).toBe('a665c43');
  });
  it('keeps the +dirty mark of a build from uncommitted changes', () => {
    expect(runningCommit({}, 'a665c43+dirty')).toBe('a665c43+dirty');
  });
  it('prefers Render\'s over a stamp', () => {
    expect(runningCommit({ RENDER_GIT_COMMIT: 'bbbbbbb1111' }, 'a665c43')).toBe('bbbbbbb');
  });
  it('is null when nothing says, so health never claims a commit it does not know', () => {
    expect(runningCommit({}, undefined)).toBeNull();
    expect(runningCommit({ RENDER_GIT_COMMIT: '  ' }, '')).toBeNull();
  });
});
