import { useCallback, useEffect, useMemo, useState } from 'react';
import { usePagination } from '../../components/shared/paginationConfig';
import { loadEmails, type EmailPage } from './emailLogApi';
import { dayRange, localDay, startingFilters, type Filters } from './emailLogView';

/**
 * The Email log's state: the filters, the page (shared `usePagination`: 25 / 50 / 100, a change of filter or size goes
 * back to page 1) and the one read. A slower answer for an older filter is never shown over a newer one.
 */
export function useEmailLog() {
  const today = useMemo(() => localDay(new Date()), []);
  const [filters, setFilters] = useState<Filters>(() => startingFilters(today));
  const [typed, setTyped] = useState('');
  const pager = usePagination();
  const [data, setData] = useState<EmailPage | null>(null);
  /** The read that last finished, by the filters it was for; "loading" is whenever that is not the filters now. */
  const [answered, setAnswered] = useState<{ key: string; error: string } | null>(null);
  const [reload, setReload] = useState(0);

  // The search box waits for a pause in typing before it asks.
  useEffect(() => {
    const t = window.setTimeout(() => setFilters(f => (f.search === typed ? f : { ...f, search: typed })), 300);
    return () => window.clearTimeout(t);
  }, [typed]);

  const { resetPage } = pager;
  const change = useCallback((patch: Partial<Filters>) => {
    setFilters(f => ({ ...f, ...patch }));
    if (!('search' in patch)) resetPage();
  }, [resetPage]);
  useEffect(() => { resetPage(); }, [filters.search, resetPage]);

  const { day, kind, result, search } = filters;
  const { currentPage, rowsPerPage } = pager;
  const key = JSON.stringify([day, kind, result, search.trim(), currentPage, rowsPerPage, reload]);
  useEffect(() => {
    const controller = new AbortController();
    const range = dayRange(day);
    loadEmails({ from: range?.from, to: range?.to, kind, result, q: search.trim(), page: currentPage, limit: rowsPerPage }, controller.signal)
      .then(page => { setData(page); setAnswered({ key, error: '' }); })
      .catch(e => { if ((e as Error)?.name === 'AbortError') return; setAnswered({ key, error: (e as Error).message }); });
    return () => controller.abort();
  }, [key, day, kind, result, search, currentPage, rowsPerPage]);

  return {
    today, filters, typed, setTyped, change, data, loading: answered?.key !== key, error: answered?.key === key ? answered.error : '', pager,
    refresh: () => setReload(n => n + 1)
  };
}
