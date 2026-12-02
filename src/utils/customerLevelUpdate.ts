/**
 * Working out a bulk level change from a spreadsheet (scripts/sps-level-update.ts).
 *
 * A row is matched to a customer by company name the way an SPS name is (`spsKey`: trimmed,
 * lowercased, inner spaces kept) — nothing looser, so a near-miss is listed and left alone
 * rather than guessed. A name held by two customers, a name twice in the sheet with two
 * different levels, or a level that isn't Level - 1…4 is also listed and left alone.
 * `priceLevel` follows the level (src/utils/customerRecord.ts `priceLevelOf`).
 */
import { spsKey } from './spsSheet.ts';
import { priceLevelOf } from './customerRecord.ts';

export interface SheetRow {
  company: string;
  level: string;
}
export interface LevelCustomer {
  id: string;
  company: string;
  level: string;
  priceLevel: number;
}
export interface LevelChange {
  id: string;
  company: string;
  from: string;
  to: string;
  fromPrice: number;
  toPrice: number;
}
export interface LevelPlan {
  changes: LevelChange[];
  same: number;
  notFound: string[];
  ambiguous: string[];
  badLevel: { company: string; level: string }[];
  conflicting: string[];
}

/** "level - 3", "Level-3", "Level 3" → "Level - 3"; anything else → null. */
export const normalLevel = (value: unknown): string | null => {
  const m = String(value ?? '').trim().match(/^level\s*-?\s*([1-4])$/i);
  return m ? `Level - ${m[1]}` : null;
};

export const planLevelUpdates = (sheet: SheetRow[], customers: LevelCustomer[]): LevelPlan => {
  const plan: LevelPlan = { changes: [], same: 0, notFound: [], ambiguous: [], badLevel: [], conflicting: [] };

  const byName = new Map<string, LevelCustomer[]>();
  for (const c of customers) {
    const key = spsKey(c.company);
    byName.set(key, [...(byName.get(key) ?? []), c]);
  }

  const wanted = new Map<string, { company: string; level: string }>();
  const conflicted = new Set<string>();
  for (const row of sheet) {
    const key = spsKey(row.company);
    if (!key) continue;
    const level = normalLevel(row.level);
    if (!level) {
      plan.badLevel.push({ company: row.company, level: String(row.level ?? '') });
      continue;
    }
    const earlier = wanted.get(key);
    if (earlier && earlier.level !== level) conflicted.add(key);
    else wanted.set(key, { company: row.company, level });
  }

  for (const [key, { company, level }] of wanted) {
    if (conflicted.has(key)) {
      plan.conflicting.push(company);
      continue;
    }
    const held = byName.get(key) ?? [];
    if (held.length === 0) {
      plan.notFound.push(company);
      continue;
    }
    if (held.length > 1) {
      plan.ambiguous.push(company);
      continue;
    }
    const c = held[0];
    if (c.level === level) {
      plan.same += 1;
      continue;
    }
    plan.changes.push({
      id: c.id,
      company: c.company,
      from: c.level,
      to: level,
      fromPrice: c.priceLevel,
      toPrice: priceLevelOf(level) ?? c.priceLevel
    });
  }
  return plan;
};
