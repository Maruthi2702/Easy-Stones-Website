import { useCallback, useEffect, useState } from 'react';
import { API_URL } from '../config/api';
import { authFetch } from './authFetch';
import type { Weeks } from '../utils/visitCadence';

/*
 * Visit schedule (src/utils/visitCadence.ts, src/routes/visitCadence.ts). The server decides who sees what — a rep's
 * own list, a team's with Team goals; a branch's settings and a customer's override only for Set visit schedule at
 * their own branches — so nothing here hides anything.
 */

export type DueItem = {
    customerId: string; company: string; contactName: string; city: string; level: string; location: string;
    weeks: Weeks; source: 'override' | 'level' | 'none';
    status: 'overdue' | 'due' | 'done'; dueOn: string; daysOverdue: number; plannedOn: string;
};

export type WeekSummary = { target: number; done: number; overdue: number; planned: number; left: number; unplanned: number };

export type PersonWeek = {
    id: string; name: string; branch: string; today: string; week: { start: string; end: string };
    you: boolean; canRemind: boolean;
    onLeave: boolean; daysOff: string[];
    summary: WeekSummary;
    lastWeek: { target: number; done: number; onLeave: boolean; missed: string[] };
    items: DueItem[];
    notDue: number;
};

export type VisitsDueAnswer = { today: string; canViewTeam: boolean; people: PersonWeek[] };

type Get<T> = { data: T | null; loading: boolean; error: string; reload: () => void; setData: (value: T | null) => void };

type Answer = { ok: boolean; body: Record<string, unknown> };
const inflightGets = new Map<string, Promise<Answer>>();

/**
 * One request for the same question asked twice at once. The Visits tab's "Visits due" panel and its Goals / By rep
 * view both ask for the same week on load, and the week is the dashboard's heaviest read (17 queries), so the second
 * asker waits for the first's answer instead of sending its own. `key` carries the refresh counters: a reload after a
 * save never reuses an answer that began before it, and a settled request is forgotten at once.
 */
function sharedGet(key: string, url: string): Promise<Answer> {
    const hit = inflightGets.get(key);
    if (hit) return hit;
    const request = (async (): Promise<Answer> => {
        const res = await authFetch(`${API_URL}${url}`);
        return { ok: res.ok, body: await res.json().catch(() => ({})) };
    })();
    inflightGets.set(key, request);
    const forget = () => { if (inflightGets.get(key) === request) inflightGets.delete(key); };
    request.then(forget, forget);
    return request;
}

/** A GET that keeps the last answer while a new one loads; `url` null does nothing. */
function useGet<T>(url: string | null, failure: string, refreshKey = 0): Get<T> {
    const [data, setData] = useState<T | null>(null);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState('');
    const [tick, setTick] = useState(0);
    useEffect(() => {
        if (!url) return undefined;
        let cancelled = false;
        setLoading(true);
        setError('');
        (async () => {
            try {
                const { ok, body } = await sharedGet(`${url}|${refreshKey}|${tick}`, url);
                if (cancelled) return;
                if (!ok) { setError(String(body?.message || failure)); return; }
                setData(body as T);
            } catch {
                if (!cancelled) setError(failure);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();
        return () => { cancelled = true; };
    }, [url, failure, tick, refreshKey]);
    const reload = useCallback(() => setTick((t) => t + 1), []);
    return { data, loading, error, reload, setData };
}

/** The week's list for these people: 'me', 'team', or a comma list of ids. `enabled` false asks for nothing. */
export const useVisitsDue = (reps: string, enabled = true, refreshKey = 0) =>
    useGet<VisitsDueAnswer>(enabled ? `/api/visit-cadence/week?reps=${encodeURIComponent(reps || 'me')}` : null, 'Could not load the visits due.', refreshKey);

export type Sent = { ok: boolean; message: string };

async function send(method: string, path: string, body?: unknown): Promise<{ ok: boolean; body: Record<string, unknown> }> {
    try {
        const res = await authFetch(`${API_URL}${path}`, {
            method, headers: { 'Content-Type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) })
        });
        return { ok: res.ok, body: await res.json().catch(() => ({})) };
    } catch {
        return { ok: false, body: { message: 'Could not reach the server. Try again.' } };
    }
}

/** A manager's Remind: sends that rep their list now. */
export async function remindRep(userId: string): Promise<Sent> {
    const r = await send('POST', '/api/visit-cadence/remind', { userId });
    if (!r.ok) return { ok: false, message: String(r.body.message || 'Could not send the reminder.') };
    const how = [r.body.email ? 'email' : '', r.body.push ? 'push' : ''].filter(Boolean).join(' and ');
    return { ok: true, message: `Reminder sent to ${r.body.name} by ${how}.` };
}

// ── A customer's schedule ────────────────────────────────────────────────

export type CustomerOverride = { mode: 'every' | 'none'; weeks: Weeks; until: string; reason: string; setBy: string; setAt: string };
export type CustomerSchedule = {
    customerId: string; location: string; level: number; tracked: boolean; today: string;
    weeks: Weeks; source: 'override' | 'level' | 'none'; levelWeeks: Weeks; branchStarted: boolean;
    lastVisit: string; nextDue: string;
    override: CustomerOverride | null;
    canChange: boolean;
    history: { kind: string; summary: string; by: string; at: string }[];
};

export const useCustomerSchedule = (customerId: string | null | undefined, enabled = true) => {
    const got = useGet<CustomerSchedule>(enabled && customerId ? `/api/visit-cadence/customers/${customerId}` : null, 'Could not load the visit schedule.');
    return got;
};

export async function saveOverride(customerId: string, body: { mode: 'every' | 'none'; weeks: Weeks; until: string; reason: string }): Promise<{ ok: true; schedule: CustomerSchedule } | { ok: false; message: string }> {
    const r = await send('PUT', `/api/visit-cadence/customers/${customerId}/override`, body);
    return r.ok ? { ok: true, schedule: r.body as unknown as CustomerSchedule } : { ok: false, message: String(r.body.message || 'Could not save the override.') };
}

export async function clearOverride(customerId: string): Promise<{ ok: true; schedule: CustomerSchedule } | { ok: false; message: string }> {
    const r = await send('DELETE', `/api/visit-cadence/customers/${customerId}/override`);
    return r.ok ? { ok: true, schedule: r.body as unknown as CustomerSchedule } : { ok: false, message: String(r.body.message || 'Could not clear the override.') };
}

// ── A branch's settings ──────────────────────────────────────────────────

export type BranchOverride = { customerId: string; company: string; contactName: string; mode: 'every' | 'none'; weeks: Weeks; until: string; reason: string; setBy: string; setAt: string };
export type BranchSetupAnswer = {
    branches: string[]; location: string; started: boolean; trackingSince: string;
    rules: Record<string, Weeks>; reminderDays: number[]; summaryDay: number | null;
    overrides: BranchOverride[];
};

export const useBranchSetup = (location: string, enabled = true) =>
    useGet<BranchSetupAnswer>(enabled ? `/api/visit-cadence/setup${location ? `?location=${encodeURIComponent(location)}` : ''}` : null, 'Could not load the visit schedule.');

export async function saveBranchSetup(location: string, body: { rules: Record<string, Weeks>; reminderDays: number[]; summaryDay: number | null }): Promise<{ ok: true } | { ok: false; message: string }> {
    const r = await send('PUT', `/api/visit-cadence/setup/${encodeURIComponent(location)}`, body);
    return r.ok ? { ok: true } : { ok: false, message: String(r.body.message || 'Could not save the visit schedule.') };
}
