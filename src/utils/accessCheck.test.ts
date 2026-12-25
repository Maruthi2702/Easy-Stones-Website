import { describe, expect, it } from 'vitest';
import { checkAccess } from './accessCheck.ts';

const p = (id: string, locs: string[], permissions: string[] = [], reportsToId: string | null = null, extra: Record<string, unknown> = {}) =>
  ({ _id: id, assignedLocations: locs, location: locs[0] === '*' ? '' : locs[0], permissions, reportsToId, ...extra });

describe('the access sign-off check', () => {
  it('finds no change for today’s switches on clean data', () => {
    const staff = [
      p('ceo', ['*'], ['view_all_visits']), p('mgr', ['Kent'], ['view_branch_visits', 'view_team_calendar', 'view_team_locations'], 'ceo'),
      p('rep', ['Kent'], ['write_weekly_report'], 'mgr'), p('rep2', ['Seattle'], [], 'mgr')
    ];
    const r = checkAccess(staff);
    expect(r.people).toBe(4);
    expect(r.changed).toEqual([]);
    expect(r.flags).toEqual({ needsReportsTo: [], managerInactive: [], onLoop: [], skipping: [] });
  });

  it('names a change a stale home location would make', () => {
    const staff = [p('mgr', ['Kent'], ['view_branch_visits']), p('s', ['Seattle'])];
    staff[0].location = 'Seattle';
    expect(checkAccess(staff).changed).toEqual([{ viewer: 'mgr', feature: 'visits_view', gained: ['s'], lost: [] }]);
  });

  it('lists who the skip rule would hide, and from whom', () => {
    const staff = [p('ceo', ['*']), p('mgr', ['Puyallup'], ['view_branch_visits']), p('zoe', ['Puyallup'], [], 'ceo')];
    expect(checkAccess(staff).skipHidden).toEqual([{ person: 'zoe', hiddenFrom: ['mgr'] }]);
  });

  it('flags a missing Reports to, a deactivated manager and a loop', () => {
    const staff = [
      p('writer', ['Kent'], ['write_weekly_report']),
      p('lead', ['Seattle'], ['view_people_visits']), p('under', ['Seattle']),
      p('gone', ['Kent'], [], null, { isActive: false }), p('orphan', ['Kent'], [], 'gone'),
      p('a', ['Tacoma'], [], 'b'), p('b', ['Tacoma'], [], 'a')
    ];
    const { flags } = checkAccess(staff);
    expect(flags.needsReportsTo).toEqual(['under', 'writer']); // the lead uses My people themselves, so isn't asked
    expect(flags.managerInactive).toEqual(['orphan']);
    expect(flags.onLoop).toEqual(['a', 'b']);
  });

  it('never asks the top of the company, or a My people manager’s own managers, for a Reports to', () => {
    const staff = [
      p('owner', ['*'], [], null, { location: 'Seattle' }),
      p('boss', ['Seattle']),
      p('lead', ['Seattle'], ['view_people_visits'], 'boss'),
      p('rep', ['Seattle'])
    ];
    expect(checkAccess(staff).flags.needsReportsTo).toEqual(['rep']);
  });

  it('flags who skips their branch, and only active people', () => {
    const staff = [
      p('ceo', ['*']), p('mgr', ['Puyallup'], ['view_branch_visits'], 'ceo'), p('zoe', ['Puyallup'], [], 'ceo'), p('old', ['Puyallup'], [], 'ceo', { isActive: false }),
      p('solo', ['Tacoma'], [], 'ceo') // nobody at Tacoma sees by location, so there is no branch manager to skip
    ];
    // mgr reports to the CEO too, but is the branch manager: nobody at Puyallup is skipped over them.
    expect(checkAccess(staff).flags.skipping).toEqual(['zoe']);
  });
});
