// @vitest-environment jsdom
// Send reminder: who gets it (groups ticked by the receipts' status, one person taken out, someone added by hand), how, what the form
// says when the names can't be loaded, a refusal, and the answer; and the picker for "Add someone".
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ remindPreview: vi.fn(), remindPeople: vi.fn() }));
vi.mock('../cardReceiptsApi', () => api);
const phone = vi.hoisted(() => ({ is: false }));
vi.mock('../../../components/shared/form/useIsPhone', () => ({ default: () => phone.is }));
import RemindDialog from './RemindDialog';
import RemindPicker from './RemindPicker';

const exp = (over = {}) => ({ id: 'e1', holderName: 'Mia Ray', location: 'Seattle', date: '2026-11-03', merchant: 'Costco', cents: 12345, status: 'missing', ...over });
const group = (names: string[], extra = {}) => ({ names, ids: names.map((_, i) => `${names[0]}${i}`), self: false, ...extra });
const preview = (over = {}) => ({
  groups: { holder: group(['Mia']), managers: group(['Dana', 'Dev']), accounting: group(['Alex']), admins: group([], { ids: [] }), approvers: group(['Pat']) },
  contact: { Mia0: { email: true, phone: false }, Dana0: { email: false, phone: false }, Dana1: { email: true, phone: true }, Alex0: { email: true, phone: true }, Pat0: { email: true, phone: true } },
  meta: { branch: 'Seattle', adminHolder: false }, ...over
});
const result = (over = {}) => ({ sent: { people: 2, receipts: 1 }, skipped: [], noPhone: [], noEmail: [], ...over });

beforeEach(() => { phone.is = false; api.remindPreview.mockResolvedValue(preview()); api.remindPeople.mockResolvedValue({ people: [] }); });
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const show = (over: Record<string, unknown> = {}) => {
  const onSend = vi.fn(async () => result());
  const onClose = vi.fn();
  render(<RemindDialog expenses={[exp()] as never} onSend={onSend} onClose={onClose} {...over} />);
  return { onSend, onClose };
};
const send = () => fireEvent.click(screen.getByRole('button', { name: /^Send/ }));

