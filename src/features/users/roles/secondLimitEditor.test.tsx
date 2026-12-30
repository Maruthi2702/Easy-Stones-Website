// @vitest-environment jsdom
// Roles & Permissions → Credit Card Receipts: the role's second-approval limit (src/utils/secondApprovalLimit.ts).
// The editor holds it as typed dollars until Save Permissions, refuses a bad one before anything is sent, sends it in
// cents with the switches, and Duplicate role copies it; the dialog shows the field only on a role whose cardholders
// need a second approval. The API is a fake.
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, render, screen, fireEvent, cleanup } from '@testing-library/react';
import { useState } from 'react';
import type { FormEvent } from 'react';
import type { PageDef, RoleRecord } from '../types';

const sent: { url: string; method?: string; body: Record<string, unknown> }[] = [];
let answer: (url: string, body: Record<string, unknown>) => Response = () => new Response('{}', { status: 200 });
vi.mock('../../../api/authFetch', () => ({
  authFetch: (url: string, init: RequestInit = {}) => {
    const body = init.body ? JSON.parse(String(init.body)) : {};
    sent.push({ url, method: init.method, body });
    return Promise.resolve(answer(url, body));
  }
}));
vi.mock('../../../api/deliverySchedule', () => ({ clearDriversCache: () => {} }));
// The receipts module's index pulls in the Excel export; the dialog only needs its Reminders switch.
vi.mock('../../cardReceipts', () => ({ AutoRemindersSwitch: () => <span>Reminders switch</span> }));

const { useRoleEditor } = await import('./useRoleEditor');
const { default: PagePermissionDialog } = await import('./PagePermissionDialog');
const { PAGE_PERMISSIONS } = await import('./pagePermissions');
const { CARD_RECEIPTS } = await import('../../../utils/cardReceipts');

const REP: RoleRecord = { _id: 'r1', name: 'sales_rep', displayName: 'Sales Rep', permissions: [CARD_RECEIPTS.USE] } as RoleRecord;
const TRAVEL: RoleRecord = { _id: 'r2', name: 'sales_rep_travel', displayName: 'Sales Rep (travel)', permissions: [CARD_RECEIPTS.USE], secondApprovalCents: 50_000 } as RoleRecord;

function useHarness() {
  const [roles, setRoles] = useState<RoleRecord[]>([REP, TRAVEL]);
  return { roles, editor: useRoleEditor(roles, setRoles) };
}
const submit = { preventDefault: () => {} } as unknown as FormEvent<HTMLFormElement>;

