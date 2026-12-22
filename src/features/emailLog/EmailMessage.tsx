import { useEffect, useMemo, useState } from 'react';
import FormModal from '../../components/shared/form/FormModal';
import { SegmentedToggle } from '../../components/shared/form/FormControls';
import { emailFrameDoc, htmlToText, kindLabel, resultLabel, runtimeLabel } from '../../utils/emailLog';
import { loadEmail, type EmailDetail, type EmailRow } from './emailLogApi';
import { keptUntilLabel, timeLabel } from './emailLogView';
import './EmailMessage.css';

type View = 'email' | 'text';
const toLine = (recipients: EmailRow['recipients'], role: 'to' | 'cc') => recipients.filter((r) => r.role === role).map((r) => r.address).join(', ');

/**
 * One opened email of the Email log (2026-12-22): everyone it went to, when, from which feature and server, and the message the log
 * kept (30 days). Read-only, on the form template's shell with no footer. The message is asked for only now (GET
 * /api/email-log/:id) and drawn in a sandboxed frame: no script runs, nothing loads from the internet, a link does nothing.
 */
export default function EmailMessage({ row, onClose }: { row: EmailRow; onClose: () => void }) {
  const [detail, setDetail] = useState<EmailDetail | null>(null);
  const [error, setError] = useState('');
  const [view, setView] = useState<View>('email');

  useEffect(() => {
    const controller = new AbortController();
    loadEmail(row.id, controller.signal)
      .then(setDetail)
      .catch((e) => { if ((e as Error)?.name !== 'AbortError') setError((e as Error).message); });
    return () => controller.abort();
  }, [row.id]);

  const message = detail?.message;
  const email = detail?.email ?? row;
  const html = message?.html ?? '';
  const hasHtml = Boolean(html);
  const doc = useMemo(() => (html ? emailFrameDoc(html) : ''), [html]);
  const words = useMemo(() => (message ? message.text || htmlToText(message.html) : ''), [message]);

  return (
    <FormModal title={email.subject || '(no subject)'} size="l" onClose={onClose} hideSubmit hideFooter>
      <div className="elm">
        <dl className="elm-facts">
          <div><dt>To</dt><dd>{toLine(email.recipients, 'to')}</dd></div>
          {email.recipients.some((r) => r.role === 'cc') ? <div><dt>Cc</dt><dd>{toLine(email.recipients, 'cc')}</dd></div> : null}
          <div><dt>Sent</dt><dd>{timeLabel(email.sentAt, true)}</dd></div>
          <div><dt>Feature</dt><dd>{kindLabel(email.kind)}</dd></div>
          <div><dt>Result</dt><dd>{resultLabel(email.result)}{email.error ? ` · ${email.error}` : ''}</dd></div>
          <div><dt>Sent from</dt><dd>{runtimeLabel(email.runtime) || '—'}</dd></div>
        </dl>

        {error ? <div className="elm-note is-error" role="alert">{error}</div> : null}
        {!detail && !error ? <div className="elm-note">Loading the message…</div> : null}

        {message && message.state !== 'kept' ? <div className="elm-note">{message.note}</div> : null}

        {message?.state === 'kept' ? (
          <>
            {hasHtml ? (
              <SegmentedToggle<View> label="Show the message as" value={view} onChange={setView}
                options={[{ value: 'email', label: 'Email' }, { value: 'text', label: 'Plain text' }]} />
            ) : null}
            {message.truncated ? <div className="elm-note">This email was too big to keep whole, so only its words are kept.</div> : null}
            {hasHtml && view === 'email' ? (
              <iframe
                className="elm-frame" title="Email message" sandbox="" referrerPolicy="no-referrer" srcDoc={doc}
              />
            ) : (
              <pre className="elm-text">{words || '(no text)'}</pre>
            )}
            <p className="elm-foot">
              {keptUntilLabel(message.keptUntil)}
              {hasHtml && view === 'email' ? ' Pictures and links from the internet are switched off here.' : ''}
            </p>
          </>
        ) : null}
      </div>
    </FormModal>
  );
}