const firstCall = (fn: { mock: { calls: unknown[][] } }) => fn.mock.calls[0]![0] as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
describe('RemindDialog', () => {
  it('starts with the cardholder for a missing receipt, names the branch’s managers, and counts who can be reached', async () => {
    const { onSend } = show();
    await screen.findByText('Seattle managers');
    expect((screen.getByLabelText('The cardholder') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('Accounting') as HTMLInputElement).checked).toBe(false);
    await waitFor(() => expect(screen.getByRole('button', { name: 'Send to 1 person' })).toBeTruthy());
    send();
    await waitFor(() => expect(onSend).toHaveBeenCalledWith(expect.objectContaining({ ids: ['e1'], email: true, push: true, exclude: [] })));
    expect(await screen.findByText('Reminder sent')).toBeTruthy();
    expect(screen.getByText(/2 people reminded about 1 receipt/)).toBeTruthy();
  });

  it('starts with the approvers for a waiting one, takes a person out, and sends a trimmed message', async () => {
    api.remindPreview.mockResolvedValue(preview({ meta: { branch: '', adminHolder: false } }));
    const { onSend } = show({ expenses: [exp({ status: 'waiting' })] });
    await screen.findByText('Branch managers');
    expect((screen.getByLabelText('Whoever still has to approve') as HTMLInputElement).checked).toBe(true);
    expect((screen.getByLabelText('The cardholder') as HTMLInputElement).checked).toBe(false);
    fireEvent.click(screen.getByLabelText('Accounting'));
    fireEvent.click(await screen.findByLabelText('Take Alex out'));
    fireEvent.change(screen.getByLabelText('Message'), { target: { value: '  Please upload  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send to 1 person' }));
    await waitFor(() => expect(onSend).toHaveBeenCalled());
    expect(firstCall(onSend)).toMatchObject({ message: 'Please upload', exclude: ['Alex0'], to: { accounting: true, approvers: true } });
  });

  it('has no managers row for an Admin’s own receipt, and never sends managers', async () => {
    api.remindPreview.mockResolvedValue(preview({ meta: { branch: 'Seattle', adminHolder: true } }));
    const { onSend } = show();
    await screen.findByLabelText('Admins');
    expect(screen.queryByText(/managers/)).toBeNull();
    await waitFor(() => expect(screen.getByRole('button', { name: /Send to/ })).toBeTruthy());
    send();
    await waitFor(() => expect(firstCall(onSend).to.managers).toBe(false));
  });

  it('says which receipts will be skipped, or that none can be reminded', async () => {
    api.remindPreview.mockResolvedValue(preview({ skipped: [{ id: 'e1', merchant: '', reason: 'Reminded today.' }] }));
    show();
    expect(await screen.findByText(/None of these can be reminded: A receipt \(reminded today\)/)).toBeTruthy();
    cleanup();
    api.remindPreview.mockResolvedValue(preview({ skipped: [{ id: 'e2', merchant: 'Shell', reason: 'Approved' }] }));
    show({ expenses: [exp(), exp({ id: 'e2' })] });
    expect(await screen.findByText(/1 of these will be skipped: Shell \(approved\)/)).toBeTruthy();
  });

  it('still works with no names, and stays locked until someone and a way are chosen', async () => {
    api.remindPreview.mockRejectedValue(new Error('x'));
    const { onSend } = show();
    const button = () => screen.getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(button().disabled).toBe(false);
    fireEvent.click(screen.getByLabelText('The cardholder'));
    expect(button().disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('The cardholder'));
    fireEvent.click(screen.getByLabelText('Email'));
    fireEvent.click(screen.getByLabelText('Phone notification'));
    expect(button().disabled).toBe(true);
    expect(screen.queryByText(/copy of the email/)).toBeNull();
    fireEvent.click(screen.getByLabelText('Email'));
    expect(screen.getByText(/copy of the email/)).toBeTruthy();
    expect(onSend).not.toHaveBeenCalled();
  });

  it('shows a refusal and keeps the form, and “Choose who again” after nothing was sent', async () => {
    const onSend = vi.fn().mockRejectedValueOnce(new Error('Not allowed')).mockResolvedValueOnce(result({ sent: { people: 0, receipts: 0 } }));
    show({ onSend });
    await waitFor(() => expect(screen.getByRole('button', { name: /^Send to/ })).toBeTruthy());
    send();
    expect(await screen.findByText('Not allowed')).toBeTruthy();
    send();
    expect(await screen.findByText('Nobody was reminded')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Choose who again' }));
    expect(await screen.findByText('Send reminder')).toBeTruthy();
  });

  it('Close after the answer closes the form', async () => {
    const { onSend, onClose } = show();
    await waitFor(() => expect(screen.getByRole('button', { name: /^Send to/ })).toBeTruthy());
    send();
    await screen.findByText('Reminder sent');
    fireEvent.click(screen.getAllByRole('button', { name: 'Close' }).find((b) => b.textContent === 'Close')!);
    expect(onClose).toHaveBeenCalled();
    expect(onSend).toHaveBeenCalledTimes(1);
  });

  it('adds someone by hand through the picker and sends them as extra', async () => {
    api.remindPeople.mockResolvedValue({ people: [
      { id: 'x1', name: 'Zed Extra', role: 'sales_rep', branch: 'Seattle', email: true, phone: false },
      { id: 'x2', name: 'No Contact', role: '', branch: '', email: false, phone: false }
    ] });
    const { onSend } = show();
    fireEvent.click(await screen.findByRole('button', { name: /Add someone/ }));
    fireEvent.click(await screen.findByLabelText('Zed Extra'));
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 person' }));
    await waitFor(() => expect(screen.queryByLabelText('Search people')).toBeNull());
    fireEvent.click(screen.getByRole('button', { name: /^Send/ }));
    await waitFor(() => expect(onSend).toHaveBeenCalled());
    expect(firstCall(onSend).extra).toEqual(['x1']);
  });

  it('opens the picker as a sheet on a phone', async () => {
    phone.is = true;
    api.remindPeople.mockResolvedValue({ people: [{ id: 'x1', name: 'Zed Extra', role: 'sales_rep', branch: 'Seattle', email: true, phone: true }] });
    show();
    fireEvent.click(await screen.findByRole('button', { name: /Add someone/ }));
    expect((await screen.findAllByText('Add people')).length).toBeGreaterThan(0);
    expect(await screen.findByLabelText('Zed Extra')).toBeTruthy();
  });
});

describe('RemindPicker', () => {
  const people = [
    { id: 'a', name: 'Ann Lee', role: 'branch_manager', branch: 'Seattle', email: true, phone: true },
    { id: 'b', name: 'Bob Roe', role: '', branch: 'Kent', email: false, phone: false },
    { id: 'c', name: 'Cy Fox', role: 'admin', branch: '', email: false, phone: true }
  ];
  const mount = (over: Record<string, unknown> = {}) => {
    const onAdd = vi.fn(); const onClose = vi.fn();
    render(<RemindPicker taken={new Set(['c'])} phone={false} onAdd={onAdd} onClose={onClose} {...over} />);
    return { onAdd, onClose };
  };

  it('loads, greys out the unreachable and the already getting it, searches, ticks and unticks, and adds', async () => {
    api.remindPeople.mockResolvedValue({ people });
    const { onAdd, onClose } = mount();
    expect(screen.getByText('Loading…')).toBeTruthy();
    await screen.findByLabelText('Ann Lee');
    expect(screen.getByText('No email and no phone with the app')).toBeTruthy();
    expect(screen.getByText('Already getting it')).toBeTruthy();
    expect(screen.getByText('Seattle · Branch manager')).toBeTruthy();
    expect((screen.getByLabelText('Bob Roe') as HTMLInputElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /^Add/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByLabelText('Ann Lee'));
    expect(screen.getByText('1 picked')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Ann Lee'));
    expect(screen.queryByText('1 picked')).toBeNull();
    fireEvent.click(screen.getByLabelText('Ann Lee'));
    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: 'zzz' } });
    expect(screen.getByText('Nobody matches.')).toBeTruthy();
    fireEvent.change(screen.getByLabelText('Search people'), { target: { value: 'seattle' } });
    expect(screen.getByLabelText('Ann Lee')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add 1 person' }));
    expect(onAdd).toHaveBeenCalledWith([people[0]]);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('says so when nobody can be added, or the people cannot be loaded', async () => {
    api.remindPeople.mockResolvedValue({ people: [] });
    mount();
    expect(await screen.findByText('There is nobody else you can add.')).toBeTruthy();
    cleanup();
    api.remindPeople.mockRejectedValueOnce(new Error('No access'));
    mount();
    expect(await screen.findByText('No access')).toBeTruthy();
    cleanup();
    api.remindPeople.mockRejectedValueOnce(Object.assign(new Error(''), {}));
    mount();
    expect(await screen.findByText('Could not load the people.')).toBeTruthy();
  });

  it('adds several people with the plural label', async () => {
    api.remindPeople.mockResolvedValue({ people: [people[0], { ...people[2], id: 'd', name: 'Di Fox' }] });
    const { onAdd } = mount({ taken: new Set() });
    fireEvent.click(await screen.findByLabelText('Ann Lee'));
    fireEvent.click(screen.getByLabelText('Di Fox'));
    fireEvent.click(screen.getByRole('button', { name: 'Add 2 people' }));
    expect(onAdd.mock.calls[0][0]).toHaveLength(2);
  });
});
