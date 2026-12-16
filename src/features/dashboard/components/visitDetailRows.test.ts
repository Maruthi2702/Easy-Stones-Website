import { describe, it, expect } from 'vitest';
import { visitDetailRows } from './visitDetailRows';

describe('visitDetailRows', () => {
  it('lists outcome, follow up and next steps in the form order, skipping blanks', () => {
    const rows = visitDetailRows({ purpose: 'Sales Visit', outcome: 'Liked Calacatta', followUp: 'Send samples', followUpDate: '2026-11-12', nextAction: 'Quote' });
    expect(rows.map((r) => [r.label, r.value])).toEqual([
      ['Outcome', 'Liked Calacatta'], ['Follow up', 'Send samples'], ['Follow-up date', 'Nov 12, 2026'], ['Next steps', 'Quote']
    ]);
  });

  it('shows a Quick Note without outcome / follow-up text', () => {
    const rows = visitDetailRows({ purpose: 'Quick Note', outcome: 'x', followUp: 'y' });
    expect(rows).toEqual([]);
  });

  it('never lists the old Manager / HQ boxes — comments are their own thread', () => {
    const rows = visitDetailRows({ purpose: 'Sales Visit', managerComment: 'old', headquartersComment: 'older' });
    expect(rows).toEqual([]);
  });
});
