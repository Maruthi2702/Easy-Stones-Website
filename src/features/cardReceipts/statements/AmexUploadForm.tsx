import { useEffect, useMemo, useRef, useState } from 'react';
import { FileSpreadsheet } from 'lucide-react';
import FormModal from '../../../components/shared/form/FormModal';
import { FormSection, FormField, FormSearchPicker } from '../../../components/shared/form/FormControls';
import { MonthPicker } from '../../../components/shared/calendar/Calendar';
import { formatMoney, usDate } from '../../../utils/cardReceipts';
import { statementMonthLabel, elsewhereWords, cycleNotice, type ElsewhereChoice } from '../../../utils/statementMonth';
import * as api from './statementsApi';
import { periodLabel, personOptions, shortDayRange } from './statementsView';
import type { UploadResult } from './statementsApi';
import type { Issuer } from '../../../utils/amexStatement';

type Problem = Error & { problems?: string[]; more?: number; digits?: string; code?: string };
/** "November" from '2026-11' (the button: "Upload to November"). */
const monthWord = (m: string) => statementMonthLabel(m).split(' ')[0] || m;
/** "October and November", "A, B and C". */
const listWords = (xs: string[]) => (xs.length < 2 ? xs[0] ?? '' : `${xs.slice(0, -1).join(', ')} and ${xs.at(-1)}`);

const BANKS: { key: Issuer; label: string; file: string; hint: string }[] = [
  { key: 'amex', label: 'Amex', file: 'Amex activity export', hint: 'Amex → Statements & Activity → Download → Excel, with “Include all additional transaction details”' },
  { key: 'encore', label: 'Encore', file: 'Encore transactions export', hint: 'Encore → Transactions → Export → Excel (.xlsx), one row per transaction' }
];

/**
 * Upload a bank's export (Amex's activity or Encore's transactions): pick the file and it's checked at once (nothing kept) — what it
 * would match, the Missing receipt rows it would make, the cards it can't place. A card can be
 * set up right here by picking its holder (the preview runs again with the pick). Upload and
 * check keeps it.
 *
 * Since 2026-12-11 it also names the **statement month** every line of the file goes on (claude.ai artifact "Statements by statement
 * month", https://claude.ai/artifact/M7JCgdnwUYq5UoS6bC9jvy; src/utils/statementMonth.ts): it starts on the month of the file's last
 * day, shows what the file adds up to against the bank's own summary, and — when some lines are already on another month — asks
 * whether to use that month, move them, or leave them there before it will upload.
 */