beforeEach(() => {
  sent.length = 0;
  answer = () => new Response('{}', { status: 200 });
  vi.spyOn(window, 'alert').mockImplementation(() => {});
});
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the Roles editor', () => {
  it('opens a role on its own limit, $150 when it has none', () => {
    const { result } = renderHook(useHarness);
    act(() => result.current.editor.selectRole(TRAVEL));
    expect(result.current.editor.editedLimit).toBe('500');
    expect(result.current.editor.dirty).toBe(false);
    act(() => result.current.editor.selectRole(REP));
    expect(result.current.editor.editedLimit).toBe('150');
    expect(result.current.editor.limitProblem).toBe('');
  });

  it('a changed limit is unsaved; Discard puts it back', () => {
    const { result } = renderHook(useHarness);
    act(() => result.current.editor.selectRole(TRAVEL));
    act(() => result.current.editor.changeLimit('750'));
    expect(result.current.editor.dirty).toBe(true);
    act(() => result.current.editor.discardChanges());
    expect(result.current.editor.editedLimit).toBe('500');
    expect(result.current.editor.dirty).toBe(false);
  });

  it('saves the limit in cents with the switches, and the role keeps it', async () => {
    const { result } = renderHook(useHarness);
    act(() => result.current.editor.selectRole(TRAVEL));
    act(() => result.current.editor.changeLimit('$1,000'));
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.editor.savePermissions(); });
    expect(ok).toBe(true);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ method: 'PUT', body: { permissions: [CARD_RECEIPTS.USE], secondApprovalCents: 100_000 } });
    expect(sent[0]!.url).toContain('/api/admin/roles/r2');
    expect(result.current.roles.find((r) => r._id === 'r2')!.secondApprovalCents).toBe(100_000);
    expect(result.current.editor.selectedRole!.secondApprovalCents).toBe(100_000);
    expect(result.current.editor.dirty).toBe(false);
    expect(result.current.editor.saveNote).toEqual({ kind: 'saved', text: 'Sales Rep (travel) saved' });
  });

  it('$0 is a limit: every receipt needs a second approval', async () => {
    const { result } = renderHook(useHarness);
    act(() => result.current.editor.selectRole(REP));
    act(() => result.current.editor.changeLimit('0'));
    await act(async () => { await result.current.editor.savePermissions(); });
    expect(sent[0]!.body.secondApprovalCents).toBe(0);
  });

  it.each([
    ['', 'Enter the limit in dollars.'],
    ['150.50', 'Use whole dollars, like 150.'],
    ['-5', 'The limit can’t be below $0.'],
    ['abc', 'Enter the limit in dollars, like 150.'],
    ['100001', 'Use $100,000 or less.']
  ])('refuses %j before sending anything: %s', async (typed, problem) => {
    const { result } = renderHook(useHarness);
    act(() => result.current.editor.selectRole(REP));
    act(() => result.current.editor.changeLimit(typed));
    expect(result.current.editor.limitProblem).toBe(problem);
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.editor.savePermissions(); });
    expect(ok).toBe(false);
    expect(sent).toHaveLength(0);
    expect(result.current.editor.saveNote).toEqual({ kind: 'error', text: `Second approval limit: ${problem}` });
    // Typing again clears the note.
    act(() => result.current.editor.changeLimit('200'));
    expect(result.current.editor.saveNote).toBeNull();
  });

  it('shows the server’s refusal and keeps what was typed', async () => {
    answer = () => new Response(JSON.stringify({ message: 'Use whole dollars, like 150.' }), { status: 400 });
    const { result } = renderHook(useHarness);
    act(() => result.current.editor.selectRole(TRAVEL));
    act(() => result.current.editor.changeLimit('600'));
    let ok: boolean | undefined;
    await act(async () => { ok = await result.current.editor.savePermissions(); });
    expect(ok).toBe(false);
    expect(result.current.editor.saveNote?.kind).toBe('error');
    expect(result.current.editor.editedLimit).toBe('600');
    expect(result.current.roles.find((r) => r._id === 'r2')!.secondApprovalCents).toBe(50_000);
  });

  it('Duplicate role copies the limit; a new role sends none and starts at $150', async () => {
    answer = (_url, body) => new Response(JSON.stringify({ role: { _id: 'r9', ...body, permissions: body.permissions ?? [] } }), { status: 201 });
    const { result } = renderHook(useHarness);
    act(() => result.current.editor.duplicateRole(TRAVEL));
    await act(async () => { await result.current.editor.createRole(submit); });
    expect(sent[0]).toMatchObject({ method: 'POST', body: { displayName: 'Sales Rep (travel) copy', secondApprovalCents: 50_000 } });
    expect(result.current.editor.editedLimit).toBe('500');

    sent.length = 0;
    act(() => result.current.editor.duplicateRole(REP));
    await act(async () => { await result.current.editor.createRole(submit); });
    expect(sent[0]!.body.secondApprovalCents).toBe(15_000);

    sent.length = 0;
    act(() => result.current.editor.openCreateRole());
    act(() => result.current.editor.setRoleForm({ name: '', displayName: 'Office', copyOf: null }));
    await act(async () => { await result.current.editor.createRole(submit); });
    expect(sent[0]!.body).not.toHaveProperty('secondApprovalCents');
    expect(result.current.editor.editedLimit).toBe('150');
  });
});

describe('the Credit Card Receipts dialog', () => {
  const page = PAGE_PERMISSIONS.find((p) => p.id === 'accounting_card_receipts') as PageDef;
  const show = (permissions: string[], over: Record<string, unknown> = {}) => {
    const onLimitChange = vi.fn();
    render(<PagePermissionDialog page={page} roleName="Sales Rep" editedPermissions={permissions} canEdit onToggle={() => {}}
      onChange={() => {}} onClose={() => {}} limitText="500" limitProblem="" onLimitChange={onLimitChange} {...over} />);
    return onLimitChange;
  };
  const field = () => screen.queryByLabelText('A receipt from this amount up needs a second approval') as HTMLInputElement | null;

  it('shows the limit on a role that holds My receipts, and passes on what is typed', () => {
    const onLimitChange = show([CARD_RECEIPTS.USE]);
    expect(screen.getByText('Second approval limit')).toBeTruthy();
    expect(field()!.value).toBe('500');
    expect(field()!.getAttribute('aria-invalid')).toBeNull();
    fireEvent.change(field()!, { target: { value: '750' } });
    expect(onLimitChange).toHaveBeenCalledWith('750');
  });

  it('marks a bad value and names the reason', () => {
    show([CARD_RECEIPTS.USE], { limitText: '150.50', limitProblem: 'Use whole dollars, like 150.' });
    expect(field()!.getAttribute('aria-invalid')).toBe('true');
    expect(screen.getByText('Use whole dollars, like 150.')).toBeTruthy();
  });

  it('is read-only for someone who can’t edit roles', () => {
    show([CARD_RECEIPTS.USE], { canEdit: false });
    expect(field()!.disabled).toBe(true);
  });

  it('isn’t shown without My receipts, on a role whose own receipts are private, or with no way to change it', () => {
    show([]);
    expect(field()).toBeNull();
    cleanup();
    show([CARD_RECEIPTS.USE, CARD_RECEIPTS.OWN_RECEIPTS_PRIVATE]);
    expect(field()).toBeNull();
    cleanup();
    show([CARD_RECEIPTS.USE], { onLimitChange: undefined });
    expect(field()).toBeNull();
  });
});
