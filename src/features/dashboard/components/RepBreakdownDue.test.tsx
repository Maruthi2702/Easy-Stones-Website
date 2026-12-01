// @vitest-environment jsdom
// Sales Visits → By rep: the "Due visits" column (this week's visits done of the customers due) shows only once someone has
// something tracked, says On leave for someone away, and adds up the team.
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import RepBreakdownTable from './RepBreakdownTable';

const row = (id: string, name: string) => ({ id, name, branch: 'Seattle', you: false, inactive: false, visits: 3, resources: 1, followUps: 2, late: 0, todayStops: 0, judged: 0, onSite: 0 });
const rows = [row('a1', 'Maria Ortiz'), row('a2', 'Jon Tate'), row('a3', 'Dee Away')];
afterEach(cleanup);

describe('By rep → Due visits', () => {
  it('has no column until something is tracked', () => {
    render(<RepBreakdownTable rows={rows} onPick={() => {}} />);
    expect(screen.queryByText('Due visits')).toBeNull();
    cleanup();
    render(<RepBreakdownTable rows={rows} onPick={() => {}} dueVisits={new Map([['a1', { done: 0, target: 0, overdue: 0, onLeave: false }]])} />);
    expect(screen.queryByText('Due visits')).toBeNull();
  });

  it('shows done of due per person, marks overdue, says On leave and totals the rest', () => {
    const due = new Map([
      ['a1', { done: 2, target: 4, overdue: 1, onLeave: false }],
      ['a2', { done: 3, target: 3, overdue: 0, onLeave: false }],
      ['a3', { done: 0, target: 5, overdue: 0, onLeave: true }]
    ]);
    render(<RepBreakdownTable rows={rows} onPick={() => {}} dueVisits={due} />);
    expect(screen.getByRole('columnheader', { name: 'Due visits' })).toBeTruthy();
    const cell = (text: string) => screen.getByText(text);
    expect(cell('2 of 4').getAttribute('title')).toBe('1 overdue');
    expect(cell('2 of 4').className).toContain('is-late');
    expect(cell('3 of 3')).toBeTruthy();
    expect(cell('On leave')).toBeTruthy();
    expect(cell('5 of 7')).toBeTruthy(); // the Total row leaves out the person on leave
  });
});
