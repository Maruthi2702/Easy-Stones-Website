// @vitest-environment jsdom
// "Looks already saved": which receipt it is, and what "Update the saved one" would do or why it isn't offered.
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import RepeatLine from './RepeatLine';

afterEach(() => { cleanup(); });
const repeat = { id: 'r1', merchant: 'LOWES', date: '2026-11-24', cents: 8000, status: 'waiting', canMerge: true, clearsApprovals: false };
const text = (o = {}) => render(<RepeatLine repeat={{ ...repeat, ...o }} />).container.textContent || '';

describe('RepeatLine', () => {
  it('names the saved receipt', () => {
    expect(text()).toMatch(/You already saved LOWES, \$80\.00 on 11-24-2026\. Is this a second purchase\?/);
  });
  it('an updatable one says what updating takes and keeps', () => {
    expect(text()).toMatch(/takes this photo, total and category and keeps “LOWES”/);
    expect(text()).not.toMatch(/approvals start again/);
  });
  it('says approvals start again when updating would take them back', () => {
    cleanup();
    expect(text({ clearsApprovals: true })).toMatch(/Its approvals start again\./);
  });
  it('an approved receipt can\'t be updated, and says so', () => {
    cleanup();
    const t = text({ canMerge: false, status: 'approved' });
    expect(t).toMatch(/already approved, so it can’t be updated/);
    expect(t).not.toMatch(/takes this photo/);
  });
  it('one the person may not edit says nothing about updating', () => {
    cleanup();
    const t = text({ canMerge: false, status: 'waiting' });
    expect(t).not.toMatch(/update|approved/);
  });
});
