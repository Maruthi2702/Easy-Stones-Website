import React, { useEffect, useState } from 'react';
import { API_URL } from '../../../config/api';
import { authFetch } from '../../../api/authFetch';

type Change = { id: string; fromName: string; toName: string; byName: string; at: string };

const day = (at: string) => {
    const d = new Date(at);
    return Number.isFinite(d.getTime()) ? d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
};

/**
 * Edit user → under Reports to: every change to it, newest first, with who made it (GET /api/admin/users/:id/reports-to-log,
 * kept by the server since 2026-12-23). Shows nothing until there is a change, and nothing if the log can't be read.
 */
export default function ReportsToHistory({ userId }: { userId: string }) {
    const [changes, setChanges] = useState<Change[] | null>(null);
    const [open, setOpen] = useState(false);
    useEffect(() => {
        let gone = false;
        authFetch(`${API_URL}/api/admin/users/${encodeURIComponent(userId)}/reports-to-log`)
            .then((res) => (res.ok ? res.json() : null))
            .then((data) => { if (!gone) setChanges(Array.isArray(data?.changes) ? data.changes : []); })
            .catch(() => { if (!gone) setChanges([]); });
        return () => { gone = true; };
    }, [userId]);
    if (!changes?.length) return null;
    const shown = open ? changes : changes.slice(0, 2);
    return (
        <div className="reports-to-history">
            <span className="reports-to-history-title">Changes to Reports to</span>
            <ul>
                {shown.map((c) => (
                    <li key={c.id}>
                        <span>{day(c.at)}</span> {c.fromName || 'No one'} → {c.toName || 'No one'}{c.byName ? <>, by {c.byName}</> : null}
                    </li>
                ))}
            </ul>
            {changes.length > 2 && (
                <button type="button" className="reports-to-history-more" onClick={() => setOpen((v) => !v)}>
                    {open ? 'Show fewer' : `Show all ${changes.length}`}
                </button>
            )}
        </div>
    );
}
