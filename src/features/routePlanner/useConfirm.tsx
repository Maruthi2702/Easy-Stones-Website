import { useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import DeleteConfirmModal from '../../components/shared/DeleteConfirmModal';

/**
 * The map's "are you sure?": the Sales page's own delete check (DeleteConfirmModal) instead of the
 * browser's `window.confirm`, which looks like a website warning, can't be styled, and is blocked
 * by some in-app browsers. `confirm(message)` answers true once Delete is pressed, false on
 * Cancel or a tap outside; draw `dialog` once in the page.
 */
export function useConfirm(): { confirm: (message: string) => Promise<boolean>; dialog: ReactNode } {
    const [message, setMessage] = useState<string | null>(null);
    const resolver = useRef<((answer: boolean) => void) | null>(null);

    const settle = useCallback((answer: boolean) => {
        resolver.current?.(answer);
        resolver.current = null;
        setMessage(null);
    }, []);

    const confirm = useCallback((text: string) => new Promise<boolean>(resolve => {
        resolver.current?.(false); // a second question replaces the first
        resolver.current = resolve;
        setMessage(text);
    }), []);

    const dialog = message === null ? null : (
        <DeleteConfirmModal request={{ message }} onConfirm={() => settle(true)} onCancel={() => settle(false)} />
    );
    return { confirm, dialog };
}
