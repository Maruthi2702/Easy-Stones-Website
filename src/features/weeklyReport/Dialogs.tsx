import { useState } from 'react';
import FormModal from '../../components/shared/form/FormModal';
import { REOPEN_REASON_MIN, cleanReason, reasonProblem } from '../../utils/weeklyReport';
import type { OpenAnswer } from './weeklyReportApi';
import { reportSubject } from '../../utils/weeklyReportEmail';
import { emptySectionTitles, keptIdeas, weekHeading } from './weeklyReportView';
import type { Sections } from '../../utils/weeklyReport';

/** Send: who it goes to, what it will say, what is empty, and a late note — one clear tap, then it is frozen. */
export function SendDialog({ answer, sections, late, saving, error, onSend, onClose }: {
  answer: OpenAnswer; sections: Sections; late: boolean; saving: boolean; error: string; onSend: () => void; onClose: () => void;
}) {
  const to = answer.report.recipients.to ?? (answer.reportsTo ? { name: answer.reportsTo.name, email: answer.reportsTo.email } : null);
  const empty = emptySectionTitles(sections);
  const ideas = keptIdeas(sections);
  return (
    <FormModal title="Send your weekly report" size="s" onClose={onClose} onSubmit={(e) => { e.preventDefault(); onSend(); }} submitLabel="Send report" savingLabel="Sending…" saving={saving} errors={error ? { send: error } : {}} showErrors={Boolean(error)}>
      <div className="wr-pop">
      <dl className="wr-send">
        <dt>Week</dt><dd>{weekHeading(answer.week)}</dd>
        <dt>To</dt><dd>{to ? `${to.name} <${to.email}>` : '—'}</dd>
        <dt>Copy to</dt><dd>You</dd>
        <dt>Subject</dt><dd>{reportSubject({ person: answer.report.userName, week: answer.week, updated: answer.report.reopenedCount > 0 })}</dd>
        <dt>Includes</dt><dd>The five sections in the email, and a PDF{ideas ? `, with ${ideas} idea${ideas === 1 ? '' : 's'} you kept` : ''}.</dd>
      </dl>
      {late && <p className="wr-warn">This is past the Saturday 11:59 PM deadline, so it will be marked <b>Sent late</b>.</p>}
      {empty.length > 0 && <p className="wr-warn">Nothing yet in: {empty.join('; ')}. You can still send it.</p>}
      <p className="wr-muted">Once sent it is locked. You can reopen it later with a reason, and your manager is sent the updated copy.</p>
      </div>
    </FormModal>
  );
}

/** Reopen needs a reason (kept in the report's log and shown to the manager). */
export function ReopenDialog({ saving, error, onReopen, onClose }: { saving: boolean; error: string; onReopen: (reason: string) => void; onClose: () => void }) {
  const [text, setText] = useState('');
  const [shown, setShown] = useState(false);
  const reason = cleanReason(text);
  const problem = reasonProblem(reason);
  return (
    <FormModal title="Reopen this report" size="s" onClose={onClose} onSubmit={(e) => { e.preventDefault(); setShown(true); if (!problem) onReopen(reason); }}
      submitLabel="Reopen" savingLabel="Reopening…" saving={saving} dirtyCount={text ? 1 : 0}
      errors={{ reason: shown && problem, ...(error ? { server: error } : {}) }} showErrors={shown || Boolean(error)} fieldLabels={{ reason: 'Reason', server: 'Reopen' }}>
      <div className="wr-pop"><div className="fm-field">
        <label className="fm-label" htmlFor="wr-reason">Why are you reopening it? *</label>
        <textarea id="wr-reason" className="fm-input" rows={3} maxLength={200} value={text} onChange={(e) => setText(e.target.value)} aria-invalid={shown && Boolean(problem)} placeholder={`At least ${REOPEN_REASON_MIN} characters`} />
      </div>
      <p className="wr-muted">When you send it again, your manager gets an “Updated” copy with this reason.</p></div>
    </FormModal>
  );
}

/** Two copies of the same report: this device's unsent edits and what the server has now. */
export function ConflictDialog({ onChoose }: { onChoose: (keep: 'mine' | 'theirs') => void }) {
  return (
    <FormModal title="This report changed" size="s" hideFooter>
      <div className="wr-pop"><p>Your edits and the saved copy don’t match — it was changed on another screen or device.</p>
      <div className="wr-choose">
        <button type="button" className="wr-btn is-primary" onClick={() => onChoose('mine')}>Keep what’s on this screen</button>
        <button type="button" className="wr-btn" onClick={() => onChoose('theirs')}>Use the latest saved copy</button>
      </div></div>
    </FormModal>
  );
}
