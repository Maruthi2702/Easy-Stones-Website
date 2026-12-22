// @vitest-environment jsdom
// The delete check's writes (useActivityEditor): a delete that lands closes the
// check and refreshes; a refused one keeps it open and says why — the server's
// words, "no longer on your calendar" for a 404 (with a refresh), a plain line
// when it gave none, a connection line when nothing came back — and Delete can't
// be sent twice while one is on its way.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, cleanup } from '@testing-library/react';

const deleteActivity = vi.fn();
const refreshPlannerSchedule = vi.fn();
const saveActivity = vi.fn();
vi.mock('./salesPlannerApi', () => ({ deleteActivity: (id: string) => deleteActivity(id), saveActivity: (id: string | null, body: unknown) => saveActivity(id, body) }));
vi.mock('./plannerSchedule', () => ({ refreshPlannerSchedule: () => refreshPlannerSchedule() }));

const { default: useActivityEditor, deleteRefusal, DELETE_GONE, DELETE_OFFLINE, DELETE_FAILED } = await import('./useActivityEditor');

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

function openCheck(onChange = vi.fn()) {
    const hook = renderHook(() => useActivityEditor(onChange));
    act(() => hook.result.current.handleDelete('s1'));
    return { ...hook, onChange };
}

beforeEach(() => { saveActivity.mockReset(); deleteActivity.mockReset(); refreshPlannerSchedule.mockReset(); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('deleteRefusal', () => {
    it("a 404 means the stop isn't there any more", () => {
        expect(deleteRefusal(404, { message: 'Schedule item not found' })).toBe(DELETE_GONE);
    });
    it("uses the server's own message, then its error, trimmed", () => {
        expect(deleteRefusal(403, { message: 'Only your own stops can be deleted.' })).toBe('Only your own stops can be deleted.');
        expect(deleteRefusal(500, { error: '  Database busy  ' })).toBe('Database busy');
    });
    it('falls back to a plain line for an empty, odd or missing body', () => {
        expect(deleteRefusal(500, {})).toBe(DELETE_FAILED);
        expect(deleteRefusal(500, null)).toBe(DELETE_FAILED);
        expect(deleteRefusal(500, 'oops')).toBe(DELETE_FAILED);
        expect(deleteRefusal(500, { message: '   ' })).toBe(DELETE_FAILED);
        expect(deleteRefusal(500, { message: 42 })).toBe(DELETE_FAILED);
    });
});

describe('the delete check', () => {
    it('a delete that lands closes the check, refreshes and tells the dashboard', async () => {
        deleteActivity.mockResolvedValue(json(200, { success: true }));
        const { result, onChange } = openCheck();
        expect(result.current.showDeleteModal).toBe(true);
        await act(() => result.current.confirmDelete());
        expect(deleteActivity).toHaveBeenCalledWith('s1');
        expect(result.current.showDeleteModal).toBe(false);
        expect(result.current.deleteError).toBeNull();
        expect(result.current.deleting).toBe(false);
        expect(refreshPlannerSchedule).toHaveBeenCalledTimes(1);
        expect(onChange).toHaveBeenCalledTimes(1);
    });

    it("a refusal keeps the check open with the server's reason and changes nothing", async () => {
        deleteActivity.mockResolvedValue(json(403, { message: 'Only your own stops can be deleted.' }));
        const { result, onChange } = openCheck();
        await act(() => result.current.confirmDelete());
        expect(result.current.showDeleteModal).toBe(true);
        expect(result.current.deleteError).toBe('Only your own stops can be deleted.');
        expect(result.current.deleting).toBe(false);
        expect(refreshPlannerSchedule).not.toHaveBeenCalled();
        expect(onChange).not.toHaveBeenCalled();
    });

    it('a refusal with no readable body still says something', async () => {
        deleteActivity.mockResolvedValue(new Response('<html>Bad gateway</html>', { status: 502 }));
        const { result } = openCheck();
        await act(() => result.current.confirmDelete());
        expect(result.current.deleteError).toBe(DELETE_FAILED);
    });

    it('a 404 says the stop is gone and refreshes the calendar, without telling the dashboard it was deleted', async () => {
        deleteActivity.mockResolvedValue(json(404, { message: 'Schedule item not found' }));
        const { result, onChange } = openCheck();
        await act(() => result.current.confirmDelete());
        expect(result.current.deleteError).toBe(DELETE_GONE);
        expect(result.current.showDeleteModal).toBe(true);
        expect(refreshPlannerSchedule).toHaveBeenCalledTimes(1);
        expect(onChange).not.toHaveBeenCalled();
    });

    it('no answer at all says to check the connection', async () => {
        deleteActivity.mockRejectedValue(new TypeError('Failed to fetch'));
        const { result } = openCheck();
        await act(() => result.current.confirmDelete());
        expect(result.current.deleteError).toBe(DELETE_OFFLINE);
        expect(result.current.showDeleteModal).toBe(true);
        expect(result.current.deleting).toBe(false);
    });

    it('a second press while the first is on its way sends nothing more', async () => {
        let land: (r: Response) => void = () => {};
        deleteActivity.mockReturnValue(new Promise<Response>((r) => { land = r; }));
        const { result } = openCheck();
        // Two presses in one frame share one render's handler; a third comes after the re-render.
        const press = result.current.confirmDelete;
        let first: Promise<void> = Promise.resolve();
        act(() => { first = press(); void press(); });
        expect(result.current.deleting).toBe(true);
        await act(() => result.current.confirmDelete());
        expect(deleteActivity).toHaveBeenCalledTimes(1);
        await act(async () => { land(json(200, {})); await first; });
        expect(result.current.deleting).toBe(false);
        expect(result.current.showDeleteModal).toBe(false);
    });

    it('trying again after a refusal clears the old reason first, and can succeed', async () => {
        deleteActivity.mockResolvedValueOnce(json(500, { message: 'Database busy' })).mockResolvedValueOnce(json(200, {}));
        const { result } = openCheck();
        await act(() => result.current.confirmDelete());
        expect(result.current.deleteError).toBe('Database busy');
        await act(() => result.current.confirmDelete());
        expect(result.current.deleteError).toBeNull();
        expect(result.current.showDeleteModal).toBe(false);
    });

    it('closing the check, or opening it for another stop, forgets the last reason', async () => {
        deleteActivity.mockImplementation(() => Promise.resolve(json(500, { message: 'Database busy' })));
        const { result } = openCheck();
        await act(() => result.current.confirmDelete());
        act(() => result.current.closeDelete());
        expect(result.current.showDeleteModal).toBe(false);
        expect(result.current.deleteError).toBeNull();

        act(() => result.current.handleDelete('s1'));
        await act(() => result.current.confirmDelete());
        expect(result.current.deleteError).toBe('Database busy');
        act(() => result.current.handleDelete('s2'));
        expect(result.current.deleteError).toBeNull();
    });

    it('does nothing with no stop picked', async () => {
        const { result } = renderHook(() => useActivityEditor());
        await act(() => result.current.confirmDelete());
        expect(deleteActivity).not.toHaveBeenCalled();
        expect(result.current.deleteError).toBeNull();
    });
});

describe('the add / edit form (unchanged, kept honest)', () => {
    const value = { customerId: 'c1', date: '2026-12-22', startTime: '2026-12-22T09:00:00.000', endTime: '2026-12-22T09:30:00.000', activityType: 'Visit', notes: '' };

    it('a refused save keeps the form open with the reason', async () => {
        saveActivity.mockResolvedValue(json(400, { message: 'End must be after start' }));
        const { result } = renderHook(() => useActivityEditor());
        act(() => result.current.openAdd(null));
        let ok = true;
        await act(async () => { ok = await result.current.handleSave(value); });
        expect(ok).toBe(false);
        expect(result.current.saveError).toBe('End must be after start');
        expect(result.current.showAddModal).toBe(true);
    });

    it('no answer says so, and a landed save closes the form', async () => {
        saveActivity.mockRejectedValueOnce(new Error('Failed to fetch')).mockResolvedValueOnce(json(200, {}));
        const { result } = renderHook(() => useActivityEditor());
        act(() => result.current.openAdd(null));
        await act(async () => { await result.current.handleSave(value); });
        expect(result.current.saveError).toBe('Network error: Failed to fetch');
        let ok = false;
        await act(async () => { ok = await result.current.handleSave(value); });
        expect(ok).toBe(true);
        expect(result.current.showAddModal).toBe(false);
        expect(saveActivity.mock.calls[1][1]).toHaveProperty('_id');
    });
});
