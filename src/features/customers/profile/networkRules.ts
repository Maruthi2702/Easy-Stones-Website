import { companyOf, contactOf, statusMeta } from '../../../utils/customerList';
import { formatPhoneForDisplay } from '../../../utils/phoneUtils';
import type { Loose } from '../../../types/records';

/*
 * Customer profile → Network: who is listed where, how long ago they were
 * visited, and what the search / filter / sort do. Pure rules, no React, so the
 * screen (NetworkTab.tsx) only lays them out. Design: claude.ai artifact
 * "Network Tab Redesign" (https://claude.ai/artifact/TnoQWZsCCY6kDjf8r7mFdK),
 * option B (owner's pick, 2026-12-01).
 */

/** A partner not visited for longer than this (or never) "needs a visit". */
export const NEEDS_VISIT_DAYS = 45;
/** Between this and NEEDS_VISIT_DAYS the age reads as a warning. */
export const WARN_VISIT_DAYS = 30;

export type GroupKey = 'fabricator' | 'builder' | 'contractor' | 'designer' | 'architect' | 'dealer' | 'kb' | 'other';

/**
 * The sections, in the order the owner asked for (2026-12-01): every builder in
 * one, then designers, contractors, architects, dealers, K&B and fabricators
 * each on their own; any type not named lands in Other. `types` are the stored
 * customer types, compared without case. Architect and K&B are not in the
 * customer type list yet (TYPE_OPTIONS in utils/customerForm.ts): their
 * sections appear on their own once those types exist.
 */
export const GROUPS: ReadonlyArray<{ key: GroupKey; label: string; types: readonly string[] }> = Object.freeze([
    { key: 'fabricator', label: 'Fabricators', types: ['fabricator'] },
    { key: 'builder', label: 'Builders', types: ['builder'] },
    { key: 'contractor', label: 'Contractors', types: ['contractor'] },
    { key: 'designer', label: 'Designers', types: ['designer'] },
    { key: 'architect', label: 'Architects', types: ['architect'] },
    { key: 'dealer', label: 'Dealers', types: ['dealer'] },
    { key: 'kb', label: 'K&B', types: ['k&b', 'kitchen & bath', 'kitchen and bath'] },
    { key: 'other', label: 'Other', types: [] }
]);

export const groupKeyOf = (customerType: unknown): GroupKey => {
    const t = String(customerType ?? '').trim().toLowerCase();
    return GROUPS.find((g) => g.types.includes(t))?.key ?? 'other';
};

export type VisitTone = 'ok' | 'warn' | 'bad';
export type VisitAge = {
    /** Whole days since the last visit; null when there has never been one. */
    days: number | null;
    /** "13 days ago", "5 months ago", "Never visited". */
    label: string;
    tone: VisitTone;
    needsVisit: boolean;
};

const DAY_MS = 86_400_000;
const ymdMs = (value: unknown): number | null => {
    const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(value ?? '').trim());
    return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : null;
};

/** How long ago a partner was last visited, as of `today` (YYYY-MM-DD). */
export const visitAge = (lastVisitDate: unknown, today: string): VisitAge => {
    const last = ymdMs(lastVisitDate);
    const now = ymdMs(today);
    if (last === null || now === null) return { days: null, label: 'Never visited', tone: 'bad', needsVisit: true };
    const days = Math.max(0, Math.round((now - last) / DAY_MS));
    const label = days === 0 ? 'Today' : days === 1 ? 'Yesterday' : days <= 90 ? `${days} days ago` : `${Math.round(days / 30.4)} months ago`;
    const needsVisit = days > NEEDS_VISIT_DAYS;
    return { days, label, tone: needsVisit ? 'bad' : days > WARN_VISIT_DAYS ? 'warn' : 'ok', needsVisit };
};

export type NetworkRow = {
    id: string;
    partner: Loose;
    name: string;
    initial: string;
    /** The person to ask for, when it isn't just the company again. */
    contact: string;
    phone: string;
    /** The stored customer type, shown beside the name in Other only. */
    type: string;
    group: GroupKey;
    status: { short: string; tone: string; closed: boolean };
    age: VisitAge;
};

