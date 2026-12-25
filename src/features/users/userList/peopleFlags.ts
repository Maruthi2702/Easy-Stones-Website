import { accessFlags } from '../../../utils/accessCheck';
import { managerIdOf } from '../../../utils/orgChart';
import type { Loose } from '../../../types/records';
import type { RoleRecord, UserRecord } from '../types';

/**
 * The Users page's warnings about Reports to (design: the claude.ai Doc **Who sees whom**): who needs a Reports to and
 * has none, whose manager is deactivated, who is on a loop, and who skips their branch manager. The rules are
 * accessFlags' (src/utils/accessCheck.ts, the same as the check script's); this only joins each person to their
 * role's switches and words the result for the screen.
 */
export type PersonFlag = 'needsReportsTo' | 'managerInactive' | 'onLoop' | 'skipping';

/** In the order the chips show, worst first. */
export const FLAG_ORDER: readonly PersonFlag[] = ['managerInactive', 'onLoop', 'needsReportsTo', 'skipping'];

export const FLAG_WORDS: Readonly<Record<PersonFlag, { chip: (n: number) => string; row: string; tone: 'red' | 'amber' | 'blue'; title: string }>> = {
    managerInactive: {
        chip: (n) => `${n} ${n === 1 ? 'has' : 'have'} a deactivated manager`,
        row: 'Manager deactivated',
        tone: 'red',
        title: 'The person they report to is deactivated. Until someone is picked, they count as reporting to the next manager up.'
    },
    onLoop: {
        chip: (n) => `${n} on a Reports to loop`,
        row: 'Loop',
        tone: 'red',
        title: 'Reports to goes round in a circle here. Pick someone else for one of them.'
    },
    needsReportsTo: {
        chip: (n) => `${n} ${n === 1 ? 'needs' : 'need'} a Reports to`,
        row: 'Needs one',
        tone: 'amber',
        title: 'They write a Weekly Report, or work where a manager sees only their own people, so they need a Reports to.'
    },
    skipping: {
        chip: (n) => `${n} skip${n === 1 ? 's' : ''} their branch manager`,
        row: 'Skips branch manager',
        tone: 'blue',
        title: 'They report to someone who doesn’t work at their location. Place screens are unchanged.'
    }
};

export type PeopleFlags = {
    byId: Map<string, PersonFlag[]>;
    counts: Record<PersonFlag, number>;
};

/** Each person with their role's switches, as accessFlags reads them. A role the page can't read gives none. */
export const staffWithPermissions = (users: readonly UserRecord[], roles: readonly RoleRecord[]): Loose[] => {
    const perms = new Map(roles.map((r) => [r.name, r.permissions || []]));
    return users.map((u) => ({ ...u, id: String(u._id), permissions: perms.get(u.role) || [] }));
};

export function peopleFlags(users: readonly UserRecord[], roles: readonly RoleRecord[]): PeopleFlags {
    const flags = accessFlags(staffWithPermissions(users, roles));
    const byId = new Map<string, PersonFlag[]>();
    const counts = { needsReportsTo: 0, managerInactive: 0, onLoop: 0, skipping: 0 } as Record<PersonFlag, number>;
    for (const flag of FLAG_ORDER) {
        for (const id of flags[flag]) {
            counts[flag] += 1;
            const list = byId.get(id);
            if (list) list.push(flag); else byId.set(id, [flag]);
        }
    }
    return { byId, counts };
}

/** Everyone's display name by id, built once per list. */
export const namesById = (users: readonly UserRecord[]): Map<string, string> =>
    new Map(users.map((u) => [String(u._id), String(u.displayName || '').trim() || String(u.username || '')]));

/** The name a row shows under Reports to, or '' for nobody (a manager no longer on the list shows as such). */
export function reportsToName(user: UserRecord, names: ReadonlyMap<string, string>): string {
    const id = managerIdOf(user);
    if (!id) return '';
    return names.get(id) ?? 'Someone no longer on the list';
}
