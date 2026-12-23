// @vitest-environment jsdom
// The planner's title opens the calendar: a day picked in the Day / Week view,
// or a month in the Month view, reaches the planner as a local-midnight Date.
// A month picked from the 31st lands on that month's last day, never the month
// after (calendarDates' withMonth). The calendar itself is a stand-in here.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, fireEvent, cleanup } from '@testing-library/react';

vi.mock('../../../components/shared/calendar/Calendar', () => ({
    DatePicker: ({ onChange, value }: { onChange: (v: string) => void; value: string }) => (
        <span data-value={value}>
            <button type="button" onClick={() => onChange('2026-12-25')}>pick day</button>
            <button type="button" onClick={() => onChange('')}>clear day</button>
        </span>
    ),
    MonthPicker: ({ onChange, value }: { onChange: (v: string) => void; value: string }) => (
        <span data-value={value}>
            <button type="button" onClick={() => onChange('2027-02')}>pick month</button>
            <button type="button" onClick={() => onChange('')}>clear month</button>
        </span>
    )
}));

const { default: PlannerToolbar } = await import('./PlannerToolbar');
const { dayKey } = await import('../salesPlanner');

afterEach(cleanup);

function toolbar(viewMode: 'day' | 'week' | 'month', currentDate: Date) {
    const onDate = vi.fn();
    const utils = render(
        <PlannerToolbar
            viewMode={viewMode} currentDate={currentDate} titleLabel="title" todayCount={null} edgeDir={0}
            dayLabel={null} dayCount={0} isCurrent={false} navHoverProps={() => ({ onDragOver: () => {}, onDragLeave: () => {} })}
            onPrev={vi.fn()} onNext={vi.fn()} onToday={vi.fn()} onViewMode={vi.fn()} onDate={onDate}
        />
    );
    return { ...utils, onDate };
}

describe('PlannerToolbar — jumping by the title', () => {
    it('a day picked goes to that day at local midnight', () => {
        const { getByText, onDate } = toolbar('day', new Date(2026, 9, 31));
        fireEvent.click(getByText('pick day'));
        const d = onDate.mock.calls[0][0] as Date;
        expect(dayKey(d)).toBe('2026-12-25');
        expect([d.getHours(), d.getMinutes()]).toEqual([0, 0]);
    });

    it('a month picked from the 31st keeps the day where it can, clamped to the month', () => {
        const { getByText, onDate } = toolbar('month', new Date(2026, 9, 31));
        fireEvent.click(getByText('pick month'));
        expect(dayKey(onDate.mock.calls[0][0] as Date)).toBe('2027-02-28');
    });

    it('a cleared picker goes nowhere', () => {
        const day = toolbar('week', new Date(2026, 9, 31));
        fireEvent.click(day.getByText('clear day'));
        expect(day.onDate).not.toHaveBeenCalled();
        cleanup();
        const month = toolbar('month', new Date(2026, 9, 31));
        fireEvent.click(month.getByText('clear month'));
        expect(month.onDate).not.toHaveBeenCalled();
    });
});
