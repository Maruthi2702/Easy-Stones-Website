import { useState } from 'react';
import type { CustomerChip } from './weeklyReportView';

const SHOWN = 8;

/**
 * A short list of customers under a section ("Customers visited", "Customers to visit next week"): a gold dot when the report says
 * something about them, grey when it doesn't, red when they are overdue. Long lists fold into "+N more".
 */
export default function CustomerChips({ title, aside, chips }: { title: string; aside: string; chips: CustomerChip[] }) {
  const [all, setAll] = useState(false);
  if (!chips.length) return null;
  const shown = all ? chips : chips.slice(0, SHOWN);
  return (
    <div className="wr-cust" aria-label={title}>
      <div className="wr-cust-head">
        <b>{title} · {chips.length}</b>
        <span className="wr-muted">{aside}</span>
        <span className="wr-legend" aria-hidden="true"><i className="wr-dot" /> in this report <i className="wr-dot is-off" /> not mentioned</span>
      </div>
      <ul className="wr-cust-list">
        {shown.map((c) => (
          <li key={c.customerId} className={`wr-cust-chip${c.mentioned ? '' : ' is-off'}`}>
            <i className={`wr-dot${c.mentioned ? '' : ' is-off'}${c.overdue ? ' is-bad' : ''}`} aria-hidden="true" />
            {c.name}
            <small className={c.overdue ? 'is-bad' : ''}>{c.note}</small>
            <span className="wr-vh">{c.mentioned ? ', in this report' : ', not mentioned in this report'}</span>
          </li>
        ))}
        {!all && chips.length > SHOWN && <li><button type="button" className="wr-cust-chip is-more" onClick={() => setAll(true)}>+{chips.length - SHOWN} more</button></li>}
      </ul>
    </div>
  );
}
