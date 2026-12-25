import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus, X, MoreHorizontal, SlidersHorizontal, Users as UsersIcon, Network, Eye, Edit2, Key, UserCheck, UserX, Trash2, Mail } from 'lucide-react';
import Pagination from '../../../components/shared/Pagination';
import { usePagination } from '../../../components/shared/paginationConfig';
import { prettifyUsername } from '../../../utils/textUtils';
import { homeLocationOf } from '../../../utils/locationFilter';
import { lockedUntilTime } from '../../../utils/userForm';
import { onlineStatusOf } from '../../../utils/userPresence';
import { LocationTag, RepBadge } from '../../customers/list/parts';
import { LETTERS } from '../../customers/list/listOptions';
import { anchoredMenuStyle, copyText, useDismiss } from '../../customers/list/uiHelpers';
import { roleDisplayName } from './usersList';
import { FLAG_ORDER, FLAG_WORDS, namesById, reportsToName } from './peopleFlags';
import type { CSSProperties, ReactNode } from 'react';
import type { PresenceRow } from '../../../utils/userPresence';
import type { UsersAllow } from '../usersAllow';
import type { RoleRecord, UserRecord } from '../types';
import type { UserActions } from './useUserActions';
import type { PeopleFlags, PersonFlag } from './peopleFlags';
import '../../customers/list/PartnersSheet.css';
import '../../customers/list/CustomerList.css';

const nameOf = (u: UserRecord) => String(u.displayName || '').trim() || prettifyUsername(u.username);
const initials = (u: UserRecord) => nameOf(u).split(/\s+/).map((w) => w[0]).join('').slice(0, 2).toUpperCase();
const ONLINE_CHOICES = [
    { value: 'active', label: 'Online now', dot: 'on' },
    { value: 'idle', label: 'Idle', dot: 'try' },
    { value: 'offline', label: 'Away', dot: 'closed' },
    { value: 'never', label: 'Never signed in', dot: 'closed' },
    { value: 'inactive', label: 'Deactivated', dot: 'closed' }
];

export type PeopleListProps = {
    users: UserRecord[];
    roles: RoleRecord[];
    locations: string[];
    live: Map<string, PresenceRow>;
    actions: UserActions;
    allow: UsersAllow;
    teamMode: boolean;
    flags?: PeopleFlags;
    view: 'people' | 'chart';
    onView: (view: 'people' | 'chart') => void;
    onOpenPerson?: (user: UserRecord, list: UserRecord[]) => void;
    openId?: string | null;
    sidebarToggle?: ReactNode;
    /** The Org chart, drawn under the same header and tabs. */
    chart?: ReactNode;
};

/** One row's ⋯ menu, pinned beside its button (the table clips), as on the Customers list. */
function RowMenu({ user, items }: { user: UserRecord; items: { key: string; label: string; icon: typeof Eye; danger?: boolean; divider?: boolean; onClick: () => void }[] }) {
    const [open, setOpen] = useState(false);
    const [pos, setPos] = useState<CSSProperties | undefined>();
    const ref = useRef<HTMLDivElement>(null);
    useDismiss(open, setOpen, ref, { closeOnScroll: true });
    if (!items.length) return null;
    return (
        <div className="cl-rowmenu" ref={ref} onClick={(e) => e.stopPropagation()}>
            <button type="button" className="cl-ib" aria-label={`Actions for ${nameOf(user)}`} aria-haspopup="menu" aria-expanded={open}
                onClick={(e) => { setPos(anchoredMenuStyle(e.currentTarget, { align: 'right', estHeight: 200 })); setOpen((o) => !o); }}>
                <MoreHorizontal size={18} />
            </button>
            {open && (
                <div className="cl-pop right" role="menu" style={{ minWidth: 200, ...pos }}>
                    {items.map((it) => (
                        <React.Fragment key={it.key}>
                            {it.divider && <div className="cl-pop-sep" />}
                            <button type="button" role="menuitem" className={`cl-opt${it.danger ? ' danger' : ''}`} onClick={() => { setOpen(false); it.onClick(); }}>
                                <it.icon size={16} aria-hidden="true" />{it.label}
                            </button>
                        </React.Fragment>
                    ))}
                </div>
            )}
        </div>
    );
}

