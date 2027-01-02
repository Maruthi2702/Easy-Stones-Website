import { useEffect, useState } from 'react';
import { ChevronDown, MapPin, MessageSquare, MessageSquarePlus, MoreHorizontal, Eye, Loader, User, Pencil, Trash2, Calendar, Handshake, Phone, Package, StickyNote } from 'lucide-react';
import RowMenu, { type RowMenuItem } from '../../../components/shared/RowMenu';
import useIsPhone from '../../../components/shared/form/useIsPhone';
import VisitActionsSheet from './VisitActionsSheet';
import { API_URL } from '../../../config/api';
import { authFetch } from '../../../api/authFetch';
import { formatDate, parseAsLocal } from '../../../utils/dateUtils';
import { splitCustomer } from '../../../components/sales/visitsListHelpers';
import VisitViewModal from './VisitViewModal';
import type { VisitDetails } from './VisitViewModal';
import { visitDetailRows } from './visitDetailRows';
import { useVisitLocations } from '../../../api/visitLocations';
import { useVisitCommentCounts, useVisitComments } from '../../../api/visitComments';
import VisitComments from '../../../components/shared/visitComments/VisitComments';
import type { Loose } from '../../../types/records';
import './DashboardFocus.css';

/**
 * Dashboard Sales Visits, the Focus board's list (design "Option A"): one row
 * per visit — date chip, company over contact, branch — that opens in place
 * as the "Story flow" card (owner, 2026-12-03; claude.ai artifact Dashboard —
 * current state with all changes, https://claude.ai/artifact/91htHCTU4RJGAEkjNmc6zo):
 * a header tile with the type and who logged it, then a timeline — Note,
 * Outcome, Comments (blue, each with its writer's name), Next · Follow-up (date pill; only when
 * set), Next steps — from visitDetailRows (shared with the pop-up). No date in
 * the card (the row has it). View / Edit / ⋯ are round icons top right on a
 * computer or tablet and a labelled row at the bottom on a phone; Add comment
 * and Delete are inside ⋯ (Delete asks first). The Comments step shows only
 * once the visit has a comment or one is being written (owner 2026-12-29,
 * option 1 of the claude.ai artifact "Dashboard Visits — where comments live",
 * https://claude.ai/artifact/JDHYtAaYdycP77k5SRQTmr). The customer's name opens their card. View opens VisitViewModal, which reads the photos from the single-visit route. Edit / Delete / the name link are the page's own handlers.
 * canModify / canDelete say whether to offer them per visit; canOpenCustomer
 * is view_customers.
 */
export type VisitsFocusListProps = {
    visits?: Loose[];
    loading?: boolean;
    busyVisitId?: string | null;
    canModify?: (visit: Loose) => boolean;
    canDelete?: (visit: Loose) => boolean;
    canOpenCustomer?: boolean;
    /** More than the viewer is in view (the People filter): each row says who logged it. */
    showWhoLogged?: boolean;
    onOpenCustomer?: (visit: Loose) => void;
    onEdit?: (visit: Loose) => void;
    onDelete?: (visit: Loose) => void;
    onOpenGallery?: (images: string[], index: number) => void;
    /** The label managers set for a stored type name (Admin → Visit Types); the stored name when it isn't in the list. */
    typeLabel?: (name: string) => string;
    /** What an empty list says instead of "No visits for this period." (a search with no match). */
    emptyMessage?: React.ReactNode;
};

const EMPTY_VISITS: Loose[] = [];

/** The header tile's icon: by what kind of visit it is. */
const typeIcon = (purpose: string) => {
    if (/call|phone/i.test(purpose)) return <Phone size={16} />;
    if (/drop/i.test(purpose)) return <Package size={16} />;
    if (/quick note|resource/i.test(purpose)) return <StickyNote size={16} />;
    return <Handshake size={16} />;
};

