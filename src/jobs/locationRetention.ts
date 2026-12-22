import { deleteOlderThan } from '../db/locationPoints/index.ts';
import { deleteRequestsOlderThan } from '../db/locationPoints/requests.ts';
import { deleteViewLogOlderThan } from '../db/locationPoints/live.ts';
import { clearBodiesOlderThan, deleteOlderThan as deleteEmailsOlderThan } from '../db/emailLog/index.ts';
import { bodyRetentionCutoff, retentionCutoff as emailRetentionCutoff } from '../utils/emailLog.ts';
import { VIEW_LOG_RETENTION_DAYS, retentionCutoff } from '../utils/locationTracking.ts';

/**
 * Location points are kept 90 days (src/utils/locationTracking.ts), then
 * deleted. Runs shortly after the server starts and then every 6 hours: cheap
 * (an indexed delete) and it means a restart never leaves old points around
 * for long. A failure is logged and tried again at the next run.
 */
export async function runLocationRetention(now: Date = new Date()): Promise<number> {
  try {
    const gone = await deleteOlderThan(retentionCutoff(now));
    await deleteRequestsOlderThan(retentionCutoff(now)); // "Locate now" asks and answers go on the same 90-day rule
    // The access log is the record of who looked, so it outlives the points: 1 year.
    await deleteViewLogOlderThan(new Date(now.getTime() - VIEW_LOG_RETENTION_DAYS * 24 * 60 * 60 * 1000));
    // The Email log (src/utils/emailLog.ts) rides on this job: one more indexed delete, a year back. Its own catch, so a failure
    // here never turns the location clean-up above into a failed run.
    await deleteEmailsOlderThan(emailRetentionCutoff(now)).catch((err) => console.error('Email log retention failed:', err));
    // Its messages are kept 30 days (2026-12-22); the rows and subjects stay the year. Own catch for the same reason.
    const cleared = await clearBodiesOlderThan(bodyRetentionCutoff(now)).catch((err) => { console.error('Email log message clean-up failed:', err); return 0; });
    if (cleared) console.log(`🧹 Email log: cleared ${cleared} message${cleared === 1 ? '' : 's'} older than 30 days`);
    if (gone) console.log(`🧹 Location tracking: deleted ${gone} point${gone === 1 ? '' : 's'} older than 90 days`);
    return gone;
  } catch (err) {
    console.error('Location retention failed:', err);
    return 0;
  }
}

export function startLocationRetention() {
  setTimeout(() => { void runLocationRetention(); }, 60 * 1000).unref();
  setInterval(() => { void runLocationRetention(); }, 6 * 60 * 60 * 1000).unref();
}
