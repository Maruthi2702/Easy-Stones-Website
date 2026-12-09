import { useEffect, useRef, useState } from 'react';
import { Download, FileArchive } from 'lucide-react';
import FormModal from '../../../components/shared/form/FormModal';
import { FormField, FormPicker, FormSection, SegmentedToggle } from '../../../components/shared/form/FormControls';
import { DatePicker } from '../../../components/shared/calendar/Calendar';
import { auditChoiceProblem, auditQuickPeriods, auditSummaryLines, AUDIT_KEEP_HOURS, sizeText } from '../../../utils/receiptAudit';
import {
  auditPartLink, getAudit, listAudits, previewAudit, startAuditDownload,
  type AuditChoiceBody, type AuditPreview, type AuditView
} from '../cardReceiptsApi';

type Preset = 'year' | 'quarter' | 'custom';
const going = (a: AuditView | null | undefined) => Boolean(a && (a.status === 'queued' || a.status === 'working'));
const shown = (a: AuditView) => going(a) || a.status === 'ready';

/**
 * Download receipts for audit (2026-12-09; design: claude.ai artifact "Card Receipts Export Pop-up", board Audit).
 * Pick a period, a card and whether voided receipts come too; the summary says what the ZIPs will hold; Prepare starts
 * them in the background (the pop-up may be closed) and the ZIPs wait here, each with its Download, for 24 hours.
 * Only Accounting and Admins with Export all see it (`mayDownloadAudit`); the server checks again.
 */
