import { buildOrgTree } from '../../../utils/orgChart';
import type { OrgNode } from '../../../utils/orgChart';
import type { Loose } from '../../../types/records';
import type { UserRecord } from '../types';

/**
 * Users → Org chart: what the tree shows. The tree is orgChart.ts's (deactivated people left out, their reports moved
 * up, a loop cut once); this narrows it to a location and decides what starts open.
 */

/** Someone works at a location when it is their home or one of their assigned ones; All locations works at every one. */
export const worksAt = (person: Loose, location: string) => {
    if (!location) return true;
    const assigned: string[] = Array.isArray(person.assignedLocations) ? person.assignedLocations : [];
    return person.location === location || assigned.includes(location) || assigned.includes('*');
};

export type ChartRow = Omit<OrgNode, 'reports'> & {
    /** At the chosen location (false: shown only because someone below them is). */
    here: boolean;
    reports: ChartRow[];
};

/**
 * The chart for one location: everyone who works there, and the people above them so the line up to the top stays
 * whole (drawn faded). Empty location = everyone. `below` counts only the people kept.
 */
export function chartFor(users: readonly UserRecord[], location = ''): ChartRow[] {
    const name = (p: Loose) => String(p.displayName || '').trim() || String(p.username || '');
    const narrow = (node: OrgNode): ChartRow | null => {
        const reports = node.reports.map(narrow).filter((r): r is ChartRow => r !== null);
        const here = worksAt(node.person, location);
        if (!here && !reports.length) return null;
        return { ...node, here, reports, below: reports.reduce((n, r) => n + 1 + r.below, 0) };
    };
    // At the top, the people with someone under them come first (biggest first); people on their own follow, A–Z.
    return buildOrgTree(users as unknown as Loose[], name).map(narrow).filter((r): r is ChartRow => r !== null)
        .sort((a, b) => b.below - a.below || name(a.person).localeCompare(name(b.person)));
}

/** Who starts open: the top two levels, so a 200-person chart opens on its managers, not on every rep. */
export function openAtStart(rows: readonly ChartRow[], depth = 2): Set<string> {
    const open = new Set<string>();
    const walk = (list: readonly ChartRow[], level: number) => {
        if (level >= depth) return;
        for (const r of list) {
            if (r.reports.length) open.add(r.id);
            walk(r.reports, level + 1);
        }
    };
    walk(rows, 0);
    return open;
}

/** Every id with people under it (Expand all). */
export function allParents(rows: readonly ChartRow[]): Set<string> {
    const ids = new Set<string>();
    const walk = (list: readonly ChartRow[]) => { for (const r of list) { if (r.reports.length) ids.add(r.id); walk(r.reports); } };
    walk(rows);
    return ids;
}

/** How many people the chart shows (the chosen location's people and those above them). */
export const chartSize = (rows: readonly ChartRow[]) => rows.reduce((n, r) => n + 1 + r.below, 0);

