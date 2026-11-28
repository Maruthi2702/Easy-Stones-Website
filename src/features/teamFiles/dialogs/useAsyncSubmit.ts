import { useCallback, useState } from 'react';

/** A dialog's save: locks while it sends, and keeps the server's sentence to show if it is refused. Closes itself when it worked. */
export function useAsyncSubmit(run: () => Promise<string | null>, onDone: () => void) {
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState('');
    const submit = useCallback(async () => {
        setSaving(true);
        setError('');
        const problem = await run().catch((e: Error) => e.message || 'That didn’t go through. Try again.');
        setSaving(false);
        if (problem) setError(problem); else onDone();
    }, [run, onDone]);
    return { saving, error, submit, setError };
}