export const rowOf = (partner: Loose, today: string): NetworkRow => {
    const name = companyOf(partner);
    return {
        id: String(partner._id),
        partner,
        name,
        initial: name.charAt(0).toUpperCase() || '?',
        contact: contactOf(partner),
        phone: formatPhoneForDisplay(partner.phone),
        type: String(partner.customerType ?? '').trim(),
        group: groupKeyOf(partner.customerType),
        status: statusMeta(partner.status),
        age: visitAge(partner.lastVisitDate, today)
    };
};

export type SortKey = 'name' | 'visit';
export type NetworkQuery = {
    query?: string;
    needsVisitOnly?: boolean;
    sortKey?: SortKey;
    /** 1 = A–Z / longest since the visit first, -1 = the reverse. */
    dir?: 1 | -1;
};

export type NetworkGroup = { key: GroupKey; label: string; rows: NetworkRow[]; needsVisit: number };

const digits = (s: string) => s.replace(/\D/g, '');

/** Name, contact and phone, spacing and punctuation aside; the phone also by its digits. */
export const matchesQuery = (row: NetworkRow, query: string): boolean => {
    const q = query.trim().toLowerCase();
    if (!q) return true;
    if ([row.name, row.contact, row.phone].some((v) => v.toLowerCase().includes(q))) return true;
    const qd = digits(q);
    return qd.length >= 3 && digits(row.phone).includes(qd);
};

const byName = (a: NetworkRow, b: NetworkRow) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base', numeric: true });
// Never visited counts as the longest ago.
const visitDays = (r: NetworkRow) => (r.age.days === null ? Number.POSITIVE_INFINITY : r.age.days);

export const sortRows = (rows: NetworkRow[], sortKey: SortKey = 'name', dir: 1 | -1 = 1): NetworkRow[] =>
    [...rows].sort((a, b) => {
        if (sortKey === 'visit') {
            const x = visitDays(a), y = visitDays(b);
            if (x !== y) return (x > y ? -1 : 1) * dir;
        }
        return byName(a, b) * (sortKey === 'name' ? dir : 1);
    });

export type Network = {
    groups: NetworkGroup[];
    /** Every partner linked, whatever is filtered. */
    total: number;
    /** How many the search / filter leaves. */
    matching: number;
    /** Partners that need a visit, among all of them (the chip's count). */
    needsVisitTotal: number;
};

/** The sections for a customer's partners: filtered, sorted, empty sections left out. */
export const buildNetwork = (partners: Loose[], today: string, q: NetworkQuery = {}): Network => {
    const all = partners.map((p) => rowOf(p, today));
    const kept = sortRows(
        all.filter((r) => (!q.needsVisitOnly || r.age.needsVisit) && matchesQuery(r, q.query ?? '')),
        q.sortKey, q.dir
    );
    const groups = GROUPS
        .map((g) => {
            const rows = kept.filter((r) => r.group === g.key);
            return { key: g.key, label: g.label, rows, needsVisit: rows.filter((r) => r.age.needsVisit).length };
        })
        .filter((g) => g.rows.length > 0);
    return { groups, total: all.length, matching: kept.length, needsVisitTotal: all.filter((r) => r.age.needsVisit).length };
};

/** One page of the sections: the rows `first`…`first + size` in on-screen order, regrouped. */
export const pageGroups = (groups: NetworkGroup[], first: number, size: number): NetworkGroup[] => {
    let skip = first;
    let room = size;
    const out: NetworkGroup[] = [];
    for (const g of groups) {
        if (room <= 0) break;
        if (skip >= g.rows.length) { skip -= g.rows.length; continue; }
        const rows = g.rows.slice(skip, skip + room);
        skip = 0;
        room -= rows.length;
        out.push({ ...g, rows, needsVisit: rows.filter((r) => r.age.needsVisit).length });
    }
    return out;
};