export default function AmexUploadForm({ onDone, onClose, initialIssuer = 'amex', onAssignCard }: { onDone: (r: UploadResult) => void; onClose: () => void; initialIssuer?: Issuer;
  /** Opens Cards on a card nobody holds (only given to someone with Manage cards): this window closes first. */ onAssignCard?: (card: { id: string; label: string }) => void }) {
  const fileInput = useRef<HTMLInputElement>(null);
  const [issuer, setIssuer] = useState<Issuer>(initialIssuer);
  const [file, setFile] = useState<File | null>(null);
  const [picks, setPicks] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<UploadResult | null>(null);
  const [reading, setReading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<Problem | null>(null);
  /** A card pick the server refused (its holder already has a card…): the pick is dropped, the reason stays. */
  const [cardNotes, setCardNotes] = useState<Record<string, string>>({});
  /** The statement month the person picked ('' = the one the file starts on). */
  const [monthPick, setMonthPick] = useState('');
  /** What to do with lines already on another statement month ('' = not said yet). */
  const [elsewhere, setElsewhere] = useState<ElsewhereChoice | ''>('');
  /** Encore files that span several statements: each line on its own (true), all on the month picked (false), or the server's default (null). */
  const [byCyclePick, setByCyclePick] = useState<boolean | null>(null);
  const asked = useRef(0);

  // Every change of file or pick checks again; only the newest answer counts.
  useEffect(() => {
    if (!file) return;
    const n = ++asked.current;
    setReading(true);
    setProblem(null);
    api.previewUpload(file, picks, Object.keys(picks), issuer, { statementMonth: monthPick, byCycle: byCyclePick })
      .then((r) => {
        if (n !== asked.current) return;
        setPreview(r);
        // A suggested holder (the one staff name with the bank's first and last name) starts picked.
        setPicks((cur) => {
          const next = { ...cur };
          for (const c of r.unknownCards) if (!(c.digits in next) && c.suggestedUserId) next[c.digits] = c.suggestedUserId;
          return Object.keys(next).length === Object.keys(cur).length ? cur : next;
        });
      })
      .catch((e: Problem) => {
        if (n !== asked.current) return;
        if (e.digits) {
          setCardNotes((cur) => ({ ...cur, [e.digits!]: e.message }));
          setPicks((p) => ({ ...p, [e.digits!]: '' }));
          return;
        }
        setPreview(null);
        setProblem(e);
      })
      .finally(() => { if (n === asked.current) setReading(false); });
  }, [file, picks, issuer, monthPick, byCyclePick]);

  const bank = BANKS.find((b) => b.key === issuer)!;
  const people = useMemo(() => personOptions(preview?.people || [], issuer), [preview?.people, issuer]);
  const cardOf = (id: string) => { const p = preview?.people.find((x) => x.id === id); return (issuer === 'encore' ? p?.encoreCard : p?.card) || ''; };
  const nameOf = (id: string) => preview?.people.find((p) => p.id === id)?.name || '';
  const c = preview?.counts;
  const picked = Object.values(picks).filter(Boolean).length;
  const month = monthPick || preview?.statementMonth || '';
  const away = preview?.elsewhere || [];
  const awayCount = away.reduce((n, x) => n + x.count, 0);
  const pickMonth = (m: string) => { setMonthPick(m); setElsewhere(''); };
  const pickByCycle = (v: boolean) => { setByCyclePick(v); setElsewhere(''); };
  const newFile = (f: File | null) => { setFile(f); setPicks({}); setCardNotes({}); setPreview(null); setMonthPick(''); setElsewhere(''); setByCyclePick(null); };
  // Encore says which statement each line is on (src/utils/statementMonth.ts `cycleNotice`).
  const notice = preview ? cycleNotice(preview.cycle, month, bank.label) : null;
  const byCycle = notice?.tone === 'several' && (byCyclePick ?? !!preview?.byCycle);
  const targetMonths = byCycle && notice?.tone === 'several' ? notice.months : month ? [month] : [];
  const targetWords = listWords(targetMonths.map(monthWord));

  return (
    <FormModal
      title="Upload statement"
      size="m"
      onClose={onClose}
      onSubmit={async () => {
        if (!file || !preview) return;
        // A pick whose person already has a card replaces it: the old card is deactivated, so ask first.
        const replacing = Object.entries(picks).filter(([, id]) => id && cardOf(id))
          .map(([digits, id]) => ({ digits, name: nameOf(id), card: cardOf(id) }));
        if (replacing.length && !window.confirm(`Replace ${replacing.length === 1 ? 'a card' : `${replacing.length} cards`}? ${replacing.map((r) => `${r.name}'s card ${r.card} will be deactivated and …${r.digits} set up instead`).join('; ')}.`)) return;
        setSaving(true);
        setProblem(null);
        // Only the cards the person just agreed to replace are sent as replacements (review B8): a card that gained a holder meanwhile is refused, not swapped silently.
        try { onDone(await api.importUpload(file, picks, replacing.map((r) => r.digits), issuer, { statementMonth: month, elsewhere, byCycle: notice?.tone === 'several' ? byCycle : null })); } catch (e) {
          const err = e as Problem;
          if (err.digits) { setCardNotes((cur) => ({ ...cur, [err.digits!]: err.message })); setPicks((p) => ({ ...p, [err.digits!]: '' })); } else setProblem(err);
          setSaving(false);
        }
      }}
      submitLabel={targetWords ? `Upload to ${targetWords}` : 'Upload and check'}
      savingLabel="Checking…"
      saving={saving}
      submitDisabled={!preview || reading || !month || (away.length > 0 && !elsewhere)}
      dirtyCount={file ? 1 : 0}
      footerNote={away.length && !elsewhere ? 'Pick one before uploading.' : file ? 'Nothing is kept until you upload.' : ''}
    >
      {problem ? (
        <div className="ccr-form-error" role="alert">
          {problem.message}
          {problem.problems && problem.problems.length > 1 ? (
            <ul className="ccr-st-problems">{problem.problems.slice(1).map((p) => <li key={p}>{p}</li>)}{problem.more ? <li>…and {problem.more} more</li> : null}</ul>
          ) : null}
        </div>
      ) : null}
      <FormSection>
        <FormField name="bank" id="ccr-st-bank" label="Bank" required>
          <div className="ccr-seg" role="radiogroup" aria-label="Bank" id="ccr-st-bank">
            {BANKS.map((b) => (
              <button key={b.key} type="button" role="radio" aria-checked={issuer === b.key} className={issuer === b.key ? 'is-on' : ''} disabled={saving}
                onClick={() => { if (b.key !== issuer) { setIssuer(b.key); newFile(null); setProblem(null); } }}>{b.label}</button>
            ))}
          </div>
        </FormField>
        <FormField name="statementMonth" id="ccr-st-month" label="Statement month" required>
          <MonthPicker id="ccr-st-month" value={month} onChange={(m) => { if (m) pickMonth(m); }} disabled={saving}
            placeholder={file ? 'Reading the file…' : 'From the file’s last day'} sheetTitle="Statement month" />
          {notice?.tone === 'ok' ? <p className="ccr-st-cycle is-ok">{notice.text}</p> : null}
          {notice?.tone === 'warn' ? (
            <div className="ccr-st-cycle is-warn" role="status">
              <span>{notice.text}</span>
              <button type="button" className="ccr-btn" onClick={() => pickMonth(notice.useMonth)} disabled={saving}>Use {statementMonthLabel(notice.useMonth)}</button>
            </div>
          ) : null}
          {notice?.tone === 'several' ? (
            <div className="ccr-st-cycle" role="group" aria-label="Statements in the file">
              <span>{notice.text}</span>
              <div className="ccr-st-conflict-acts">
                <button type="button" className={`ccr-btn${byCycle ? ' is-on' : ''}`} aria-pressed={byCycle} onClick={() => pickByCycle(true)} disabled={saving}>
                  Put each line on its own statement
                </button>
                <button type="button" className={`ccr-btn${!byCycle ? ' is-on' : ''}`} aria-pressed={!byCycle} onClick={() => pickByCycle(false)} disabled={saving}>
                  Put them all on {monthWord(month)}
                </button>
              </div>
            </div>
          ) : null}
        </FormField>
        <FormField name="file" id="ccr-st-file" label={bank.file} required>
          <button id="ccr-st-file" type="button" className="ccr-st-drop" onClick={() => fileInput.current?.click()} disabled={saving}>
            <FileSpreadsheet size={20} aria-hidden="true" />
            <b>{reading && !preview ? 'Reading the file…' : file ? file.name : 'Choose the .xlsx file'}</b>
            <span>{bank.hint}</span>
          </button>
          <input ref={fileInput} type="file" accept=".xlsx,.xls" hidden aria-label={`${bank.label} file`}
            onChange={(e) => { const f = e.target.files?.[0]; if (f) newFile(f); e.target.value = ''; }} />
        </FormField>
      </FormSection>

      {preview && away.length ? (
        <div className="ccr-st-conflict" role="group" aria-label="Lines on another statement">
          <b>{elsewhereWords(away)}</b>
          <span>A charge is on one {bank.label} statement only.{away.length === 1 && awayCount === preview.lines ? ` Its last day says ${statementMonthLabel(preview.defaultMonth || month)}.` : ''}</span>
          <div className="ccr-st-conflict-acts">
            {away.length === 1 ? (
              <button type="button" className="ccr-btn" onClick={() => pickMonth(away[0]!.month)}>Use {statementMonthLabel(away[0]!.month)}</button>
            ) : null}
            <button type="button" className={`ccr-btn${elsewhere === 'move' ? ' is-on' : ''}`} aria-pressed={elsewhere === 'move'} onClick={() => setElsewhere('move')}>
              Move {awayCount === preview.lines ? `all ${awayCount.toLocaleString()}` : `the ${awayCount.toLocaleString()}`} {awayCount === 1 ? 'line' : 'lines'} to {byCycle ? 'their own statements' : monthWord(month)}
            </button>
            {awayCount < preview.lines ? (
              <button type="button" className={`ccr-btn${elsewhere === 'keep' ? ' is-on' : ''}`} aria-pressed={elsewhere === 'keep'} onClick={() => setElsewhere('keep')}>
                Leave them where they are
              </button>
            ) : null}
          </div>
          <small>{elsewhere === 'move' ? `Moving takes them off ${away.length === 1 ? `${monthWord(away[0]!.month)}’s statement` : 'those statements'} and ${away.length === 1 ? 'its' : 'their'} download.`
            : elsewhere === 'keep' ? `Only the other ${(preview.lines - awayCount).toLocaleString()} go on ${targetWords}.` : 'Pick one before uploading.'}</small>
        </div>
      ) : null}

      {preview && c ? (
        <FormSection title={targetMonths.length > 1 ? `${listWords(targetMonths.map(statementMonthLabel))} statements` : month ? `${statementMonthLabel(month)} statement` : 'What the file holds'}>
          <p className="ccr-st-lead">
            <span className="ccr-st-period">{bank.label}{preview.period ? ` · ${periodLabel(preview.period.from, preview.period.to)}` : ''}</span>
            <b>{preview.lines.toLocaleString()}</b> lines · {preview.added.toLocaleString()} new
            {preview.known ? <>, {preview.known.toLocaleString()} uploaded before</> : null}
            {preview.early?.count ? <> · {preview.early.count.toLocaleString()} dated {shortDayRange(preview.early.from, preview.early.to)} stay on this statement ({bank.label} posted them in this period)</> : null}
          </p>
          {preview.totals ? <StatementSums preview={preview} bank={bank.label} /> : null}
          <ul className="ccr-st-outcomes">
            <li><span className="ccr-dot is-ok" aria-hidden="true" /><b>{c.matched.count.toLocaleString()}</b> have their receipt uploaded</li>
            <li><span className="ccr-dot is-miss" aria-hidden="true" /><b>{c.missing.count.toLocaleString()}</b> become Missing receipt for their cardholder · {formatMoney(c.missing.cents)}</li>
            {c.before_start.count ? (
              <li><span className="ccr-dot is-draft" aria-hidden="true" /><b>{c.before_start.count.toLocaleString()}</b> are before {usDate(preview.missingFrom)}: listed, no receipt asked for</li>
            ) : null}
            <li><span className="ccr-dot is-draft" aria-hidden="true" /><b>{c.no_receipt.count.toLocaleString()}</b> need no receipt (payments, credits, refunds, interest, fees)</li>
            {c.refunded?.count || c.awaiting?.count ? (
              <li><span className="ccr-dot is-wait" aria-hidden="true" /><b>{((c.refunded?.count || 0) + (c.awaiting?.count || 0)).toLocaleString()}</b> refunded or waiting for Accounting</li>
            ) : null}
            {preview.unheldCards?.length ? (
              <li className="ccr-st-unheld">
                <span className="ccr-dot is-back" aria-hidden="true" />
                <span><b>{preview.unheldCards.reduce((n, u) => n + u.charges, 0).toLocaleString()}</b> are on {preview.unheldCards.length === 1 ? 'a card' : `${preview.unheldCards.length} cards`} nobody holds yet · {formatMoney(preview.unheldCards.reduce((n, u) => n + u.cents, 0))} ({preview.unheldCards.map((u) => u.label).join(', ')}): they read Missing receipt, but no row is made until someone is assigned to the card in Cards
                  {onAssignCard ? (
                    <span className="ccr-st-unheld-acts">
                      {preview.unheldCards.map((u) => (
                        <button key={u.cardId} type="button" className="ccr-btn is-small" onClick={() => {
                          // Nothing is saved yet: the file is read again after the card has its holder (the lines it adds find the holder then).
                          if (!window.confirm(`Leave this upload to assign ${u.label}? Nothing has been saved from this file yet; upload it again afterwards.`)) return;
                          onClose();
                          onAssignCard({ id: u.cardId, label: u.label });
                        }}>Assign {u.label} now</button>
                      ))}
                    </span>
                  ) : null}
                </span>
              </li>
            ) : null}
            {c.no_card.count ? (
              <li><span className="ccr-dot is-back" aria-hidden="true" /><b>{c.no_card.count.toLocaleString()}</b> are on cards not set up yet</li>
            ) : null}
          </ul>
        </FormSection>
      ) : null}

      {preview && preview.unknownCards.length ? (
        <FormSection title={`Cards not set up · ${preview.unknownCards.length}`}>
          <p className="ccr-st-lead">Pick whose card each one is and it’s set up with this upload ({picked} of {preview.unknownCards.length} picked). Left blank, its charges wait under Cards not set up.</p>
          <div className="ccr-st-cards">
            {preview.unknownCards.map((u) => (
              <FormField key={`${u.issuer}${u.digits}`} name={`card-${u.digits}`} id={`ccr-st-card-${u.digits}`} error={cardNotes[u.digits] || ''}
                label={`${u.cardMember} · …${u.digits} · ${u.charges} ${u.charges === 1 ? 'charge' : 'charges'}, ${formatMoney(u.cents)}`}>
                <FormSearchPicker id={`ccr-st-card-${u.digits}`} value={picks[u.digits] || ''} selectedLabel={picks[u.digits] ? nameOf(picks[u.digits]!) : 'Leave it for now'}
                  onChange={(id) => { setCardNotes(({ [u.digits]: _gone, ...rest }) => rest); setPicks((p) => ({ ...p, [u.digits]: id })); }} options={people}
                  placeholder="Not set up yet" searchPlaceholder="Search people" sheetTitle={`Card …${u.digits}`} keepInForm />
              </FormField>
            ))}
          </div>
        </FormSection>
      ) : null}
    </FormModal>
  );
}

/**
 * What the file adds up to (2026-12-11): against the bank's own summary when the file has one (Amex's Transaction Summary), else
 * the file's own totals; then the P&L figure, every line but card payments (owner: "For the P&L (expenses only)").
 */
function StatementSums({ preview, bank }: { preview: UploadResult; bank: string }) {
  const t = preview.totals;
  const check = preview.summaryCheck;
  return (
    <div className="ccr-st-sums">
      {check ? (
        <div className={`ccr-st-match${check.matches ? ' is-ok' : ' is-off'}`}>{check.matches ? `Matches ${bank}’s summary` : `Doesn’t match ${bank}’s summary`}</div>
      ) : null}
      <table className="ccr-st-sum">
        <thead>
          <tr><th scope="col">{check ? `Against ${bank}’s summary` : 'In the file'}</th><th scope="col" className="ccr-num">The lines</th>{check ? <><th scope="col" className="ccr-num">{bank} says</th><th scope="col"><span className="ccr-sr">Same</span></th></> : null}</tr>
        </thead>
        <tbody>
          {check ? check.rows.map((r) => (
            <tr key={r.key}><th scope="row">{r.label}</th><td className="ccr-num">{formatMoney(r.lines)}</td><td className="ccr-num">{formatMoney(r.bank)}</td><td className={r.ok ? 'is-ok' : 'is-off'}>{r.ok ? '✓' : '✗'}</td></tr>
          )) : (
            <>
              <tr><th scope="row">Charges · {t.charges.count.toLocaleString()}</th><td className="ccr-num">{formatMoney(t.charges.cents)}</td></tr>
              {t.interest.count ? <tr><th scope="row">Interest · {t.interest.count.toLocaleString()}</th><td className="ccr-num">{formatMoney(t.interest.cents)}</td></tr> : null}
              <tr><th scope="row">Refunds &amp; credits · {t.credits.count.toLocaleString()}</th><td className="ccr-num">{formatMoney(t.credits.cents)}</td></tr>
              <tr><th scope="row">Card payments · {t.payments.count.toLocaleString()}</th><td className="ccr-num">{formatMoney(t.payments.cents)}</td></tr>
            </>
          )}
        </tbody>
        <tfoot>
          <tr><th scope="row">For the P&amp;L (no card payments) · {t.pnl.count.toLocaleString()} lines</th><td className="ccr-num"><b>{formatMoney(t.pnl.cents)}</b></td>{check ? <><td /><td /></> : null}</tr>
        </tfoot>
      </table>
    </div>
  );
}
