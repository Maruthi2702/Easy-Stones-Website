import { useEffect, useState } from 'react';
import { getExpense } from './cardReceiptsApi';
import type { Expense } from './types';

/**
 * A list row has no activity history (audit R-07, `historyOmitted`); the open receipt reads it from GET /expenses/:id and
 * answers the same expense with it filled in. A failed read leaves the row as it was (the drawer shows no Activity section).
 * A receipt that came back from a save already has its history, so nothing is fetched for it.
 */
export function useOpenedHistory(e: Expense | null): Expense | null {
  const [loaded, setLoaded] = useState<{ id: string; stamp: string; history: Expense['history'] } | null>(null);
  const id = e?.id ?? '';
  const stamp = e?.updatedAt ?? '';
  const need = Boolean(e?.historyOmitted);
  useEffect(() => {
    if (!id || !need) return;
    let live = true;
    getExpense(id).then((r) => { if (live) setLoaded({ id, stamp, history: r.expense.history }); }).catch(() => {});
    return () => { live = false; };
  }, [id, stamp, need]);
  if (!e || !need) return e;
  return loaded && loaded.id === id && loaded.stamp === stamp ? { ...e, history: loaded.history, historyOmitted: false } : e;
}
