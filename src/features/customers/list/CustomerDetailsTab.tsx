import React, { useMemo } from 'react';
import { Tag, Megaphone, NotebookPen, Lock, Globe, Info } from 'lucide-react';
import { realEmailsOf } from '../../../utils/customerList';
import { profileStats } from './uiHelpers';
import { CopyButton } from './parts';
import { headsUp, splitLevel } from './detailsRules';
import VisitScheduleSection from '../profile/VisitScheduleSection';
import type { Loose } from '../../../types/records';
import './CustomerList.css';

/**
 * The profile's Details tab. Design: claude.ai artifact "Customer Details Tab Redesign", option C (owner's pick,
 * 2026-12-01) — the visit schedule leads (next due, the cycle bar, Plan visit / Override), the snapshot beside it, a short
 * "worth a look" row, then Pricing & Moda, Marketing and the quick note, and — for admins — account & security.
 * Cards share one surface and the header's icon chip; the look of View details (gold for what you can act on, chips for
 * state). Every new rule is scoped under `.cl-dt` so the shared `.cl-sec` / `.cl-kv` the drawer uses stay as they are.
 *
 * Saving the note, resetting the password and activating/deactivating stay SalesPage's; this only lays them out.
 */
export type CustomerDetailsTabProps = {
  customer: Loose | null;
  detail: Loose | null;
  levelLabel: string;
  quickNote: string;
  onQuickNoteChange: (note: string) => void;
  onSaveQuickNote: () => void;
  savingNote: boolean;
  noteSaved: boolean;
  canManageAccount: boolean;
  accountStatus: { type: string; message: string } | null;
  onToggleActive: () => void;
  resetPassword: string;
  onResetPasswordChange: (password: string) => void;
  onResetPassword: () => void;
  /** Opens the Calendar's add form on this customer (Dashboard → Calendar). Absent when the viewer has no dashboard. */
  onPlanVisit?: () => void;
  /** Opens Add resource on this customer. Absent without the right to add. */
  onAddResource?: () => void;
  /** The customer's history (visits, resources) is still loading: no "none placed" yet. */
  historyLoading?: boolean;
};

