import { useEffect, useMemo, useState } from 'react';
import Pagination from '../../components/shared/Pagination';
import { usePagination } from '../../components/shared/paginationConfig';
import DashboardSearch from '../../components/shared/DashboardSearch';
import useIsPhone from '../../components/shared/form/useIsPhone';
import { STANDING_LABEL } from '../../utils/weeklyReport';
import type { TeamAnswer, TeamRow } from './weeklyReportApi';
import { filterTeam, standingTone, tilesFor } from './weeklyReportView';
import type { Tile } from './weeklyReportView';

const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString('en-US', { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');

/** The manager's table for one week: who has sent, who sent late, who hasn't, and who has been read. A sent report opens; a draft never does. */
export default function TeamView({ team, loading, error, onOpen }: { team: TeamAnswer | null; loading: boolean; error: string; onOpen: (row: TeamRow) => void }) {
  const isPhone = useIsPhone();
  const [tile, setTile] = useState<Tile>('all');
  const [typed, setTyped] = useState('');
  const pager = usePagination();
  const rows = useMemo(() => filterTeam(team?.rows ?? [], tile, typed), [team, tile, typed]);
  useEffect(() => { pager.resetPage(); }, [tile, typed, team?.week.start]); // eslint-disable-line react-hooks/exhaustive-deps
  const pages = Math.max(1, Math.ceil(rows.length / pager.rowsPerPage));
  const shown = rows.slice((pager.currentPage - 1) * pager.rowsPerPage, pager.currentPage * pager.rowsPerPage);

  if (error) return <p className="wr-note is-error" role="alert">{error}</p>;
  if (!team) return <p className="wr-muted">{loading ? 'Loading your team…' : ''}</p>;
  if (team.rows.length === 0) return <p className="wr-empty-big">No one reports to you yet. Ask an admin to set “Reports to” on your team’s accounts.</p>;

  return (
    <div className="wr-team">
      <div className="wr-tiles is-filter" role="group" aria-label="Show">
        {tilesFor(team.counts, team.rows).map((t) => (
          <button type="button" key={t.id} className={`wr-tile is-btn${tile === t.id ? ' is-on' : ''}${t.id === 'overdue' && t.count ? ' is-bad' : ''}`} aria-pressed={tile === t.id} onClick={() => setTile(t.id)}>
            <b>{t.count}</b><span>{t.label}</span>
          </button>
        ))}
      </div>
      <p className="wr-muted">{team.counts.read} of {team.counts.sent + team.counts.late} sent reports read by their manager.</p>
      <DashboardSearch value={typed} onChange={setTyped} label="Search the team" placeholder="Search name or branch" />
      {rows.length === 0 ? <p className="wr-empty-big">No one matches.</p> : isPhone ? (
        <ul className="wr-cards">
          {shown.map((r) => (
            <li key={r.userId} className="wr-rowcard">
              <div><b>{r.name}</b><span className="wr-muted"> · {r.branch || 'No branch'}</span></div>
              <span className={`wr-pill is-${standingTone(r.standing)}`}>{STANDING_LABEL[r.standing]}</span>
              <div className="wr-muted">{r.sentAt ? `Sent ${when(r.sentAt)}${r.read ? ' · Read' : ' · Not read'}` : 'Not sent'}</div>
              {r.reportId && r.sentAt && <button type="button" className="wr-btn" onClick={() => onOpen(r)}>Open report</button>}
            </li>
          ))}
        </ul>
      ) : (
        <table className="wr-table">
          <thead><tr><th>Name</th><th>Branch</th><th>Reports to</th><th>Status</th><th>Sent</th><th>Read</th><th /></tr></thead>
          <tbody>
            {shown.map((r) => (
              <tr key={r.userId}>
                <td><b>{r.name}</b></td><td>{r.branch || '—'}</td><td>{r.reportsTo || '—'}</td>
                <td><span className={`wr-pill is-${standingTone(r.standing)}`}>{STANDING_LABEL[r.standing]}</span></td>
                <td>{when(r.sentAt)}</td><td>{r.sentAt ? (r.read ? 'Read' : 'Not yet') : '—'}</td>
                <td>{r.reportId && r.sentAt ? <button type="button" className="wr-btn" onClick={() => onOpen(r)}>Open</button> : null}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <Pagination currentPage={pager.currentPage} totalPages={pages} onPageChange={pager.setCurrentPage} rowsPerPage={pager.rowsPerPage} onRowsPerPageChange={pager.setRowsPerPage} totalCount={rows.length} />
    </div>
  );
}
