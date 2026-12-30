import { useState } from 'react';
import { formatMoney, usDate } from '../../../utils/cardReceipts';
import { ageOfDate } from '../../../utils/receiptReminders';
import { initialsOf, namesLine, remindStatus, remindSummary } from '../cardReceiptsView';
import type { Expense, RemindPreview, RemindResult } from '../types';

/** The parts of Send reminder (design: claude.ai artifact "Send reminder form — redesign", 2026-12-04). */

const ICONS = {
  mail: <><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></>,
  phone: <><rect x="7" y="2" width="10" height="20" rx="2" /><path d="M11 18h2" /></>,
  check: <path d="m5 12 5 5 9-10" />,
  x: <path d="M6 6l12 12M18 6 6 18" />,
  clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
  lock: <><rect x="5" y="11" width="14" height="9" rx="2" /><path d="M8 11V8a4 4 0 0 1 8 0v3" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  alert: <><path d="M12 3 2 20h20L12 3z" /><path d="M12 10v4M12 17h.01" /></>
} as const;

export function Ico({ name, size = 16 }: { name: keyof typeof ICONS; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" className="ccr-rm-ico">
      {ICONS[name]}
    </svg>
  );
}

export const Avatar = ({ name, size = 24 }: { name: string; size?: number }) => (
  <span className="ccr-rm-av" aria-hidden="true" style={{ width: size, height: size, fontSize: Math.round(size * 0.42) }}>{initialsOf(name)}</span>
);

/** The receipt (or receipts) being reminded about: merchant, who, amount, how old, what it is waiting for. */
export function ReceiptCard({ expenses, now = new Date() }: { expenses: readonly Expense[]; now?: Date }) {
  if (expenses.length === 1) {
    const e = expenses[0]!;
    const age = ageOfDate(e.date, now);
    return (
      <div className="ccr-rm-card">
        <div className="ccr-rm-card-top">
          <Avatar name={e.holderName} size={40} />
          <div className="ccr-rm-card-who">
            <strong>{e.merchant}</strong>
            <span>{[e.holderName, e.location].filter(Boolean).join(' · ')}</span>
          </div>
          <strong className="ccr-rm-card-amt">{formatMoney(e.cents)}</strong>
        </div>
        <div className="ccr-rm-card-bottom">
          <span>{[usDate(e.date), age && `${age} ago`].filter(Boolean).join(' · ')}</span>
          <span className="ccr-rm-pill"><Ico name="clock" size={13} />{remindStatus(e)}</span>
        </div>
      </div>
    );
  }
  const s = remindSummary(expenses, now);
  return (
    <div className="ccr-rm-card">
      <div className="ccr-rm-card-top">
        <strong className="ccr-rm-card-count">{s.count} receipts</strong>
        <strong className="ccr-rm-card-amt">{formatMoney(s.cents)}</strong>
      </div>
      <div className="ccr-rm-card-bottom ccr-rm-wrap">
        {s.statuses.slice(0, 3).map((t) => <span key={t.status} className="ccr-rm-pill"><Ico name="clock" size={13} />{t.text}</span>)}
        <span>{[s.oldest > 0 && `Oldest ${s.oldest} ${s.oldest === 1 ? 'day' : 'days'}`, s.big > 0 && `${s.big} ${s.big === 1 ? 'needs' : 'need'} a second approval`].filter(Boolean).join(' · ')}</span>
      </div>
    </div>
  );
}

type Group = RemindPreview['groups'][keyof RemindPreview['groups']];
type Contact = NonNullable<RemindPreview['contact']>;