const CustomerDetailsTab = ({
  customer, detail, levelLabel,
  quickNote, onQuickNoteChange, onSaveQuickNote, savingNote, noteSaved,
  canManageAccount, accountStatus, onToggleActive,
  resetPassword, onResetPasswordChange, onResetPassword, onPlanVisit, onAddResource, historyLoading = false
}: CustomerDetailsTabProps) => {
  const c: Loose = useMemo(() => ({ ...(customer || {}), ...(detail || {}) }), [customer, detail]);
  const stats = useMemo(() => profileStats(c), [c]);
  const statCells: [string, { value: string; sub: string }][] = [
    ['Last visit', stats.lastVisit], ['Visits · 12 mo', stats.visits12],
    ['Resources', stats.resources], ['Customer since', stats.since]
  ];
  const subscribed = c.receiveMarketing !== false;
  const marketingEmails = realEmailsOf({ email: c.marketingEmail || c.email });
  const active = c.isActive !== false;
  const { level, margin } = splitLevel(levelLabel);
  const modaOn = String(c.modaDisplay || '').toLowerCase() === 'yes';
  const alerts = headsUp({ receiveMarketing: c.receiveMarketing, resources: (c.resources || []).length, resourcesLoaded: !historyLoading, canAddResource: Boolean(onAddResource) });

  return (
    <div className="cl-dt-box">
    <div className="cl cl-dt">
      <div className="cl-dt-hero">
        {c._id && <VisitScheduleSection customerId={String(c._id)} onPlanVisit={onPlanVisit} />}
        <section className="cl-sec cl-dt-snap" aria-label="Summary">
          <h4 className="cl-dt-h"><span className="cl-dt-ic"><Info size={15} aria-hidden="true" /></span>Snapshot</h4>
          <div className="cl-dt-cells cl-dt-cells2">
            {statCells.map(([label, s]) => (
              <div className="cl-dt-cell" key={label}>
                <span className="cl-dt-l">{label}</span>
                <span className="cl-dt-v">{s.value}</span>
                {s.sub && <span className={`cl-dt-s${label === 'Last visit' && s.sub === 'today' ? ' good' : ''}`}>{s.sub}</span>}
              </div>
            ))}
          </div>
        </section>
      </div>

      {alerts.length > 0 && (
        <div className="cl-dt-alerts" aria-label="Worth a look">
          {alerts.map((a) => (
            <div className={`cl-dt-alert ${a.tone}`} key={a.id}>
              <span className="cl-dt-alert-dot" aria-hidden="true" />
              <span>{a.text}</span>
              {a.action === 'add-resource' && onAddResource && <button type="button" className="cl-btn sm" onClick={onAddResource}>Add resource</button>}
            </div>
          ))}
        </div>
      )}

      <div className="cl-dt-trio">
        <section className="cl-sec" aria-label="Pricing and Moda">
          <h4 className="cl-dt-h"><span className="cl-dt-ic"><Tag size={15} aria-hidden="true" /></span>Pricing &amp; Moda</h4>
          <dl className="cl-dt-rows">
            <dt>Price level</dt>
            <dd><span className="cl-dt-lvl">{level || '—'}</span>{margin && <span className="cl-dt-s">{margin}</span>}</dd>
            <dt>Moda display</dt><dd><span className={`cl-dt-pill${modaOn ? ' ok' : ''}`}>{c.modaDisplay || 'No'}</span></dd>
            <dt>Moda binders</dt><dd>{c.modaBinder || '0'}</dd>
          </dl>
        </section>
        <section className="cl-sec" aria-label="Marketing">
          <h4 className="cl-dt-h"><span className="cl-dt-ic"><Megaphone size={15} aria-hidden="true" /></span>Marketing</h4>
          <dl className="cl-dt-rows">
            <dt>Emails</dt><dd><span className={`cl-dt-pill ${subscribed ? 'ok' : 'warn'}`}>{subscribed ? 'Subscribed' : 'Unsubscribed'}</span></dd>
            <dt>Send to</dt>
            <dd>{marketingEmails.length
              ? marketingEmails.map((e) => <span className="cl-dt-cp" key={e}><a className="cl-dt-link" href={`mailto:${e}`}>{e}</a><CopyButton value={e} what="email" always /></span>)
              : '—'}</dd>
          </dl>
        </section>
        <section className="cl-sec" aria-label="Quick note">
          <h4 className="cl-dt-h"><span className="cl-dt-ic"><NotebookPen size={15} aria-hidden="true" /></span>Quick note</h4>
          <label htmlFor="cl-dt-note" className="cl-sr">Quick note</label>
          <textarea
            id="cl-dt-note"
            className="cl-dt-note"
            placeholder="Write a quick note for this customer…"
            value={quickNote}
            onChange={(e) => onQuickNoteChange(e.target.value)}
            autoCapitalize="sentences"
          />
          <div className="cl-dt-note-foot">
            <span className="cl-muted" style={{ fontSize: 12.5 }}>
              {quickNote.length} characters{noteSaved ? ' · saved' : ''}
            </span>
            <button type="button" className="cl-btn gold sm" onClick={onSaveQuickNote} disabled={savingNote}>
              {savingNote ? 'Saving…' : 'Save note'}
            </button>
          </div>
        </section>
      </div>

      {canManageAccount && (
        <section className="cl-sec cl-dt-admin" aria-label="Account and security">
          <h4 className="cl-dt-h">
            <span className="cl-dt-ic"><Lock size={15} aria-hidden="true" /></span>Account &amp; security
            <span className="cl-dt-badge">Admin only</span>
          </h4>
          {accountStatus && (
            <div className={accountStatus.type === 'error' ? 'cl-err' : 'cl-dt-ok'} role="status">{accountStatus.message}</div>
          )}
          <dl className="cl-dt-grid">
            <div><dt>Account</dt><dd><span className={`cl-dt-pill ${active ? 'ok' : 'warn'}`}>{active ? 'Active' : 'Deactivated'}</span></dd></div>
            <div><dt>Verified</dt><dd>{c.isVerified ? 'Yes' : 'No'}</dd></div>
            <div><dt>Login attempts</dt><dd>{c.loginAttempts || 0}</dd></div>
            <div><dt>Locked until</dt><dd>{c.lockUntil ? new Date(c.lockUntil).toLocaleString() : 'Not locked'}</dd></div>
            <div><dt>Recent IPs</dt><dd>{(c.loginIps || []).join(', ') || 'None recorded'}</dd></div>
            <div><dt>Customer ID</dt><dd><span style={{ fontFamily: 'ui-monospace, monospace', fontSize: 12.5 }}>{c._id}</span><CopyButton value={c._id ? String(c._id) : ''} what="customer ID" always /></dd></div>
            <div className="wide"><dt>Map pin</dt><dd><Globe size={13} aria-hidden="true" style={{ flex: 'none' }} />{c.geocode?.precision ? `${c.geocode.precision} · ` : ''}{c.geocode?.formattedAddress || 'Not placed on the map'}</dd></div>
          </dl>
          <div className="cl-dt-admin-row">
            <label htmlFor="cl-dt-pw" className="cl-sr">New password</label>
            <input
              id="cl-dt-pw"
              type="password"
              className="cl-dt-input"
              placeholder="New password"
              value={resetPassword}
              onChange={(e) => onResetPasswordChange(e.target.value)}
              autoComplete="new-password"
            />
            <button type="button" className="cl-btn sm" onClick={onResetPassword} disabled={!resetPassword.trim() || !c._id}>Set new password</button>
            <span className="cl-grow" />
            <button type="button" className="cl-btn sm cl-dt-danger" onClick={onToggleActive} disabled={!c._id}>
              {active ? 'Deactivate account' : 'Activate account'}
            </button>
          </div>
        </section>
      )}
    </div>
    </div>
  );
};

export default CustomerDetailsTab;