/**
 * Users, in the Customers list's look (owner, 2026-12-25): one header row (title, count, search, ⋯, Add user), the
 * People | Org chart tabs with the filters beside them, a table on desktop and a card per person on a phone, the shared
 * pager, and a row opens the person's panel.
 */
export default function PeopleList(p: PeopleListProps) {
    const { users, roles, locations, live, actions, allow, teamMode, flags, view } = p;
    const [search, setSearch] = useState('');
    const [roleF, setRoleF] = useState<string[]>([]);
    const [locF, setLocF] = useState<string[]>([]);
    const [onlineF, setOnlineF] = useState<string[]>([]);
    const [flagF, setFlagF] = useState<string[]>([]);
    const [moreOpen, setMoreOpen] = useState(false);
    const [filtersOpen, setFiltersOpen] = useState(false);
    const filtersRef = useRef<HTMLDivElement>(null);
    const [notice, setNotice] = useState('');
    const [letter, setLetter] = useState('');
    const [selected, setSelected] = useState<Set<string>>(new Set());
    const moreRef = useRef<HTMLDivElement>(null);
    const searchRef = useRef<HTMLInputElement>(null);
    useDismiss(moreOpen, setMoreOpen, moreRef);
    useDismiss(filtersOpen, setFiltersOpen, filtersRef);
    const pg = usePagination();
    const names = useMemo(() => namesById(users), [users]);

    // "/" jumps to the search box, as on Customers.
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            const t = e.target as HTMLElement;
            if (e.key === '/' && !/input|textarea|select/i.test(t.tagName) && !t.isContentEditable) { e.preventDefault(); searchRef.current?.focus(); }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const stateOf = (u: UserRecord) => (u.isActive === false ? 'inactive' : onlineStatusOf(u, live).kind);
    const filtered = useMemo(() => {
        const q = search.trim().toLowerCase();
        return users.filter((u) => {
            if (q && !`${nameOf(u)} ${u.username} ${u.email || ''} ${roleDisplayName(roles, u.role)}`.toLowerCase().includes(q)) return false;
            if (roleF.length && !roleF.includes(u.role)) return false;
            if (locF.length) {
                const at = [u.location, ...(u.assignedLocations || [])];
                if (!locF.some((l) => at.includes(l) || at.includes('*'))) return false;
            }
            if (onlineF.length && !onlineF.includes(stateOf(u))) return false;
            if (flagF.length && !(flags?.byId.get(String(u._id)) || []).some((f) => flagF.includes(f))) return false;
            if (letter) {
                const first = nameOf(u).charAt(0).toUpperCase();
                if (letter === '#' ? /[A-Z]/.test(first) : first !== letter) return false;
            }
            return true;
        }).sort((a, b) => nameOf(a).localeCompare(nameOf(b)));
    }, [users, search, roleF, locF, onlineF, flagF, letter, flags, roles, live]); // eslint-disable-line react-hooks/exhaustive-deps

    const { currentPage, setCurrentPage, rowsPerPage, setRowsPerPage, resetPage } = pg;
    const withReset = <T,>(setter: (v: T) => void) => (v: T) => { setter(v); resetPage(); };
    const totalPages = Math.max(1, Math.ceil(filtered.length / rowsPerPage));
    const page = Math.min(currentPage, totalPages);
    const rows = filtered.slice((page - 1) * rowsPerPage, page * rowsPerPage);
    const filterCount = roleF.length + locF.length + onlineF.length + flagF.length + (letter ? 1 : 0);
    const clearAll = () => { setRoleF([]); setLocF([]); setOnlineF([]); setFlagF([]); setLetter(''); resetPage(); };
    const toggle = (id: string) => setSelected((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
    const allOnPage = rows.length > 0 && rows.every((u) => selected.has(String(u._id)));
    const someOnPage = !allOnPage && rows.some((u) => selected.has(String(u._id)));
    const toggleAll = () => setSelected((prev) => { const n = new Set(prev); rows.forEach((u) => (allOnPage ? n.delete(String(u._id)) : n.add(String(u._id)))); return n; });
    const flash = (text: string) => { setNotice(text); setTimeout(() => setNotice(''), 2500); };
    const copyEmails = async (list: UserRecord[]) => {
        const emails = list.filter((u) => u.isActive !== false && u.email).map((u) => u.email as string);
        flash((await copyText(emails.join(', '))) ? `Copied ${emails.length} ${emails.length === 1 ? 'email' : 'emails'}` : 'Couldn’t copy. Your browser blocked it.');
    };
    const onlineNow = users.filter((u) => live.has(String(u._id))).length;

    const rowMenuItems = (u: UserRecord) => {
        const items: Parameters<typeof RowMenu>[0]['items'] = [];
        if (p.onOpenPerson) items.push({ key: 'open', label: 'View details', icon: Eye, onClick: () => p.onOpenPerson!(u, filtered) });
        if (!teamMode) items.push({ key: 'edit', label: allow.editUser ? 'Edit user' : 'View account', icon: allow.editUser ? Edit2 : Eye, onClick: () => actions.openEditUser(u) });
        if (allow.unlock && lockedUntilTime(u)) items.push({ key: 'unlock', label: 'Unlock account', icon: Key, onClick: () => actions.unlockUser(u) });
        if (allow.deactivate) items.push(u.isActive === false
            ? { key: 'react', label: 'Reactivate', icon: UserCheck, onClick: () => actions.changeUserAccess(u, 'reactivate') }
            : { key: 'deact', label: 'Deactivate', icon: UserX, onClick: () => actions.changeUserAccess(u, 'deactivate') });
        if (allow.deleteUser) items.push({ key: 'del', label: 'Delete…', icon: Trash2, danger: true, divider: true, onClick: () => actions.changeUserAccess(u, 'delete') });
        return items;
    };

    // Every filter lives in one panel behind the filter icon beside ⋯ (owner, 2026-12-25), a section per filter.
    const sections: { key: string; label: string; selected: string[]; set: (v: string[]) => void; options: { value: string; label: string; dot?: string; n?: number }[] }[] = [
        { key: 'role', label: 'Role', selected: roleF, set: setRoleF, options: roles.map((r) => ({ value: r.name, label: r.displayName, n: users.filter((u) => u.role === r.name && u.isActive !== false).length })) },
        { key: 'loc', label: 'Location', selected: locF, set: setLocF, options: locations.map((l) => ({ value: l, label: l })) },
        { key: 'online', label: 'Online', selected: onlineF, set: setOnlineF, options: ONLINE_CHOICES.map((o) => ({ ...o, n: users.filter((u) => stateOf(u) === o.value).length })) },
        ...(flags && FLAG_ORDER.some((f) => flags.counts[f] > 0) ? [{ key: 'flag', label: 'Needs attention', selected: flagF, set: setFlagF, options: FLAG_ORDER.filter((f) => flags.counts[f] > 0).map((f) => ({ value: f, label: FLAG_WORDS[f].row, dot: FLAG_WORDS[f].tone === 'blue' ? 'new' : 'try', n: flags.counts[f] })) }] : [])
    ];
    const setCount = roleF.length + locF.length + onlineF.length + flagF.length;
    const toggleIn = (sec: typeof sections[number], v: string) => { sec.set(sec.selected.includes(v) ? sec.selected.filter((x) => x !== v) : [...sec.selected, v]); resetPage(); };
    const filtersPanel = (
        <div className="cl-rowmenu" ref={filtersRef}>
            <button type="button" className={`cl-ib box users-cl-filter-btn${setCount ? ' set' : ''}`} aria-label={setCount ? `Filters, ${setCount} on` : 'Filters'} aria-haspopup="dialog" aria-expanded={filtersOpen} onClick={() => setFiltersOpen((o) => !o)}>
                <SlidersHorizontal size={17} aria-hidden="true" />
                {setCount > 0 && <span className="users-cl-filter-n">{setCount}</span>}
            </button>
            {filtersOpen && (
                <>
                    <div className="users-cl-sheet-scrim" onClick={() => setFiltersOpen(false)} aria-hidden="true" />
                    <div className="cl-pop right users-cl-filters" role="dialog" aria-label="Filters">
                        <div className="users-cl-filters-head">
                            <b>Filters</b>
                            <span className="cl-muted">{filtered.length} of {users.length}</span>
                            <button type="button" className="cl-ib" aria-label="Close filters" onClick={() => setFiltersOpen(false)}><X size={16} /></button>
                        </div>
                        <div className="users-cl-filters-body">
                            {sections.map((sec) => (
                                <div key={sec.key} className="users-cl-filters-sec">
                                    <div className="cl-pop-grp">{sec.label}{sec.selected.length > 0 && <button type="button" className="users-cl-filters-clear" onClick={() => { sec.set([]); resetPage(); }}>Clear</button>}</div>
                                    {sec.options.map((o) => (
                                        <label key={o.value} className="cl-opt">
                                            <input type="checkbox" checked={sec.selected.includes(o.value)} onChange={() => toggleIn(sec, o.value)} />
                                            {o.dot && <span className={`cl-dot ${o.dot}`} aria-hidden="true" />}
                                            <span>{o.label}</span>
                                            {o.n !== undefined && <span className="n">{o.n}</span>}
                                        </label>
                                    ))}
                                </div>
                            ))}
                        </div>
                        <div className="users-cl-filters-foot">
                            <button type="button" className="cl-btn sm" onClick={clearAll} disabled={!setCount && !letter}>Clear all</button>
                            <button type="button" className="cl-btn gold sm" onClick={() => setFiltersOpen(false)}>Show {filtered.length} {filtered.length === 1 ? 'person' : 'people'}</button>
                        </div>
                    </div>
                </>
            )}
        </div>
    );
    // What is filtered shows as removable chips in the tabs row, so the panel can stay closed.
    const activeChips = (
        <>
            {sections.flatMap((sec) => sec.selected.map((v) => (
                <button key={`${sec.key}-${v}`} type="button" className="cl-dd-btn set" onClick={() => toggleIn(sec, v)} aria-label={`Remove ${sec.label}: ${sec.options.find((o) => o.value === v)?.label ?? v}`}>
                    <span className="k">{sec.label}:</span><span className="lbl">{sec.options.find((o) => o.value === v)?.label ?? v}</span><X size={13} aria-hidden="true" />
                </button>
            )))}
            {letter && <button type="button" className="cl-dd-btn set" onClick={() => { setLetter(''); resetPage(); }} aria-label={`Clear starts-with ${letter}`}>Starts with {letter} <X size={13} aria-hidden="true" /></button>}
            {filterCount > 0 && <button type="button" className="cl-btn sm" style={{ border: 0, background: 'none', color: 'var(--cl-gold-ink)' }} onClick={clearAll}>Clear all</button>}
        </>
    );

    const flagPills = (u: UserRecord) => (flags?.byId.get(String(u._id)) || []).map((f: PersonFlag) => (
        <span key={f} className={`people-flag-pill ${FLAG_WORDS[f].tone}`} title={FLAG_WORDS[f].title}>{FLAG_WORDS[f].row}</span>
    ));
    const online = (u: UserRecord) => {
        const st = onlineStatusOf(u, live);
        const tone = u.isActive === false ? 'closed' : st.kind === 'active' ? 'on' : st.kind === 'idle' ? 'try' : 'closed';
        return <span className={`cl-sd${u.isActive === false ? ' closed' : ''}`} title={st.detail}><span className={`cl-dot ${tone}`} aria-hidden="true" />{u.isActive === false ? 'Deactivated' : st.label}</span>;
    };
    const locs = (u: UserRecord) => {
        const assigned = u.assignedLocations || [];
        if (assigned.includes('*')) return <span className="cl-lvl">All locations</span>;
        const home = homeLocationOf(u);
        const more = assigned.filter((l) => l !== home).length;
        return <>{home ? <LocationTag name={home} /> : <span className="cl-miss">No location</span>}{more > 0 && <span className="cl-plus" title={assigned.join(', ')}>+{more}</span>}</>;
    };
    const open = (u: UserRecord) => p.onOpenPerson?.(u, filtered);

    return (
        <div className="cl users-cl">
            {/* ── Header: title, count, search, ⋯, Add user ── */}
            <div className="cl-hdr">
                {p.sidebarToggle}
                <h2>Users</h2>
                <span className="cl-count" aria-label={`${users.length} people`}>{users.length}</span>
                <span className="cl-grow" />
                <label className="cl-search">
                    <Search size={17} aria-hidden="true" />
                    <input ref={searchRef} type="search" className="no-capitalize" placeholder="Search name, username, email or role" aria-label="Search users"
                        value={search} onChange={(e) => { setSearch(e.target.value); resetPage(); }} />
                    {search
                        ? <button type="button" className="cl-ib" style={{ width: 26, height: 26 }} onClick={() => setSearch('')} aria-label="Clear search"><X size={14} /></button>
                        : <kbd className="cl-kbd cl-hide-narrow">/</kbd>}
                </label>
                {view === 'people' && filtersPanel}
                <div className="cl-rowmenu" ref={moreRef}>
                    <button type="button" className="cl-ib box" aria-label="More actions" aria-haspopup="menu" aria-expanded={moreOpen} onClick={() => setMoreOpen((o) => !o)}>
                        <MoreHorizontal size={18} />
                    </button>
                    {moreOpen && (
                        <div className="cl-pop right" role="menu" style={{ minWidth: 240 }}>
                            <button type="button" role="menuitem" className="cl-opt" onClick={() => { setMoreOpen(false); copyEmails(filtered); }}><Mail size={16} aria-hidden="true" />Copy emails of this list</button>
                            <button type="button" role="menuitem" className="cl-opt" onClick={() => { setMoreOpen(false); setOnlineF(['active']); resetPage(); }}><UsersIcon size={16} aria-hidden="true" />Show who’s online ({onlineNow})</button>
                        </div>
                    )}
                </div>
                {allow.addUser && <button type="button" className="cl-btn gold cl-hide-phone" onClick={actions.openAddUser}><Plus size={17} aria-hidden="true" />Add user</button>}
            </div>

            {/* ── Tabs + filters ── */}
            <div className="cl-tabs cl-tabs-filters">
                <div role="tablist" aria-label="Show" style={{ display: 'flex', gap: 18 }}>
                    <button type="button" role="tab" aria-selected={view === 'people'} className="cl-tab" onClick={() => p.onView('people')}>
                        <UsersIcon size={15} aria-hidden="true" />People{view === 'people' && <span className="n">{filtered.length}</span>}
                    </button>
                    {p.chart !== undefined && (
                        <button type="button" role="tab" aria-selected={view === 'chart'} className="cl-tab" onClick={() => p.onView('chart')}>
                            <Network size={15} aria-hidden="true" />Org chart
                        </button>
                    )}
                </div>
                {view === 'people' && filterCount > 0 && <div className="cl-filters cl-hide-narrow">{activeChips}</div>}
            </div>
            {view === 'people' && filterCount > 0 && <div className="cl-bar cl-only-narrow users-cl-bar">{activeChips}</div>}

            {notice && <div role="status" className="cl-sec" style={{ padding: '10px 14px', marginBottom: 10, fontSize: 13.5 }}>{notice}</div>}

            {view === 'chart' ? p.chart : (
                <>
                    {/* Desktop and tablet: the table, the pager and the A–Z strip, as on Customers */}
                    <div className="cl-body users-cl-table">
                    <div className="cl-card">
                        <div className="cl-tablewrap">
                            <table className="cl-table">
                                <colgroup>
                                    <col style={{ width: 44 }} /><col style={{ width: '20%' }} /><col style={{ width: '21%' }} /><col style={{ width: 170 }} />
                                    <col style={{ width: 130 }} />{!teamMode && <col style={{ width: '16%' }} />}<col style={{ width: 175 }} /><col style={{ width: 48 }} />
                                </colgroup>
                                <thead>
                                    <tr>
                                        <th style={{ width: 44 }}>
                                            <input type="checkbox" aria-label="Select everyone on this page" checked={allOnPage} ref={(el) => { if (el) el.indeterminate = someOnPage; }} onChange={toggleAll} />
                                        </th>
                                        <th>Name</th><th>Email &amp; phone</th><th>Role</th><th>Locations</th>{!teamMode && <th>Reports to</th>}<th>Online</th>
                                        <th><span className="cl-sr">Actions</span></th>
                                    </tr>
                                </thead>
                                <tbody>
                                    {rows.length === 0 ? (
                                        <tr><td colSpan={teamMode ? 7 : 8}>
                                            <div className="cl-empty">
                                                <span className="cl-empty-ic"><Search size={26} aria-hidden="true" /></span>
                                                <h3>Nobody matches</h3>
                                                <p>Try removing a filter or clearing the search.</p>
                                                {(filterCount > 0 || search) && <button type="button" className="cl-btn" onClick={() => { clearAll(); setSearch(''); }}><X size={15} aria-hidden="true" />Clear filters</button>}
                                            </div>
                                        </td></tr>
                                    ) : rows.map((u) => (
                                        <tr key={u._id} className={[selected.has(String(u._id)) ? 'is-sel' : '', p.openId === u._id ? 'is-open' : '', u.isActive === false ? 'is-low' : ''].join(' ').trim() || undefined} onClick={() => open(u)}>
                                            <td onClick={(e) => e.stopPropagation()}>
                                                <input type="checkbox" aria-label={`Select ${nameOf(u)}`} checked={selected.has(String(u._id))} onChange={() => toggle(String(u._id))} />
                                            </td>
                                            <td>
                                                <div className="cl-co">
                                                    <button type="button" className="cl-colink" onClick={(e) => { e.stopPropagation(); open(u); }}>{nameOf(u)}</button>
                                                    {lockedUntilTime(u) && <span className="cl-lvl users-cl-locked" title={`Locked until ${lockedUntilTime(u)}`}>Locked</span>}
                                                </div>
                                                <div className="cl-sub">{u.username}</div>
                                            </td>
                                            <td>{u.email ? <div className="cl-cp">{u.email}</div> : <span className="cl-miss">No email</span>}{u.phone && <div className="cl-sub">{u.phone}</div>}</td>
                                            <td><span className="cl-lvl">{roleDisplayName(roles, u.role)}</span></td>
                                            <td>{locs(u)}</td>
                                            {!teamMode && <td>{reportsToName(u, names) ? <RepBadge name={reportsToName(u, names)} /> : <span className="cl-muted">No one</span>}<div>{flagPills(u)}</div></td>}
                                            <td>{online(u)}</td>
                                            <td onClick={(e) => e.stopPropagation()}><RowMenu user={u} items={rowMenuItems(u)} /></td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <Pagination currentPage={page} totalPages={totalPages} totalCount={filtered.length} rowsPerPage={rowsPerPage} onPageChange={setCurrentPage} onRowsPerPageChange={setRowsPerPage} />
                    </div>
                    <nav className="cl-az" aria-label="Jump to letter">
                        {LETTERS.map((l) => (
                            <button key={l} type="button" aria-pressed={letter === l} aria-label={l === '#' ? 'Names starting with a number or symbol' : `Names starting with ${l}`}
                                onClick={() => { setLetter((cur) => (cur === l ? '' : l)); resetPage(); }}>{l}</button>
                        ))}
                    </nav>
                    </div>

                    {/* Phone: a card per person */}
                    <div className="users-cl-cards">
                        <div className="cl-list">
                            {rows.length === 0 && <div className="cl-empty"><h3>Nobody matches</h3><p>Try removing a filter or clearing the search.</p></div>}
                            {rows.map((u) => (
                                <button key={u._id} type="button" className={`users-cl-card${u.isActive === false ? ' is-low' : ''}`} onClick={() => open(u)}>
                                    <span className="cl-av lg" aria-hidden="true">{initials(u)}</span>
                                    <span className="users-cl-card-main">
                                        <span className="users-cl-card-name">{nameOf(u)}</span>
                                        <span className="cl-sub">{roleDisplayName(roles, u.role)} · {homeLocationOf(u) || 'No location'}</span>
                                        {!teamMode && <span className="cl-sub">Reports to {reportsToName(u, names) || 'no one'}</span>}
                                        <span className="users-cl-card-online">{online(u)}</span>
                                        {(flags?.byId.get(String(u._id)) || []).length > 0 && <span>{flagPills(u)}</span>}
                                    </span>
                                </button>
                            ))}
                        </div>
                        <div className="cl-card" style={{ marginTop: 10 }}>
                            <Pagination currentPage={page} totalPages={totalPages} totalCount={filtered.length} rowsPerPage={rowsPerPage} onPageChange={setCurrentPage} onRowsPerPageChange={setRowsPerPage} />
                        </div>
                    </div>
                </>
            )}

            {selected.size > 0 && (
                <div className="cl-bulk cl" role="region" aria-label="Selected people">
                    <b aria-live="polite">{selected.size} selected</b>
                    <button type="button" className="cl-bb" onClick={() => copyEmails(users.filter((u) => selected.has(String(u._id))))}><Mail size={16} aria-hidden="true" />Copy emails</button>
                    <button type="button" className="cl-bb" aria-label="Clear selection" onClick={() => setSelected(new Set())}><X size={16} /></button>
                </div>
            )}
            {allow.addUser && <button type="button" className="cl-fab" aria-label="Add user" onClick={actions.openAddUser}><Plus size={24} aria-hidden="true" /></button>}
        </div>
    );
}
