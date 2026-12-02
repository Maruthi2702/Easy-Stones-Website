import { useMemo, useState } from 'react';
import type { KeyboardEvent } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, Eye, Phone, Search, Unlink, Users, X } from 'lucide-react';
import Pagination from '../../../components/shared/Pagination';
import RowMenu from '../../../components/shared/RowMenu';
import type { RowMenuItem } from '../../../components/shared/RowMenu';
import { pageCount, usePagination } from '../../../components/shared/paginationConfig';
import { TYPE_OPTIONS } from '../../../utils/customerForm';
import { companyOf } from '../../../utils/customerList';
import { formatDate, formatForDateInput } from '../../../utils/dateUtils';
import { telHref } from '../list/uiHelpers';
import { buildNetwork, pageGroups } from './networkRules';
import type { GroupKey, NetworkRow, SortKey } from './networkRules';
import { TabEmpty } from './TabStates';
import UnlinkPartnerDialog from './UnlinkPartnerDialog';
import type { Loose } from '../../../types/records';
import './CustomerProfile.css';
import './NetworkTab.css';

export type NetworkTabProps = {
    customer: Loose;
    onOpenCustomer: (partner: Loose) => void;
    onUnlink: (partnerId: string, partnerName: string) => void;
    onLinkPartner: () => void;
};

type Sort = { key: SortKey; dir: 1 | -1 };

const typeLabel = (type: string) => TYPE_OPTIONS.find((o) => o.value === type)?.label ?? type;

function SortHead({ area, label, active, dir, onClick }: { area: string; label: string; active: boolean; dir: 1 | -1; onClick: () => void }) {
    const Arrow = dir === 1 ? ArrowUp : ArrowDown;
    return (
        <button type="button" className={`nw-sh nw-a-${area}${active ? ' on' : ''}`} onClick={onClick} aria-label={`Sort by ${label.toLowerCase()}`}>
            {label}{active && <Arrow size={13} aria-hidden="true" />}
        </button>
    );
}