/** Note → Outcome → comments → Next · Follow-up → Next steps, each only when it has something to say. */
type Step = { key: string; label: string; value: string; tone?: 'next'; date?: string };
const storySteps = (visit: Loose): Step[] => {
    const rows = visitDetailRows(visit);
    const by = (key: string) => rows.find(r => r.key === key)?.value || '';
    const notes = String(visit.notes || '').trim();
    const steps: Step[] = [];
    if (notes) steps.push({ key: 'note', label: 'Note', value: notes });
    if (by('outcome')) steps.push({ key: 'outcome', label: 'Outcome', value: by('outcome') });
    const due = visit.followUpDate ? formatDate(visit.followUpDate as string, { month: 'short', day: 'numeric' }) : '';
    if (by('follow-up') || due) steps.push({ key: 'follow-up', label: 'Next · follow-up', value: by('follow-up'), tone: 'next', date: due });
    if (by('next')) steps.push({ key: 'next', label: 'Next steps', value: by('next'), tone: 'next' });
    if (steps.length === 0) steps.push({ key: 'note', label: 'Note', value: 'No notes.' });
    // The comments step sits after Outcome; it draws nothing until the visit has a comment or one is being written.
    const at = steps.findIndex(st => st.key === 'outcome');
    const noteEnd = steps.findIndex(st => st.key === 'follow-up' || st.key === 'next');
    steps.splice(at >= 0 ? at + 1 : (noteEnd >= 0 ? noteEnd : steps.length), 0, { key: 'comments', label: 'Comments', value: '' });
    return steps;
};

const sameName = (name: string) => name;

type OpenVisitProps = {
    visit: Loose; typeLabel: (name: string) => string; commentCount: number;
    canEdit: boolean; canDelete: boolean; busy: boolean;
    onView: () => void; onEdit: () => void; onDelete: () => void;
};

/** The opened row: header tile, the story timeline, then View / Edit / ⋯ (Add comment, Delete). */
const OpenVisit = ({ visit, typeLabel, commentCount, canEdit, canDelete, busy, onView, onEdit, onDelete }: OpenVisitProps) => {
    const saving = Boolean(visit._saving);
    const hasThread = Boolean(visit.customerId) && !saving;
    // One read of the thread for the row: the Comments step shows it, and ⋯ asks it whether the viewer may comment (the server says).
    const thread = useVisitComments(String(visit.customerId || ''), String(visit._id), hasThread);
    const [writing, setWriting] = useState(false);
    // On a phone ⋯ opens a bottom sheet with the same items, and writing a comment is a sheet too (VisitComments).
    const isPhone = useIsPhone();
    const [menuOpen, setMenuOpen] = useState(false);
    const { company } = splitCustomer(visit);
    const customer = String(company || 'this customer');
    const kind = visit.purpose ? typeLabel(String(visit.purpose)) : 'Visit';
    const canComment = hasThread && thread.status === 'ready' && thread.canComment;
    const menu: RowMenuItem[] = [
        ...(canComment ? [{ key: 'comment', label: 'Add comment', icon: MessageSquarePlus, onClick: () => setWriting(true) }] : []),
        ...(canDelete ? [{ key: 'delete', label: 'Delete visit', icon: Trash2, danger: true, divider: canComment, onClick: onDelete }] : []),
    ];
    return (
        <div className="dfx-open">
            <div className="dfx-open-head">
                <span className="dfx-open-tile" aria-hidden="true">{typeIcon(String(visit.purpose || ''))}</span>
                <span className="dfx-open-title">
                    <strong>{kind}</strong>
                    <small>Logged by {(visit.createdByName as string) || '—'}</small>
                </span>
            </div>
            <ol className="dfx-tl">
                {storySteps(visit).map(st => (st.key === 'comments' ? (
                    hasThread ? (
                        <VisitComments
                            key="comments" customerId={String(visit.customerId)} visitId={String(visit._id)} variant="story"
                            thread={thread} writing={writing} onWritingChange={setWriting} knownCount={commentCount} sheetTitle={customer}
                        />
                    ) : null
                ) : (
                    <li key={st.key} className={`dfx-step${st.tone ? ` dfx-step--${st.tone}` : ''}`}>
                        <div className="dfx-step-head">
                            <b>{st.label}</b>
                            {Boolean(st.date) && <span className="dfx-due"><Calendar size={13} aria-hidden="true" />{st.date}</span>}
                        </div>
                        {Boolean(st.value) && <p>{st.value}</p>}
                    </li>
                )))}
            </ol>
            <div className="dfx-ibs">
                <button type="button" className="dfx-ib dfx-ib--view" title="View" aria-label="View visit" onClick={onView} disabled={saving}><Eye size={16} aria-hidden="true" /><span>View</span></button>
                {canEdit && (
                    <button type="button" className="dfx-ib" title="Edit" aria-label="Edit visit" onClick={onEdit} disabled={saving || busy}><Pencil size={15} aria-hidden="true" /><span>Edit</span></button>
                )}
                {menu.length > 0 && !saving && (isPhone ? (
                    <button type="button" className="row-menu-btn" aria-label="More" aria-haspopup="dialog" onClick={() => setMenuOpen(true)}><MoreHorizontal size={18} aria-hidden="true" /></button>
                ) : <RowMenu label="More" items={menu} />)}
            </div>
            {menuOpen && isPhone && menu.length > 0 && (
                <VisitActionsSheet title={customer} subtitle={kind} items={menu} onClose={() => setMenuOpen(false)} />
            )}
        </div>
    );
};

