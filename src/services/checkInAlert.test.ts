import { describe, expect, it, vi } from 'vitest';

const sendCheckInAlertEmail = vi.hoisted(() => vi.fn(async (..._args: unknown[]) => {}));
vi.mock('./emailService.ts', async (orig) => ({ ...(await orig<typeof import('./emailService.ts')>()), sendCheckInAlertEmail }));

import { alertAboutCheckIn, alertFields, CHECKIN_ALERT_JOB } from './checkInAlert.ts';
import { JOB_SPECS } from '../jobs/registry.ts';

const checkIn = { _id: 'ci_1', name: 'Dana Ortiz', phone: '(206) 555-0100', email: 'dana@example.com', fabricatorCompany: 'Ortiz Stone', fabricatorPhone: '', location: 'Seattle', loggedBy: { userId: 'u1' }, selections: [{ lot: 'A1' }] };

describe('the check-in alert email', () => {
  it('goes to the jobs function with only what the email reads, one lease per check-in, and does not send here', async () => {
    sendCheckInAlertEmail.mockClear();
    const send = vi.fn(async (..._args: unknown[]) => {});
    const log = { error: vi.fn() };
    await alertAboutCheckIn(checkIn, { functionName: 'easy-surfaces-prod-jobs', send: send as never, log });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]).toEqual(['easy-surfaces-prod-jobs', CHECKIN_ALERT_JOB, { runId: 'ci_1', checkIn: alertFields(checkIn) }]);
    expect(alertFields(checkIn)).not.toHaveProperty('loggedBy');
    expect(alertFields(checkIn)).not.toHaveProperty('selections');
    expect(sendCheckInAlertEmail).not.toHaveBeenCalled();
  });

  it('is sent by the server itself where there is no jobs function (Render), and a failure is only logged', async () => {
    sendCheckInAlertEmail.mockReset();
    sendCheckInAlertEmail.mockRejectedValueOnce(new Error('smtp down'));
    const log = { error: vi.fn() };
    await alertAboutCheckIn(checkIn, { functionName: '', log });
    await new Promise((r) => setTimeout(r, 5));
    expect(sendCheckInAlertEmail).toHaveBeenCalledWith(checkIn);
    expect(log.error).toHaveBeenCalledWith(expect.stringContaining('checkin-alert failed'), 'smtp down');
  });

  it('is a job nobody schedules, that sends the email from its payload and refuses an empty one', async () => {
    sendCheckInAlertEmail.mockReset();
    const spec = JOB_SPECS[CHECKIN_ALERT_JOB];
    expect(spec.schedule).toBeNull();
    const ctx = (payload: Record<string, unknown>) => ({ now: new Date(), server: {} as never, payload, invoke: async () => {} });
    expect(await spec.run(ctx({ runId: 'ci_1', checkIn: alertFields(checkIn) }))).toMatch(/Dana Ortiz/);
    expect(sendCheckInAlertEmail).toHaveBeenCalledWith(alertFields(checkIn));
    await expect(spec.run(ctx({ runId: 'ci_2' }))).rejects.toThrow(/needs the check-in/);
  });
});