export default function AuditDialog({ today, startBank, onClose, say }: {
  /** Today on the page's clock (YYYY-MM-DD), for the quick periods. */
  today: string;
  startBank: string;
  onClose: () => void;
  say: (text: string) => void;
}) {
  const quick = auditQuickPeriods(today);
  const [preset, setPreset] = useState<Preset>('year');
  const [choice, setChoice] = useState<AuditChoiceBody>({
    from: quick.year.from, to: quick.year.to, bank: startBank === 'amex' || startBank === 'encore' ? startBank : '', includeVoided: false
  });
  const [preview, setPreview] = useState<AuditPreview | null>(null);
  const [previewError, setPreviewError] = useState('');
  const [audit, setAudit] = useState<AuditView | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [fetching, setFetching] = useState(0);
  const problem = auditChoiceProblem(choice);

  // A request still going, or ready to download, from the last two days opens straight away.
  useEffect(() => {
    let live = true;
    listAudits()
      .then((r) => { if (live) setAudit(r.audits.find(shown) ?? null); })
      .catch(() => {})
      .finally(() => { if (live) setLoaded(true); });
    return () => { live = false; };
  }, []);

  // What the choice holds, asked again a moment after it changes.
  const asked = useRef(0);
  useEffect(() => {
    if (audit || problem) { setPreview(null); return; }
    const n = ++asked.current;
    setPreviewError('');
    const t = window.setTimeout(() => {
      previewAudit(choice)
        .then((p) => { if (asked.current === n) setPreview(p); })
        .catch((err) => { if (asked.current === n) { setPreview(null); setPreviewError((err as Error).message); } });
    }, 300);
    return () => window.clearTimeout(t);
  }, [choice, audit, problem]);

  // While the ZIPs are being written, look every few seconds.
  useEffect(() => {
    if (!audit || !going(audit)) return;
    const t = window.setTimeout(() => {
      getAudit(audit.id).then((r) => setAudit(r.audit)).catch(() => {});
    }, 3000);
    return () => window.clearTimeout(t);
  }, [audit]);

  const pick = (p: Preset) => {
    setPreset(p);
    if (p === 'year') setChoice((c) => ({ ...c, from: quick.year.from, to: quick.year.to }));
    if (p === 'quarter') setChoice((c) => ({ ...c, from: quick.quarter.from, to: quick.quarter.to }));
  };

  const download = async (n: number) => {
    if (!audit) return;
    setFetching(n);
    setError('');
    try {
      const { url, name } = await auditPartLink(audit.id, n);
      window.location.assign(url);
      say(`Downloading ${name}`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setFetching(0);
    }
  };

  const lines = preview ? auditSummaryLines(preview) : null;
  const status = audit?.status;
  const pct = audit && audit.totalFiles ? Math.min(100, Math.round((audit.doneFiles / audit.totalFiles) * 100)) : 0;

  return (
    <FormModal
      title="Download receipts for audit"
      size="s"
      onClose={onClose}
      onSubmit={async (e) => {
        e.preventDefault();
        if (audit || problem || !preview) return;
        setSaving(true);
        setError('');
        try {
          const r = await startAuditDownload(choice);
          setAudit(r.audit);
        } catch (err) {
          setError((err as Error).message || 'Could not start it.');
        } finally {
          setSaving(false);
        }
      }}
      submitLabel="Prepare download"
      savingLabel="Starting…"
      saving={saving}
      submitDisabled={!loaded || Boolean(problem) || !preview || preview.receipts === 0}
      hideSubmit={Boolean(audit)}
    >
      {error ? <div className="ccr-form-error" role="alert">{error}</div> : null}
      <p className="ccr-aud-intro">Every receipt file in the period, named by day, card, merchant and amount, with an Excel list of every charge.</p>

      {!audit ? (
        <FormSection>
          <FormField name="period" id="ccr-aud-period" label="Period">
            <SegmentedToggle<Preset> label="Period" value={preset} onChange={pick} options={[
              { value: 'year', label: quick.year.label },
              { value: 'quarter', label: quick.quarter.label },
              { value: 'custom', label: 'Custom' }
            ]} />
          </FormField>
          {preset === 'custom' ? (
            <div className="ccr-aud-days">
              <FormField name="from" id="ccr-aud-from" label="From">
                <DatePicker id="ccr-aud-from" ariaLabel="From" placeholder="From" value={choice.from} max={choice.to || undefined} today={today}
                  onChange={(from) => setChoice((c) => ({ ...c, from }))} sheetTitle="From" />
              </FormField>
              <FormField name="to" id="ccr-aud-to" label="To">
                <DatePicker id="ccr-aud-to" ariaLabel="To" placeholder="To" value={choice.to} min={choice.from || undefined} today={today}
                  onChange={(to) => setChoice((c) => ({ ...c, to }))} sheetTitle="To" />
              </FormField>
            </div>
          ) : null}
          <FormField name="bank" id="ccr-aud-bank" label="Card">
            <FormPicker<'' | 'amex' | 'encore'> id="ccr-aud-bank" value={choice.bank} onChange={(bank) => setChoice((c) => ({ ...c, bank }))}
              options={[{ value: '', label: 'Amex and Encore' }, { value: 'amex', label: 'Amex' }, { value: 'encore', label: 'Encore' }]}
              sheetTitle="Card" keepInForm />
          </FormField>
          <label className="ccr-aud-check">
            <input type="checkbox" checked={choice.includeVoided} onChange={(e) => setChoice((c) => ({ ...c, includeVoided: e.target.checked }))} />
            Include voided receipts
          </label>
          <div className="ccr-aud-summary" aria-live="polite">
            {problem && preset === 'custom' ? <span className="ccr-aud-muted">{problem}</span>
              : previewError ? <span className="ccr-aud-warn">{previewError}</span>
                : !lines ? <span className="ccr-aud-muted">Counting…</span>
                  : (
                    <>
                      <strong>{lines.count}</strong>
                      <span className="ccr-aud-muted">{lines.size}</span>
                      {lines.noFile ? <span className="ccr-aud-warn">{lines.noFile}</span> : null}
                    </>
                  )}
          </div>
        </FormSection>
      ) : (
        <div className="ccr-aud-state">
          {going(audit) ? (
            <>
              <strong>Preparing · {audit.doneFiles.toLocaleString('en-US')} of {audit.totalFiles.toLocaleString('en-US')} files</strong>
              <div className="ccr-aud-bar" role="progressbar" aria-label="Preparing" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct}>
                <span style={{ width: `${pct}%` }} />
              </div>
              <p className="ccr-aud-muted">You can close this. It keeps going, and the ZIPs wait here, under ⋯ → Download receipts for audit. You’ll get an email and a push when they’re ready.</p>
            </>
          ) : status === 'ready' ? (
            <>
              <strong>Ready · {audit.parts.length === 1 ? 'one ZIP' : `${audit.parts.length} ZIPs`}</strong>
              <ul className="ccr-aud-parts">
                {audit.parts.map((p) => (
                  <li key={p.n}>
                    <FileArchive size={20} aria-hidden="true" />
                    <span className="ccr-aud-part">
                      <span className="ccr-aud-name">{p.name}</span>
                      <span className="ccr-aud-muted">{p.files.toLocaleString('en-US')} file{p.files === 1 ? '' : 's'} · about {sizeText(p.bytes)}</span>
                    </span>
                    <button type="button" className="ccr-aud-dl" onClick={() => void download(p.n)} disabled={fetching === p.n}>
                      <Download size={16} aria-hidden="true" />{fetching === p.n ? 'Opening…' : 'Download'}
                    </button>
                  </li>
                ))}
                {audit.parts.length === 0 ? <li className="ccr-aud-muted">There were no files in that period. Nothing to download.</li> : null}
              </ul>
              <p className="ccr-aud-muted">Each ZIP holds the Excel list. The downloads are kept for {AUDIT_KEEP_HOURS} hours and are in the export log.</p>
            </>
          ) : (
            <>
              <strong>{status === 'failed' ? 'It couldn’t be finished' : 'This download has expired'}</strong>
              {audit.error ? <p className="ccr-aud-warn">{audit.error}</p> : null}
            </>
          )}
          {!going(audit) ? (
            <button type="button" className="ccr-aud-again" onClick={() => { setAudit(null); setError(''); }}>Pick another period</button>
          ) : null}
        </div>
      )}
    </FormModal>
  );
}
