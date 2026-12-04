/**
 * Dashboard → Goals: how the people are laid out and how a status reads (owner's design, 2026-12-04, claude.ai
 * artifact "Sales goals — all screens", row B). Pure rules, shared by the table and by Set goals so both group
 * the same way: a heading per branch (the viewer's own branch first, the rest A–Z, "Other" last), the viewer first
 * inside their branch, then by name. The pace rules themselves stay in salesGoals.ts.
 */
import type { MonthState } from './salesGoals.ts';

export type Groupable = { id: string; name: string; branch: string; you: boolean };
export type BranchGroup<T extends Groupable> = { branch: string; label: string; yours: boolean; people: T[] };

const OTHER = 'Other';

export function groupByBranch<T extends Groupable>(people: readonly T[]): BranchGroup<T>[] {
  const own = people.find((p) => p.you)?.branch.trim() || '';
  const byBranch = new Map<string, T[]>();
  for (const p of people) {
    const key = p.branch.trim();
    byBranch.set(key, [...(byBranch.get(key) ?? []), p]);
  }
  const rank = (key: string) => (key && key === own ? 0 : key ? 1 : 2);
  return [...byBranch.entries()]
    .sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b))
    .map(([key, list]) => ({
      branch: key || OTHER,
      label: key ? (key === own ? `${key} · your branch` : key) : OTHER,
      yours: Boolean(key) && key === own,
      people: [...list].sort((a, b) => Number(b.you) - Number(a.you) || a.name.localeCompare(b.name))
    }));
}

export type PaceChip = { tone: 'up' | 'dn' | 'mute'; icon: 'check' | 'down' | 'dash'; text: string };

const pts = (n: number) => `${n} ${n === 1 ? 'pt' : 'pts'}`;

/** The chip under a bar: the state in words, and how many points ahead of / behind the pace mark the rep is. */
export function paceChip(state: MonthState | 'met' | 'onpace' | 'behind' | 'none', pct: number | null, pace: number | null): PaceChip {
  const marked = pace == null ? null : Math.round(pace * 100);
  switch (state) {
    case 'met': return { tone: 'up', icon: 'check', text: 'Goal met' };
    case 'onpace': {
      const ahead = pct != null && marked != null ? pct - marked : 0;
      return { tone: 'up', icon: 'check', text: ahead > 0 ? `${pts(ahead)} ahead of pace` : 'On pace' };
    }
    case 'behind': {
      const behind = pct != null && marked != null ? Math.max(marked - pct, 1) : 1;
      return { tone: 'dn', icon: 'down', text: `${pts(behind)} behind pace` };
    }
    case 'under': return { tone: 'dn', icon: 'down', text: 'Under goal' };
    case 'upcoming': return { tone: 'mute', icon: 'dash', text: 'Upcoming' };
    default: return { tone: 'mute', icon: 'dash', text: 'No goal' };
  }
}

/** What a year of monthly goals looks like: none set, the same every month (to the cent), or shaped by hand. */
export type ShapeKind = 'none' | 'even' | 'custom';
export function shapeKind(months: readonly (number | null)[]): ShapeKind {
  if (months.every((m) => m == null)) return 'none';
  if (months.some((m) => m == null)) return 'custom';
  const v = months as number[];
  return Math.max(...v) - Math.min(...v) <= 1 ? 'even' : 'custom';
}
