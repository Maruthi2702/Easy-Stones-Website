import { FEATURES, LEVEL_LABELS, levelFromPermissions } from '../../../utils/accessLevels';
import { ALL_PEOPLE, scopeOf } from '../../../utils/teamScope';
import { chainAbove, indexStaff, isActivePerson, managerIdOf, personId } from '../../../utils/orgChart';
import { staffWithPermissions } from './peopleFlags';
import type { Loose } from '../../../types/records';
import type { RoleRecord, UserRecord } from '../types';

/**
 * The person panel on Users (and the role preview on Roles & Permissions): who someone reports to, who reports to
 * them, and whose work they see on each people feature, counted with the same rule every screen uses (scopeOf).
 */
export type FeatureReach = { id: string; label: string; card: string; level: string; levelLabel: string; sees: 'everyone' | number | null };

const nameOf = (p: Loose | undefined) => String(p?.displayName || '').trim() || String(p?.username || '');

/** What a person with these switches sees, feature by feature: everyone, how many other people, or nothing (off). */
export function reachFor(person: Loose, permissions: string[], staff: Loose[]): FeatureReach[] {
    const viewer = { ...person, id: personId(person), permissions };
    const active = staff.filter(isActivePerson);
    const me = personId(person);
    return FEATURES.map((f) => {
        const level = levelFromPermissions(permissions, f.id);
        let sees: FeatureReach['sees'] = null;
        if (level !== 'none') {
            const team = scopeOf(viewer, f.id, active);
            sees = team === ALL_PEOPLE ? 'everyone' : [...team].filter((id) => id !== me).length;
        }
        return { id: f.id, label: f.label, card: f.card, level, levelLabel: LEVEL_LABELS[level], sees };
    });
}

export type PersonSummary = {
    chain: { id: string; name: string; inactive: boolean }[];
    direct: { id: string; name: string }[];
    belowCount: number;
    reach: FeatureReach[];
};

export function personSummary(user: UserRecord, users: readonly UserRecord[], roles: readonly RoleRecord[]): PersonSummary {
    const staff = staffWithPermissions(users, roles);
    const index = indexStaff(staff);
    const id = String(user._id);
    const chain = chainAbove(id, index).map((m) => ({ id: m, name: nameOf(index.byId.get(m)), inactive: !isActivePerson(index.byId.get(m)) })).reverse();
    const active = staff.filter(isActivePerson);
    const direct = active.filter((p) => managerIdOf(p) === id).map((p) => ({ id: personId(p), name: nameOf(p) })).sort((a, b) => a.name.localeCompare(b.name));
    let belowCount = 0;
    for (const p of active) if (personId(p) !== id && chainAbove(personId(p), index).includes(id)) belowCount += 1;
    const me = staff.find((p) => personId(p) === id) || { ...user, id };
    return { chain, direct, belowCount, reach: reachFor(me, (me.permissions as string[]) || [], staff) };
}

/** "Everyone", "Only their own", "5 people", "1 person", "Off". */
export const seesLabel = (r: FeatureReach) =>
    r.sees === null ? 'Off' : r.sees === 'everyone' ? 'Everyone' : r.sees === 0 ? 'Only their own' : `${r.sees} ${r.sees === 1 ? 'person' : 'people'}`;
