import { Plus } from 'lucide-react';
import type { Facts, SectionId, Sections } from '../../utils/weeklyReport';
import { SECTIONS } from '../../utils/weeklyReport';
import { unmentionedCustomers } from '../../utils/weeklyReportPoints';
import PointRow from './PointRow';
import CustomerChips from './CustomerChips';
import { nextWeekCustomers, visitedCustomers } from './weeklyReportView';
import type { useWeeklyReport } from './useWeeklyReport';

type Edits = Pick<ReturnType<typeof useWeeklyReport>, 'edit' | 'add' | 'remove' | 'keep'>;

const EMPTY: Record<SectionId, string> = {
  accomplished: 'Nothing here yet. Add a point, or use “Refresh from my log”.',
  plan: 'Nothing planned yet. Add where you are going next week.',
  activities: 'No customer updates yet.',
  issues: 'No issues. Add one if something held you up.',
  ideas: 'No suggestions this week.'
};
const HOLD: Record<SectionId, string> = {
  accomplished: 'What got done this week', plan: 'Next week: who and where', activities: 'Customer, what happened, what’s next', issues: 'What went wrong, and what would fix it', ideas: 'An idea to try'
};

/** "2 points", "1 customer", "2 of 3 sent" (ideas): the count at the head of each card. */
function countLabel(id: SectionId, list: { text: string; kept?: boolean }[]): string {
  const n = list.length;
  if (id === 'ideas') return n ? `${list.filter((p) => p.kept).length} of ${n} sent` : '';
  if (!n) return '';
  return id === 'activities' ? `${n} customer${n === 1 ? '' : 's'}` : `${n} point${n === 1 ? '' : 's'}`;
}

/** The five numbered sections, in Sree's order. Ideas sit in a dashed box and only the ones kept are sent. */
export default function SectionCards({ sections, facts, readOnly, edits }: { sections: Sections; facts: Facts | null; readOnly: boolean; edits: Edits }) {
  const nameOf = (id?: string) => (id && facts?.customers[id]?.name) || '';
  const missing = facts && !readOnly ? unmentionedCustomers(sections, facts) : [];
  return (
    <div className="wr-sections">
      {SECTIONS.map((s, i) => {
        const list = sections[s.id];
        const idea = s.id === 'ideas';
        if (readOnly && !list.length) return null;
        return (
          <section key={s.id} className={`wr-card${idea ? ' is-ideas' : ''}`} aria-labelledby={`wr-h-${s.id}`}>
            <header className="wr-card-head">
              <h2 id={`wr-h-${s.id}`}><span className="wr-num">{i + 1}</span> {s.title}</h2>
              <span className="wr-count">{countLabel(s.id, list)}</span>
              <p>{s.hint}</p>
            </header>
            {list.length === 0 && <p className="wr-empty">{readOnly ? '' : EMPTY[s.id]}</p>}
            <ul className="wr-points">
              {list.map((p) => (
                <PointRow key={p.id} point={p} facts={facts} customerName={s.id === 'activities' ? nameOf(p.customerId) : ''} readOnly={readOnly}
                  placeholder={HOLD[s.id]} idea={idea} onKeep={(kept) => edits.keep(p.id, kept)}
                  onChange={(text) => edits.edit(s.id, p.id, text)} onRemove={() => edits.remove(s.id, p.id)} />
              ))}
            </ul>
            {s.id === 'accomplished' && facts && <CustomerChips title="Customers visited" aside={`${facts.numbers.visitsTotal} visit${facts.numbers.visitsTotal === 1 ? '' : 's'}`} chips={visitedCustomers(facts, sections)} />}
            {s.id === 'plan' && facts && <CustomerChips title="Customers to visit next week" aside="booked and overdue" chips={nextWeekCustomers(facts, sections)} />}
            {s.id === 'activities' && missing.length > 0 && (
              <div className="wr-missing"><span>Not mentioned yet:</span>
                {missing.map((m) => (
                  <button type="button" key={m.customerId} className="wr-chip is-add" onClick={() => edits.add('activities', m.point.text, { refs: m.point.refs, customerId: m.customerId, origin: 'facts' })}><Plus size={12} aria-hidden="true" /> {m.name}</button>
                ))}
              </div>
            )}
            {!readOnly && <button type="button" className="wr-add" onClick={() => edits.add(s.id, '', idea ? { kept: true } : {})}><Plus size={15} aria-hidden="true" /> {idea ? 'Add an idea' : 'Add a point'}</button>}
          </section>
        );
      })}
    </div>
  );
}
