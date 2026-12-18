import { useEffect, useState } from 'react';
import { isNoStatement, scopeKey, type StatementScope } from '../../utils/statementScope';
import { loadTieOut } from './statements/statementsApi';

type Answer = Awaited<ReturnType<typeof loadTieOut>>;

/**
 * The statement month on screen against its expenses (the tie-out strip, 2026-12-11). Read again whenever `refresh` changes (the
 * list reloaded). "Not on a statement yet" has no statement to read: the strip works it from the list itself.
 */
export function useTieOut(scope: StatementScope | null, refresh: unknown) {
  const key = scope && !isNoStatement(scope) ? scopeKey(scope) : '';
  const [answer, setAnswer] = useState<{ key: string; tie: Answer } | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!scope || !key) return undefined;
    let live = true;
    setError('');
    loadTieOut(scope.month, scope.issuer === 'encore' ? 'encore' : 'amex') // a tie-out is one bank's file; the page passes one strip per bank
      .then((tie) => { if (live) setAnswer({ key, tie }); })
      .catch((e: Error) => { if (live) setError(e.message || 'Couldn’t work out the statement.'); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the scope is read through its key
  }, [key, refresh]);
  return { tie: answer && answer.key === key ? answer.tie : null, error };
}
