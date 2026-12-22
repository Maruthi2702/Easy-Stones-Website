import { describe, expect, it } from 'vitest';
import {
  EMAIL_KINDS, EMAIL_LOG_RETENTION_DAYS, ERROR_MAX, SUBJECT_MAX, VIEW_EMAIL_LOG, canViewEmailLog, cleanError, cleanKind, cleanResult, cleanSubject,
  kindLabel, recipientsOf, resultLabel, resultOf, retentionCutoff, runtimeLabel, runtimeName, emptyLine
} from './emailLog';

describe('who may open the log', () => {
  it('needs the switch and nothing else', () => {
    expect(canViewEmailLog({ permissions: [VIEW_EMAIL_LOG] })).toBe(true);
    expect(canViewEmailLog({ permissions: ['manage_users', 'view_team_locations'] })).toBe(false);
    expect(canViewEmailLog({})).toBe(false);
    expect(canViewEmailLog(null)).toBe(false);
  });
});

describe('kinds', () => {
  it('has each id once, with a label, and "other" last', () => {
    const ids = EMAIL_KINDS.map(k => k.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids[ids.length - 1]).toBe('other');
    for (const k of EMAIL_KINDS) expect(k.label.length).toBeGreaterThan(2);
  });
  it('reads an unknown kind as other, never throwing', () => {
    expect(cleanKind('visit_reminder')).toBe('visit_reminder');
    expect(cleanKind('visit-reminder')).toBe('other');
    expect(cleanKind(undefined)).toBe('other');
    expect(cleanKind(7)).toBe('other');
    expect(kindLabel('daily_report')).toBe('Daily Report');
    expect(kindLabel('nope')).toBe('Other');
  });
});

describe('results', () => {
  it('names what sendEmail answered', () => {
    expect(resultOf({ success: true, via: 'ses' })).toBe('sent');
    expect(resultOf({ success: true, via: 'smtp' })).toBe('sent_backup');
    expect(resultOf({ success: true })).toBe('sent');
    expect(resultOf({ success: false, via: null })).toBe('failed');
  });
  it('labels and cleans them', () => {
    expect(resultLabel('sent_backup')).toBe('Sent by Gmail backup');
    expect(resultLabel('weird')).toBe('weird');
    expect(cleanResult('failed')).toBe('failed');
    expect(cleanResult('bounced')).toBe('');
    expect(cleanResult(undefined)).toBe('');
  });
});

describe('text kept', () => {
  it('collapses whitespace and cuts a long subject or error', () => {
    expect(cleanSubject('  Selection\n  Sheet:   Ann  ')).toBe('Selection Sheet: Ann');
    expect(cleanSubject(undefined)).toBe('');
    const long = 'x'.repeat(500);
    expect(cleanSubject(long)).toHaveLength(SUBJECT_MAX);
    expect(cleanSubject(long).endsWith('…')).toBe(true);
    expect(cleanError(long)).toHaveLength(ERROR_MAX);
    expect(cleanError('short')).toBe('short');
  });
});

describe('recipients', () => {
  it('lists each address once in lower case, To before Cc', () => {
    expect(recipientsOf('Rep@Example.com', ['boss@example.com', 'REP@example.com'])).toEqual([
      { address: 'rep@example.com', role: 'to' }, { address: 'boss@example.com', role: 'cc' }
    ]);
  });
  it('splits an address list and drops blanks', () => {
    expect(recipientsOf('a@x.com, b@x.com; ,c@x.com')).toEqual([
      { address: 'a@x.com', role: 'to' }, { address: 'b@x.com', role: 'to' }, { address: 'c@x.com', role: 'to' }
    ]);
    expect(recipientsOf(['a@x.com', ' '], undefined)).toEqual([{ address: 'a@x.com', role: 'to' }]);
    expect(recipientsOf(undefined)).toEqual([]);
    expect(recipientsOf('', '')).toEqual([]);
  });
});

describe('which server', () => {
  it('is Render with no Lambda around', () => {
    expect(runtimeName({})).toBe('render');
    expect(runtimeLabel('render')).toBe('Render');
  });
  it('reads a Lambda by its function name, so jobs is not an API module', () => {
    expect(runtimeName({ AWS_LAMBDA_FUNCTION_NAME: 'easy-surfaces-prod-api-ops' })).toBe('lambda:ops');
    expect(runtimeName({ AWS_LAMBDA_FUNCTION_NAME: 'easy-surfaces-prod-jobs' })).toBe('lambda:jobs');
    expect(runtimeName({ AWS_LAMBDA_FUNCTION_NAME: 'something-else' })).toBe('lambda:something-else');
    expect(runtimeLabel('lambda:jobs')).toBe('AWS · jobs');
  });
  it('falls back to the app settings', () => {
    expect(runtimeName({ RUNTIME: 'lambda', MODULE: 'sales' })).toBe('lambda:sales');
    expect(runtimeName({ RUNTIME: 'lambda' })).toBe('lambda:api');
    expect(runtimeLabel('')).toBe('');
    expect(runtimeLabel('other')).toBe('other');
  });
});

describe('retention and empty state', () => {
  it('keeps a year', () => {
    expect(EMAIL_LOG_RETENTION_DAYS).toBe(365);
    expect(retentionCutoff(new Date('2026-12-21T00:00:00Z')).toISOString()).toBe('2025-12-21T00:00:00.000Z');
  });
  it('words the empty list', () => {
    expect(emptyLine(true)).toMatch(/filters/);
    expect(emptyLine(false)).toMatch(/yet/);
  });
});
