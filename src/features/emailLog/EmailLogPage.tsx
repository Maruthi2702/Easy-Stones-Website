import { useState, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';
import useIsPhone from '../../components/shared/form/useIsPhone';
import LocationFilter from '../../components/shared/LocationFilter';
import DashboardSearch from '../../components/shared/DashboardSearch';
import Pagination from '../../components/shared/Pagination';
import { pageCount } from '../../components/shared/paginationConfig';
import { DatePicker } from '../../components/shared/calendar/Calendar';
import { EMAIL_KINDS, EMAIL_RESULTS, emptyLine, kindLabel, resultLabel, runtimeLabel } from '../../utils/emailLog';
import { useEmailLog } from './useEmailLog';
import { activeCount, dayLabel, isFiltered, litTile, recipientsSummary, startingFilters, tilesFor, timeLabel } from './emailLogView';
import type { EmailRow } from './emailLogApi';
import EmailMessage from './EmailMessage';
import './EmailLog.css';

type User = { permissions?: string[] } | null;

const resultClass = (result: string) => (result === 'failed' ? 'is-bad' : result === 'sent_backup' ? 'is-warn' : 'is-ok');

/**
 * Admin → Email Log (2026-12-21): every email the app has sent, one entry per email (with everyone it went to), newest first, with the feature that sent
 * it, whether it went through and which server sent it. Rules: src/utils/emailLog.ts; API: GET /api/email-log (needs
 * `view_email_log`). Read-only. "Sent" means SES or the Gmail backup accepted it, not that it reached an inbox.
 * A row opens (EmailMessage.tsx) to show the message, which the log keeps 30 days (2026-12-22).
 */
export default function EmailLogPage({ currentUser = null, sidebarToggle = null }: { currentUser?: User; sidebarToggle?: ReactNode }) {
  const isPhone = useIsPhone();
  const log = useEmailLog();
  const { filters, today, data, pager } = log;
  const rows = data?.rows ?? [];
  const total = data?.total ?? 0;
  const withDate = !filters.day;
  const tiles = data ? tilesFor(data.summary, filters) : [];
  const lit = litTile(filters);
  const [opened, setOpened] = useState<EmailRow | null>(null);

  const subtitle = data ? `${dayLabel(filters.day, today)} · ${data.summary.total} ${data.summary.total === 1 ? 'email' : 'emails'}` : dayLabel(filters.day, today);

  return (
    <div className="el" data-user={currentUser ? 'staff' : ''}>
      <div className="el-page">
        <div className="el-head">
          {sidebarToggle}
          <div className="el-ttl">
            <h1>Email Log</h1>
            <span>{log.loading && !data ? 'Loading…' : subtitle}</span>
          </div>
          <div className="el-tools">
            <button type="button" className="el-round" onClick={log.refresh} aria-label="Refresh" title="Refresh">
              <RefreshCw size={16} aria-hidden="true" />
            </button>
            <DashboardSearch value={log.typed} onChange={log.setTyped} label="Search emails" placeholder="Search address or subject" />
            <LocationFilter
              options={[]} value="" onChange={() => {}} user={null}
              active={activeCount(filters, today) > 0}
              activeCount={activeCount(filters, today)}
              onClear={() => { log.change(startingFilters(today)); log.setTyped(''); }}
            >
              <div className="lf-group">
                <label className="lf-group-label" htmlFor="el-filter-day">Day</label>
                <DatePicker id="el-filter-day" value={filters.day} max={today} today={today} onChange={(d) => log.change({ day: d || '' })} sheetTitle="Day" />
                {filters.day ? <button type="button" className="el-link" onClick={() => log.change({ day: '' })}>Show all days</button> : null}
              </div>
              <div className="lf-group el-gap">
                <label className="lf-group-label" htmlFor="el-filter-kind">Feature</label>
                <select id="el-filter-kind" className="lf-select" value={filters.kind} onChange={(e) => log.change({ kind: e.target.value })}>
                  <option value="">All features</option>
                  {EMAIL_KINDS.map((k) => <option key={k.id} value={k.id}>{k.label}</option>)}
                </select>
              </div>
              <div className="lf-group el-gap">
                <label className="lf-group-label" htmlFor="el-filter-result">Result</label>
                <select id="el-filter-result" className="lf-select" value={filters.result} onChange={(e) => log.change({ result: e.target.value })}>
                  <option value="">All results</option>
                  {EMAIL_RESULTS.map((r) => <option key={r.id} value={r.id}>{r.label}</option>)}
                </select>
              </div>
            </LocationFilter>
          </div>
        </div>

        {log.error ? <div className="el-note is-error" role="alert">{log.error}</div> : null}

        {tiles.length ? (
          <div className="el-tiles" role="group" aria-label="Filter by feature">
            {tiles.map((t) => (
              <button key={t.id} type="button" className={`el-tile${lit === t.id ? ' is-on' : ''}${t.bad ? ' is-bad' : ''}`} aria-pressed={lit === t.id}
                onClick={() => log.change(t.id === 'all' || lit === t.id ? { kind: '', result: '' } : t.filter)}>
                <span className="el-tile-n">{t.count}</span>
                <span className="el-tile-k">{t.label}</span>
              </button>
            ))}
          </div>
        ) : null}

        <div className={`el-box${log.loading ? ' is-loading' : ''}`} aria-busy={log.loading}>
          {rows.length ? (isPhone ? <Cards rows={rows} withDate={withDate} onOpen={setOpened} /> : <Table rows={rows} withDate={withDate} onOpen={setOpened} />) : (
            <div className="el-empty">{log.loading ? 'Loading…' : emptyLine(isFiltered(filters) || Boolean(filters.day && filters.day !== today))}</div>
          )}
        </div>

        {total > 0 ? (
          <Pagination
            currentPage={pager.currentPage} totalPages={pageCount(total, pager.rowsPerPage)} onPageChange={pager.setCurrentPage}
            rowsPerPage={pager.rowsPerPage} onRowsPerPageChange={pager.setRowsPerPage} totalCount={total}
          />
        ) : null}

        <p className="el-foot">“Sent” means Amazon SES or the Gmail backup accepted the email. It does not show that it reached the inbox. An email sent to several people is one entry. Open an email to see everyone it went to and read its message, which is kept for 30 days; after that only the subject is kept. Emails with a sign-in or password link never keep their message.</p>
      </div>
      {opened ? <EmailMessage row={opened} onClose={() => setOpened(null)} /> : null}
    </div>
  );
}

/** Who an email went to: the first few addresses, "+N" for the rest (all of them in the tooltip and in the opened email). */
function To({ row }: { row: EmailRow }) {
  const { shown, more, all } = recipientsSummary(row.recipients);
  return (
    <span className="el-people" title={all}>
      {shown.map((r) => (
        <span key={r.address} className="el-person">{r.address}{r.role === 'cc' ? <span className="el-cc">cc</span> : null}</span>
      ))}
      {more ? <span className="el-more">+{more} more</span> : null}
    </span>
  );
}

function Chips({ row }: { row: EmailRow }) {
  return (
    <>
      <span className="el-chip">{kindLabel(row.kind)}</span>
      <span className={`el-chip ${resultClass(row.result)}`}>{resultLabel(row.result)}</span>
    </>
  );
}

/** The subject, as the button that opens the email (the whole row opens it too, for a mouse or a tap). */
function Subject({ row, onOpen }: { row: EmailRow; onOpen: (row: EmailRow) => void }) {
  return (
    <button type="button" className="el-open" onClick={(e) => { e.stopPropagation(); onOpen(row); }}>
      {row.subject || <span className="el-muted">(no subject)</span>}
    </button>
  );
}

function Table({ rows, withDate, onOpen }: { rows: EmailRow[]; withDate: boolean; onOpen: (row: EmailRow) => void }) {
  return (
    <div className="el-table-wrap">
      <table className="el-table">
        <thead><tr><th>Time</th><th>To</th><th>Subject</th><th>Feature</th><th>Result</th><th>Sent from</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="el-row" onClick={() => onOpen(r)}>
              <td className="el-time">{timeLabel(r.sentAt, withDate)}</td>
              <td className="el-to"><To row={r} /></td>
              <td className="el-subject"><Subject row={r} onOpen={onOpen} /></td>
              <td><span className="el-chip">{kindLabel(r.kind)}</span></td>
              <td>
                <span className={`el-chip ${resultClass(r.result)}`}>{resultLabel(r.result)}</span>
                {r.error ? <span className="el-err">{r.error}</span> : null}
              </td>
              <td><span className="el-chip is-server">{runtimeLabel(r.runtime) || '—'}</span></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Cards({ rows, withDate, onOpen }: { rows: EmailRow[]; withDate: boolean; onOpen: (row: EmailRow) => void }) {
  return (
    <div className="el-cards">
      {rows.map((r) => (
        <div key={r.id} className="el-card el-row" onClick={() => onOpen(r)}>
          <div className="el-card-top"><span className="el-time">{timeLabel(r.sentAt, withDate)}</span><span className="el-chip is-server">{runtimeLabel(r.runtime) || '—'}</span></div>
          <div className="el-to"><To row={r} /></div>
          <div className="el-subject"><Subject row={r} onOpen={onOpen} /></div>
          <div className="el-chips"><Chips row={r} /></div>
          {r.error ? <div className="el-err">{r.error}</div> : null}
        </div>
      ))}
    </div>
  );
}