export function Chip({ id, name, contact, out, onOut, onBack }: { id: string; name: string; contact?: Contact; out: boolean; onOut: () => void; onBack: () => void }) {
  if (out) {
    return (
      <span className="ccr-rm-chip is-out" data-person={id}>
        <Avatar name={name} />
        <s>{name}</s>
        <button type="button" className="ccr-rm-back" onClick={onBack} aria-label={`Add ${name} back`}>Add back</button>
      </span>
    );
  }
  const c = contact?.[id];
  return (
    <span className="ccr-rm-chip" data-person={id}>
      <Avatar name={name} />
      {name}
      <span className="ccr-rm-chip-ways">
        {!c || c.email ? <Ico name="mail" size={13} /> : null}
        {!c || c.phone ? <Ico name="phone" size={13} /> : null}
      </span>
      <button type="button" className="ccr-rm-x" onClick={onOut} aria-label={`Take ${name} out`}><Ico name="x" size={15} /></button>
    </span>
  );
}

/** One "Who gets it" row. Ticked: its people as chips, each with a ✕. Not ticked: one line of names. Nobody to send to: greyed. */
export function GroupRow({ title, checked, group, contact, out, onToggle, onOut, onBack }: {
  title: string; checked: boolean; group: Group | undefined; contact?: Contact; out: ReadonlySet<string>;
  onToggle: (on: boolean) => void; onOut: (id: string) => void; onBack: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const ids = group?.ids ?? [];
  const names = group?.names ?? [];
  const nobody = !!group && !ids.length;
  const note = !group ? '' : nobody ? (group.self ? 'That’s you, so it’s skipped' : 'Nobody') : group.self ? `${namesLine(names)} (you’re skipped)` : namesLine(names);
  if (!checked || nobody) {
    return (
      <label className={`ccr-rm-row${nobody ? ' is-off' : ''}`}>
        <input type="checkbox" checked={checked && !nobody} disabled={nobody} onChange={(e) => onToggle(e.target.checked)} aria-label={title} />
        <span className="ccr-rm-row-line">
          <span className="ccr-rm-row-title">{title}</span>
          <span className="ccr-rm-row-names">{nobody && group?.self ? <Ico name="lock" size={14} /> : null}{note}</span>
        </span>
      </label>
    );
  }
  const kept = ids.filter((id) => !out.has(id)).length;
  const shown = all ? ids : ids.slice(0, 6);
  return (
    <div className="ccr-rm-row is-on">
      <input type="checkbox" checked onChange={(e) => onToggle(e.target.checked)} aria-label={title} />
      <div className="ccr-rm-row-body">
        <div className="ccr-rm-row-head">
          <span className="ccr-rm-row-title">{title}</span>
          <span className="ccr-rm-row-count">{kept === ids.length ? `${ids.length} ${ids.length === 1 ? 'person' : 'people'}` : `${kept} of ${ids.length} people`}</span>
        </div>
        <div className="ccr-rm-chips">
          {shown.map((id) => (
            <Chip key={id} id={id} name={names[ids.indexOf(id)] ?? id} contact={contact} out={out.has(id)} onOut={() => onOut(id)} onBack={() => onBack(id)} />
          ))}
          {ids.length > shown.length ? <button type="button" className="ccr-rm-more" onClick={() => setAll(true)}>+{ids.length - shown.length} more</button> : null}
        </div>
      </div>
    </div>
  );
}

/** "Also send to": the people added by hand, each with a ✕ that takes them off again, and the dashed Add someone button. */
export function ExtraRow({ people, onRemove, onAdd, addOpen }: { people: readonly { id: string; name: string; email: boolean; phone: boolean }[]; onRemove: (id: string) => void; onAdd: () => void; addOpen: boolean }) {
  const contact = Object.fromEntries(people.map((p) => [p.id, { email: p.email, phone: p.phone }]));
  return (
    <>
      {people.length ? (
        <div className="ccr-rm-row is-on">
          <input type="checkbox" checked readOnly disabled aria-label="Also send to" />
          <div className="ccr-rm-row-body">
            <div className="ccr-rm-row-head">
              <span className="ccr-rm-row-title">Also send to</span>
              <span className="ccr-rm-row-count">{people.length} {people.length === 1 ? 'person' : 'people'}</span>
            </div>
            <div className="ccr-rm-chips">
              {people.map((p) => <Chip key={p.id} id={p.id} name={p.name} contact={contact} out={false} onOut={() => onRemove(p.id)} onBack={() => undefined} />)}
            </div>
          </div>
        </div>
      ) : null}
      {!addOpen ? <button type="button" className="ccr-rm-addbtn" onClick={onAdd}><span aria-hidden="true">+</span>Add someone</button> : null}
    </>
  );
}

/** Email or Phone: a card that says how many of the people ticked can be reached that way. */
export function HowCard({ icon, title, sub, checked, onChange }: { icon: 'mail' | 'phone'; title: string; sub: string; checked: boolean; onChange: (on: boolean) => void }) {
  return (
    <label className={`ccr-rm-how${checked ? ' is-on' : ''}`}>
      <span className="ccr-rm-how-text">
        <span className="ccr-rm-how-title"><Ico name={icon} size={18} />{title}</span>
        {sub ? <span className="ccr-rm-how-sub">{sub}</span> : null}
      </span>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} aria-label={title} />
    </label>
  );
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** What Send reminder answered: who got it and how, each receipt skipped with its reason, who couldn't be reached. */
export function Outcome({ result, email, push, onAgain }: { result: RemindResult; email: boolean; push: boolean; onAgain: () => void }) {
  const { sent, skipped, noPhone, noEmail, noContact = [], reached = [], copied } = result;
  return (
    <div className="ccr-rm-out" role="status">
      <div className="ccr-rm-out-head">
        <span className={`ccr-rm-out-icon ${sent.people ? 'ok' : 'none'}`}><Ico name={sent.people ? 'check' : 'alert'} size={24} /></span>
        <div>
          <p className="ccr-rm-out-title">{sent.people ? `${plural(sent.people, 'person', 'people')} reminded about ${plural(sent.receipts, 'receipt')}` : 'Nothing was sent'}</p>
          {sent.people && copied ? <p className="ccr-rm-out-sub">A copy of the email went to you.</p> : null}
        </div>
      </div>
      {reached.length ? (
        <div className="ccr-rm-who">
          <p className="ccr-rm-sub">Who got it</p>
          {reached.map((p) => (
            <div key={p.id} className="ccr-rm-person">
              <Avatar name={p.name} size={32} />
              <div className="ccr-rm-person-name"><strong>{p.name}</strong><span>{p.label}</span></div>
              <div className="ccr-rm-person-ways">
                {p.email ? <span className="ok"><Ico name="check" size={14} />Email</span> : email ? <span className="warn"><Ico name="alert" size={14} />No email address</span> : null}
                {p.phone ? <span className="ok"><Ico name="check" size={14} />Phone</span> : push ? <span className="warn"><Ico name="alert" size={14} />No phone with the app</span> : null}
              </div>
            </div>
          ))}
        </div>
      ) : null}
      {skipped.length ? (
        <div className="ccr-rm-skips">
          <p className="ccr-rm-sub">Skipped {skipped.length}</p>
          {skipped.map((s) => (
            <p key={s.id} className="ccr-rm-skip"><strong>{s.merchant || 'A receipt'}</strong> · {s.reason}</p>
          ))}
        </div>
      ) : null}
      {!reached.length && noPhone.length ? <p className="ccr-rm-note">No phone with the app: {noPhone.join(', ')} (email only).</p> : null}
      {noContact.length ? <p className="ccr-rm-note">Couldn’t be reached (no email address and no phone with the app): {noContact.join(', ')}.</p> : null}
      {!reached.length && noEmail.length ? <p className="ccr-rm-note">No email address: {noEmail.join(', ')} (phone only).</p> : null}
      {!sent.people ? <button type="button" className="ccr-btn" onClick={onAgain}>Choose who again</button> : null}
    </div>
  );
}