const VisitsFocusList = ({ visits = EMPTY_VISITS, loading = false, busyVisitId = null, canModify, canDelete, canOpenCustomer = true, showWhoLogged = false, onOpenCustomer, onEdit, onDelete, onOpenGallery, typeLabel = sameName, emptyMessage }: VisitsFocusListProps) => {
    const [openId, setOpenId] = useState<string | null>(visits[0]?._id ?? null);
    // Where each visit was logged, for the viewers who may see it (their own, or their team's with the switch).
    const locations = useVisitLocations(visits.filter((v) => !v._saving).map((v) => String(v._id)));
    // How many comments each visit has (a chip on the closed row, computer and tablet).
    const commentCounts = useVisitCommentCounts(visits.filter((v) => !v._saving && v.customerId).map((v) => String(v._id)));
    const [viewing, setViewing] = useState<Loose | null>(null);
    // The opened visit's photos and comments; cleared on every open so an edit
    // saved meanwhile is read again.
    const [details, setDetails] = useState<VisitDetails | null>(null);

    // The first visit starts open, as in the design — until the list changes under it.
    const [previousVisits, setPreviousVisits] = useState(visits);
    if (previousVisits !== visits) {
        setPreviousVisits(visits);
        setOpenId(prev => (prev && visits.some(v => v._id === prev) ? prev : (visits[0]?._id ?? null)));
    }
    const [previousViewing, setPreviousViewing] = useState(viewing);
    if (previousViewing !== viewing) {
        setPreviousViewing(viewing);
        setDetails(!viewing ? null : { status: viewing.customerId ? 'loading' : 'done', images: [] });
    }

    useEffect(() => {
        if (!viewing?.customerId) return undefined;
        let cancelled = false;
        authFetch(`${API_URL}/api/customers/${viewing.customerId}/visits/${viewing._id}`)
            .then(r => (r.ok ? r.json() : null))
            .then((data: Loose | null) => {
                if (cancelled) return;
                const visit: Loose = data?.visit || {};
                const img = visit.image;
                setDetails({
                    status: 'done',
                    images: Array.isArray(img) ? img.filter(Boolean) : (img ? [img as string] : []),
                });
            })
            .catch(() => { if (!cancelled) setDetails({ status: 'error', images: [] }); });
        return () => { cancelled = true; };
    }, [viewing]);

    if (visits.length === 0) {
        return (
            <div className="dfx-empty">
                {loading ? <span><Loader size={16} className="animate-spin" /> Loading…</span> : (emptyMessage ?? <span>No visits for this period.</span>)}
            </div>
        );
    }

    const allowedEdit = (v: Loose) => (canModify ? canModify(v) : true);
    const allowedDelete = (v: Loose) => (canDelete ? canDelete(v) : true);

    return (
        <>
            <ul className="dfx-list" aria-label="Sales visits">
                {visits.map(visit => {
                    const { company, contact } = splitCustomer(visit);
                    const open = openId === visit._id;
                    const d = parseAsLocal(visit.date) as Date;
                    const valid = Boolean(d) && Number.isFinite(d.getTime());
                    const by = showWhoLogged ? String(visit.createdByName || '').trim() : '';
                    return (
                        <li key={visit._id as string} className={open ? 'is-open' : ''}>
                            <div className="dfx-row" onClick={() => setOpenId(open ? null : (visit._id as string))}>
                                <span className="dfx-date" aria-hidden="true">
                                    <span>{valid ? d.toLocaleDateString('en-US', { month: 'short' }).toUpperCase() : ''}</span>
                                    <strong>{valid ? d.getDate() : ''}</strong>
                                </span>
                                <span className="dfx-row-text">
                                    {canOpenCustomer && visit.customerId ? (
                                        <button
                                            type="button" className="dfx-row-company dfx-name-link" title="Open customer"
                                            onClick={(e) => { e.stopPropagation(); onOpenCustomer?.(visit); }}
                                        >{company}</button>
                                    ) : (
                                        <span className="dfx-row-company">{company}</span>
                                    )}
                                    <span className="dfx-row-contact">{contact || ' '}{Boolean(visit.location) && <span className="dfx-phone-only"> · {visit.location as string}</span>}{Boolean(by) && <span className="dfx-phone-only"> · by {by}</span>}</span>
                                </span>
                                {Boolean(visit._saving) && <span className="dfx-saving" role="status"><Loader size={12} className="animate-spin" aria-hidden="true" />Saving…</span>}
                                {commentCounts[String(visit._id)] > 0 && <span className="dfx-pill dfx-pill--comments" title={`${commentCounts[String(visit._id)]} comment${commentCounts[String(visit._id)] === 1 ? '' : 's'}`}><MessageSquare size={11} aria-hidden="true" />{commentCounts[String(visit._id)]}</span>}
                                {Boolean(by) && <span className="dfx-pill dfx-pill--rep" title={`Logged by ${by}`}><User size={11} aria-hidden="true" />{by}</span>}
                                {Boolean(visit.location) && <span className="dfx-pill"><MapPin size={11} aria-hidden="true" />{visit.location as string}</span>}
                                <button
                                    type="button" className="dfx-chev-btn" aria-expanded={open}
                                    aria-label={open ? 'Hide visit details' : 'Show visit details'}
                                    onClick={(e) => { e.stopPropagation(); setOpenId(open ? null : (visit._id as string)); }}
                                >
                                    <ChevronDown size={18} className="dfx-chev" aria-hidden="true" />
                                </button>
                            </div>
                            {open && (
                                <OpenVisit
                                    visit={visit}
                                    typeLabel={typeLabel}
                                    commentCount={commentCounts[String(visit._id)] || 0}
                                    canEdit={allowedEdit(visit)}
                                    canDelete={allowedDelete(visit)}
                                    busy={busyVisitId === visit._id}
                                    onView={() => setViewing(visit)}
                                    onEdit={() => onEdit?.(visit)}
                                    onDelete={() => onDelete?.(visit)}
                                />
                            )}
                        </li>
                    );
                })}
            </ul>
            {viewing && (
                <VisitViewModal
                    visit={viewing}
                    typeLabel={typeLabel}
                    location={locations[String(viewing._id)]}
                    details={details}
                    busy={busyVisitId === viewing._id}
                    onClose={() => setViewing(null)}
                    onOpenCustomer={canOpenCustomer ? (v) => { setViewing(null); onOpenCustomer?.(v); } : undefined}
                    onEdit={allowedEdit(viewing) ? (v) => { setViewing(null); onEdit?.(v); } : undefined}
                    onDelete={allowedDelete(viewing) ? (v) => { setViewing(null); onDelete?.(v); } : undefined}
                    onOpenGallery={onOpenGallery}
                />
            )}
        </>
    );
};

export default VisitsFocusList;
