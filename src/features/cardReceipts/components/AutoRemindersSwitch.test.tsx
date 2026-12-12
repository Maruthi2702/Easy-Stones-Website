// @vitest-environment jsdom
// The automatic missing-receipt reminders switch: off until someone turns it on, turning ON asks first (it emails and pushes
// every cardholder), turning off doesn't, a refused change shows the server's words and leaves the switch where it was.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';

const api = vi.hoisted(() => ({ getAutoReminders: vi.fn(), setAutoReminders: vi.fn() }));
vi.mock('../cardReceiptsApi', () => api);
const { default: AutoRemindersSwitch } = await import('./AutoRemindersSwitch');

beforeEach(() => { api.getAutoReminders.mockReset(); api.setAutoReminders.mockReset(); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('AutoRemindersSwitch', () => {
  it('shows Off, and is disabled while the setting loads', async () => {
    let done!: (v: { on: boolean }) => void;
    api.getAutoReminders.mockReturnValue(new Promise((r) => { done = r; }));
    render(<AutoRemindersSwitch />);
    expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true);
    expect(screen.getByText(/reminders: …/)).toBeTruthy();
    done({ on: false });
    expect(await screen.findByText(/reminders: Off/)).toBeTruthy();
  });

  it('turning on asks first; Cancel changes nothing', async () => {
    api.getAutoReminders.mockResolvedValue({ on: false });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<AutoRemindersSwitch />);
    await screen.findByText(/Off/);
    fireEvent.click(screen.getByRole('switch'));
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(api.setAutoReminders).not.toHaveBeenCalled();
    expect(screen.getByText(/reminders: Off/)).toBeTruthy();
  });

  it('confirming turns it on and shows the saved answer', async () => {
    api.getAutoReminders.mockResolvedValue({ on: false });
    api.setAutoReminders.mockResolvedValue({ on: true });
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    render(<AutoRemindersSwitch />);
    await screen.findByText(/Off/);
    fireEvent.click(screen.getByRole('switch'));
    expect(await screen.findByText(/reminders: On/)).toBeTruthy();
    expect(api.setAutoReminders).toHaveBeenCalledWith(true);
  });

  it('turning off does not ask', async () => {
    api.getAutoReminders.mockResolvedValue({ on: true });
    api.setAutoReminders.mockResolvedValue({ on: false });
    const confirm = vi.spyOn(window, 'confirm');
    render(<AutoRemindersSwitch />);
    await screen.findByText(/On/);
    fireEvent.click(screen.getByRole('switch'));
    await waitFor(() => expect(screen.getByText(/reminders: Off/)).toBeTruthy());
    expect(confirm).not.toHaveBeenCalled();
    expect(api.setAutoReminders).toHaveBeenCalledWith(false);
  });

  it('a refusal shows the server\'s words and keeps the old state', async () => {
    api.getAutoReminders.mockResolvedValue({ on: true });
    api.setAutoReminders.mockRejectedValue(new Error('Only Accounting or an Admin can change this'));
    render(<AutoRemindersSwitch />);
    await screen.findByText(/On/);
    fireEvent.click(screen.getByRole('switch'));
    expect((await screen.findByRole('alert')).textContent).toMatch(/Only Accounting or an Admin/);
    expect(screen.getByText(/reminders: On/)).toBeTruthy();
  });

  it('a failed first load shows the error and leaves the switch disabled', async () => {
    api.getAutoReminders.mockRejectedValue(new Error('Not allowed'));
    render(<AutoRemindersSwitch />);
    expect((await screen.findByRole('alert')).textContent).toBe('Not allowed');
    expect(screen.getByRole('switch').hasAttribute('disabled')).toBe(true);
  });
});
