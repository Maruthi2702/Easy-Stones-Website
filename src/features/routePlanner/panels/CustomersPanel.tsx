import { useEffect, useMemo, useState } from 'react';
import { Search, Users, X } from 'lucide-react';
import { nameOf, real, visitRecency } from '../helpers';
import { dueLabel } from '../dueVisits';
import { CUSTOMER_PAGE, SORT_LABELS, listCustomers, milesFrom, milesLabel } from '../customerList';
import type { CustomerSort } from '../customerList';
import type { LatLng, Pin } from '../types';
import SheetHandle from './SheetHandle';
import './CustomersPanel.css';

/**
 * "Customers" — a searchable directory of every customer on the map (name,
 * city, sales rep), reached from RunDrawer's Users icon. Unlike Tools'
 * "Selected customers" list (a lens on the current selection) or Schedule's
 * calendar (a lens on booked visits), this is a lens on the full `pins`
 * RoutePlannerV2 already loaded for the map — nothing here is filtered by
 * whatever Filter/Tools currently has active, since this is meant to find
 * *any* customer, including ones hidden by the map's own filters.
 *
 * Sorting/matching is searchCustomerPins (helpers.ts) — kept pure and
 * tested there rather than inlined, same reasoning as every other
 * pure/testable bit in this tree (see CLAUDE.md).
 */
export type CustomersPanelProps = {
    onClose: () => void;
    pins: Pin[];
    onSelectCustomer: (pin: Pin) => void;
    /** Where the rep is (or last was), for Nearest and the distance on each row; null when unknown. */
    from?: LatLng | null;
};

const CustomersPanel = ({ onClose, pins, onSelectCustomer, from = null }: CustomersPanelProps) => {
    // On a phone the panel is a bottom sheet: focusing the search on open would raise the keyboard over it, and the first tap on anything else would only dismiss the keyboard.
    const onPhoneSheet = typeof window !== 'undefined' && !!window.matchMedia?.('(max-width: 720px)').matches;
    const [query, setQuery] = useState('');
    const [sort, setSort] = useState<CustomerSort>('name');
    // A few thousand customers would be a few thousand rows drawn on every keystroke:
    // show a page, and add more on request.
    const [shown, setShown] = useState(CUSTOMER_PAGE);
    useEffect(() => { setShown(CUSTOMER_PAGE); }, [query, sort]);
    const results = useMemo(() => listCustomers(pins, query, sort, from), [pins, query, sort, from]);
    // Due first only means something when the Visit schedule has said who is due.
    const hasDue = pins.some(p => p.due);
    const sorts = (['name', 'nearest', 'longest', 'due'] as CustomerSort[]).filter(key => (key !== 'nearest' || from) && (key !== 'due' || hasDue));
    // A rep who loses the position while on Nearest goes back to A–Z, not to an unexplained order.
    useEffect(() => { if ((sort === 'nearest' && !from) || (sort === 'due' && !hasDue)) setSort('name'); }, [sort, from, hasDue]);

    return (
        <div className="rpv2-panel" data-dialog="customers" data-sheet>
            <SheetHandle onClose={onClose} />
            <div className="rpv2-panel-head">
                <div className="rpv2-panel-head-top">
                    <Users size={16} />
                    <span className="rpv2-panel-head-title">Customers</span>
                    <button type="button" className="rpv2-panel-close" onClick={onClose} aria-label="Close">
                        <X size={18} />
                    </button>
                </div>

                <div className="rpv2-customers-search-row">
                    <Search size={14} className="rpv2-customers-search-icon" aria-hidden="true" />
                    <input
                        type="text"
                        className="rpv2-customers-search-input no-capitalize"
                        placeholder="Search by name, city, or sales rep"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        autoFocus={!onPhoneSheet}
                        aria-label="Search customers by name, city, or sales rep"
                    />
                    {query && (
                        <button
                            type="button"
                            className="rpv2-customers-search-clear"
                            onClick={() => setQuery('')}
                            aria-label="Clear search text"
                        >
                            <X size={13} />
                        </button>
                    )}
                </div>
            </div>

            <div className="rpv2-customers-sort" role="group" aria-label="Sort customers">
                {sorts.map(key => (
                    <button key={key} type="button" className={sort === key ? 'is-on' : ''} aria-pressed={sort === key} onClick={() => setSort(key)}>
                        {SORT_LABELS[key]}
                    </button>
                ))}
                <span className="rpv2-customers-count">{results.length} customer{results.length === 1 ? '' : 's'}</span>
            </div>

            <div className="rpv2-panel-list rpv2-customers-list">
                {results.length === 0 && (
                    <p className="rpv2-panel-list-empty">
                        {query ? `No customers match "${query}".` : 'No customers to show.'}
                    </p>
                )}
                {results.slice(0, shown).map(pin => {
                    const miles = milesFrom(pin, from);
                    const visit = visitRecency(pin.lastVisitAt).label;
                    const due = dueLabel(pin.due);
                    return (
                    <div key={pin._id} className="rpv2-panel-list-row">
                        <div
                            className="rpv2-panel-list-body"
                            role="button"
                            tabIndex={0}
                            onClick={() => onSelectCustomer(pin)}
                            onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onSelectCustomer(pin); } }}
                        >
                            <span className="rpv2-panel-list-name">{nameOf(pin)}</span>
                            <span className="rpv2-panel-list-meta">
                                {[real(pin.city), real(pin.salesRepName), visit].filter(Boolean).join(' · ')}
                            </span>
                        </div>
                        {pin.due && pin.due.status !== 'done' && <span className={`rpv2-customers-due is-${pin.due.status}`}>{due}</span>}
                        {miles !== null && <span className="rpv2-customers-miles">{milesLabel(miles)}</span>}
                    </div>
                    );
                })}
                {results.length > shown && (
                    <button type="button" className="rpv2-customers-more" onClick={() => setShown(n => n + CUSTOMER_PAGE)}>
                        Show {Math.min(CUSTOMER_PAGE, results.length - shown)} more ({results.length - shown} not shown)
                    </button>
                )}
            </div>
        </div>
    );
};

export default CustomersPanel;