function PartnerRow({ row, onOpen, onUnlink }: { row: NetworkRow; onOpen: () => void; onUnlink: () => void }) {
    const { partner, age, status } = row;
    const date = partner.lastVisitDate ? formatDate(partner.lastVisitDate, { month: 'short', day: 'numeric', year: 'numeric' }) : '';
    const items: RowMenuItem[] = [
        { key: 'view', label: 'View profile', icon: Eye, onClick: onOpen },
        { key: 'unlink', label: 'Unlink partner…', icon: Unlink, danger: true, divider: true, onClick: onUnlink }
    ];
    // The whole row opens the profile; the phone link, the name and the ⋯ keep their own taps.
    const open = (e: { target: EventTarget }) => { if (!(e.target as HTMLElement).closest('a, button')) onOpen(); };
    return (
        <li className="nw-row" onClick={open}>
            <div className="nw-a-partner nw-partner">
                <span className="nw-av" aria-hidden="true">{row.initial}</span>
                <button type="button" className="nw-name" title={row.name} onClick={onOpen}>{row.name}</button>
            </div>
            <div className="nw-a-status nw-status">
                <span className={`cl-sd${status.closed ? ' closed' : ''}`}><i className={`cl-dot ${status.tone}`} aria-hidden="true" />{status.short}</span>
                {/* A type with no section of its own (Other) is named here, beside the status, so the name keeps its room. */}
                {row.group === 'other' && row.type && <span className="nw-type">{typeLabel(row.type)}</span>}
            </div>
            {/* "Laura Cartwright/German" may break after the slash on a narrow phone, not in the middle of a name. */}
            <div className="nw-a-contact nw-contact" title={row.contact}>{row.contact ? row.contact.replace(/\//g, '/\u200b') : <span className="nw-none">No contact</span>}</div>
            <div className="nw-a-phone">
                {row.phone
                    ? <a className="nw-tel" href={telHref(partner.phone)} aria-label={`Call ${row.contact || row.name} on ${row.phone}`}><Phone size={14} aria-hidden="true" />{row.phone}</a>
                    : <span className="nw-none">No phone</span>}
            </div>
            <div className="nw-a-last" title={date}>
                <span className={`nw-ago ${age.tone}`}>{age.label}</span>
                {date && <span className="nw-date">{date}</span>}
            </div>
            <div className="nw-a-menu" onClick={(e) => e.stopPropagation()} onKeyDown={(e: KeyboardEvent) => e.stopPropagation()}>
                <RowMenu label={`Actions for ${row.name}`} items={items} />
            </div>
        </li>
    );
}

/**
 * Customer profile → Network: the fabricators, designers, builders and other
 * businesses linked to this customer, in a table with a section per type
 * (design B of the claude.ai artifact "Network Tab Redesign", owner's pick
 * 2026-12-01; the rules are networkRules.ts). Search, a "Needs a visit" filter
 * (not visited in 45 days, or never), sortable columns, collapsible sections and
 * the shared pager. The layout follows the tab's own width, not the screen's
 * (container queries in NetworkTab.css): the full table, two lines per partner
 * on a tablet, a card per partner on a phone. Unlink asks first. The Link
 * partner button is the header's; the empty tab holds its own.
 */
export default function NetworkTab({ customer, onOpenCustomer, onUnlink, onLinkPartner }: NetworkTabProps) {
    const partners: Loose[] = customer.associatedCustomers || [];
    const [query, setQuery] = useState('');
    const [needsVisitOnly, setNeedsVisitOnly] = useState(false);
    const [sort, setSort] = useState<Sort>({ key: 'name', dir: 1 });
    const [closed, setClosed] = useState<Partial<Record<GroupKey, boolean>>>({});
    const [unlinking, setUnlinking] = useState<Loose | null>(null);
    const paging = usePagination();
    const today = formatForDateInput(new Date());
    const net = useMemo(
        () => buildNetwork(partners, today, { query, needsVisitOnly, sortKey: sort.key, dir: sort.dir }),
        [partners, today, query, needsVisitOnly, sort]
    );

    if (partners.length === 0) {
        return (
            <TabEmpty
                icon={<Users size={28} aria-hidden="true" />}
                title="No partners linked yet"
                text="Link the designers and builders this customer works with."
                actionLabel="Link partner"
                onAction={onLinkPartner}
            />
        );
    }

    const totalPages = pageCount(net.matching, paging.rowsPerPage);
    const page = Math.min(paging.currentPage, totalPages);
    const first = (page - 1) * paging.rowsPerPage;
    const shown = pageGroups(net.groups, first, paging.rowsPerPage);
    const sizeOf = (key: GroupKey) => net.groups.find((g) => g.key === key);
    const allClosed = net.groups.length > 0 && net.groups.every((g) => closed[g.key]);
    const filtered = Boolean(query.trim()) || needsVisitOnly;

    const sortBy = (key: SortKey) => {
        // A new column starts as "A–Z" / "longest since the visit"; the same column again reverses it.
        setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : 1 }));
        paging.resetPage();
    };
    const onToggleNeeds = () => { setNeedsVisitOnly((v) => !v); paging.resetPage(); };
    const customerName = companyOf(customer);

    return (
        <div className="cl cp nw">
            <div className="nw-bar">
                <label className="nw-search">
                    <Search size={18} aria-hidden="true" />
                    <input
                        className="no-capitalize" type="text" inputMode="search" autoComplete="off" spellCheck={false}
                        aria-label="Search partners" placeholder="Search partner, contact or phone"
                        value={query} onChange={(e) => { setQuery(e.target.value); paging.resetPage(); }}
                    />
                    {query && <button type="button" className="nw-clear" aria-label="Clear search" onClick={() => { setQuery(''); paging.resetPage(); }}><X size={16} aria-hidden="true" /></button>}
                </label>
                <div className="nw-chips" role="group" aria-label="Show">
                    <button type="button" className="nw-chip" aria-pressed={!needsVisitOnly} onClick={() => needsVisitOnly && onToggleNeeds()}>All <b>{net.total}</b></button>
                    <button type="button" className="nw-chip warn" aria-pressed={needsVisitOnly} onClick={() => !needsVisitOnly && onToggleNeeds()}>Needs a visit <b>{net.needsVisitTotal}</b></button>
                </div>
                <div className="nw-bar-end">
                    <button type="button" className="nw-link nw-sortbtn" onClick={() => sortBy(sort.key === 'name' ? 'visit' : 'name')}>
                        Sort: {sort.key === 'name' ? 'Name' : 'Last visit'}
                    </button>
                    {net.groups.length > 0 && (
                        <button type="button" className="nw-link" onClick={() => setClosed(allClosed ? {} : Object.fromEntries(net.groups.map((g) => [g.key, true])))}>
                            {allClosed ? 'Expand all' : 'Collapse all'}
                        </button>
                    )}
                </div>
            </div>

            {net.groups.length === 0 ? (
                <div className="nw-empty" role="status">
                    <p>{filtered ? 'No partners match.' : 'No partners linked yet.'}</p>
                    {filtered && <button type="button" className="cl-btn" onClick={() => { setQuery(''); setNeedsVisitOnly(false); paging.resetPage(); }}>Clear filters</button>}
                </div>
            ) : (
                <div className="nw-list">
                    <div className="nw-cols">
                        <SortHead area="partner" label="Partner" active={sort.key === 'name'} dir={sort.dir} onClick={() => sortBy('name')} />
                        <span className="nw-col nw-a-status">Status</span>
                        <span className="nw-col nw-a-contact">Contact</span>
                        <span className="nw-col nw-a-phone">Phone</span>
                        <SortHead area="last" label="Last visit" active={sort.key === 'visit'} dir={sort.dir} onClick={() => sortBy('visit')} />
                        <span className="nw-a-menu" />
                    </div>
                    {shown.map((g) => {
                        const total = sizeOf(g.key)!;
                        const open = !closed[g.key];
                        return (
                            <section key={g.key} className="nw-group" aria-label={g.label}>
                                <h3 className="nw-gh">
                                    <button type="button" className="nw-gbtn" aria-expanded={open} onClick={() => setClosed((c) => ({ ...c, [g.key]: open }))}>
                                        <ChevronDown size={16} className={`nw-chev${open ? '' : ' shut'}`} aria-hidden="true" />
                                        {/* The spaces are for screen readers ("Builders 2"); the flex row ignores them. */}
                                        <span className="nw-gname">{g.label}</span>{' '}
                                        <span className="nw-gcount">{total.rows.length}</span>{' '}
                                        {total.needsVisit > 0 && <span className="nw-gstale">{total.needsVisit} need{total.needsVisit === 1 ? 's' : ''} a visit</span>}
                                    </button>
                                </h3>
                                {open && (
                                    <ul className="nw-rows" role="list">
                                        {g.rows.map((row) => (
                                            <PartnerRow key={row.id} row={row} onOpen={() => onOpenCustomer(row.partner)} onUnlink={() => setUnlinking(row.partner)} />
                                        ))}
                                    </ul>
                                )}
                            </section>
                        );
                    })}
                </div>
            )}

            {net.matching > paging.rowsPerPage && (
                <Pagination
                    currentPage={page} totalPages={totalPages} onPageChange={paging.setCurrentPage}
                    rowsPerPage={paging.rowsPerPage} onRowsPerPageChange={paging.setRowsPerPage} totalCount={net.matching}
                />
            )}

            {unlinking && (
                <UnlinkPartnerDialog
                    partnerName={companyOf(unlinking)}
                    customerName={customerName}
                    onKeep={() => setUnlinking(null)}
                    onUnlink={() => { const p = unlinking; setUnlinking(null); onUnlink(p._id, companyOf(p)); }}
                />
            )}
        </div>
    );
}
