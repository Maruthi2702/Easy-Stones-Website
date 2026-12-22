import { numbersLine, salesLine, dayName } from '../../utils/weeklyReportPoints';
import type { Facts } from '../../utils/weeklyReport';

/** "By the numbers": counted by code from the log, never written by the AI. Shown above the five sections so the rep can check the draft against it. */
export default function FactsStrip({ facts }: { facts: Facts }) {
  const n = facts.numbers;
  const tiles: [string, number][] = [['Visits', n.visitsTotal], ['Customers seen', n.customersSeen], ['New customers', n.newCustomers], ['Displays placed', n.displaysPlaced], ['Binders placed', n.bindersPlaced], ['Follow-ups closed', n.followUpsClosed]];
  return (
    <section className="wr-facts" aria-label="Your week in numbers">
      <div className="wr-tiles">
        {tiles.map(([label, count]) => (
          <div className="wr-tile" key={label}><b>{count}</b><span>{label}</span></div>
        ))}
      </div>
      <p className="wr-numbers">{numbersLine(n)}</p>
      {facts.sales && <p className="wr-sales">{salesLine(facts.sales)}</p>}
      {facts.timeOff.length > 0 && (
        <p className="wr-off">Time off, left out of the counts: {facts.timeOff.map(dayName).join(', ')}{facts.onLeave ? ' — you were off all week.' : '.'}</p>
      )}
      {Object.values(facts.omitted).some(Boolean) && <p className="wr-off">A very busy week: some lines were left out of the draft’s source list, but the counts above are complete.</p>}
    </section>
  );
}
