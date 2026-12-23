import { useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Ban, Camera, ChevronLeft, ChevronRight, Clock, CreditCard, Download, FileArchive, FileText, Info, ReceiptText, Trash2, X } from 'lucide-react';
import { neighboursOf, neighbourImageUrls, prefetchImages } from './receiptNav';
import useIsPhone from '../../components/shared/form/useIsPhone';
import DashboardSearch from '../../components/shared/DashboardSearch';
import LocationFilter from '../../components/shared/LocationFilter';
import { FormPicker, FormSearchPicker, SegmentedToggle } from '../../components/shared/form/FormControls';
import PeopleField from '../../components/shared/people/PeopleField';
import { useStaffList } from '../../api/salesRepOptions';
import usePeopleFilter from '../../components/shared/people/usePeopleFilter';
import RowMenu from '../../components/shared/RowMenu';
import Pagination from '../../components/shared/Pagination';
import { usePagination } from '../../components/shared/paginationConfig';
import { BANK_FILTERS, CARD_RECEIPTS, FILTER_STATUSES, STATUSES, can, formatMoney, inRange, rangeLabel, holderMayEdit, anyoneMayEdit, managerMayEdit, onBank, monthLabel, shiftMonth, monthOf, usDate } from '../../utils/cardReceipts';
import { useCardReceipts } from './useCardReceipts';
import { useReceiptLink } from './useReceiptLink';
import { useOpenedHistory } from './useOpenedHistory';
import { listAllExpenses, listPeriodForExport, loadNoReceiptReasons, warmReader } from './cardReceiptsApi';
import { wakesReader } from './readWhileUploading';
import { exportFileName, exportPeriodKey, exportScope, statementPeriodText, type ExportChoice } from '../../utils/cardReceiptsExport';
import { writeExcel, writePdf } from './exportFiles';
import { useSavedFilters } from './useSavedFilters';
import { savedPeopleKey } from './savedFilters';
import { NO_FILTERS, STATEMENT_FILTERS, TODO_SHOWN, WAIT_FILTERS, byWaitFilter, holderPeople, remindable, skipNote, statusLine, visibleExpenses, waitCounts, type ReceiptFilters, type WaitFilter } from './cardReceiptsView';
import ExpenseList, { type ListSelection } from './components/ExpenseList';
import NeedsYou from './components/NeedsYou';
import SendBackForm from './components/SendBackForm';
import type { QuickActions } from './components/PhoneRows';
import ExpenseDrawer from './components/ExpenseDrawer';
import AskForm from './components/AskForm';
import ReopenForm from './components/ReopenForm';
import RemindDialog from './components/RemindDialog';
import ExpenseForm from './components/ExpenseForm';
import AddReceiptChoice from './components/AddReceiptChoice';
import BulkReceiptsForm from './bulk/BulkReceiptsForm';
import ExportDialog from './components/ExportDialog';
import AuditDialog from './components/AuditDialog';
import { mayDownloadAudit } from '../../utils/receiptAudit';
import { mayUseCards, mayUseStatements, mayManageCards } from '../../utils/receiptTabs';
import PeriodField from './components/PeriodField';
import CameraCapture from './components/CameraCapture';
import VoidExpenseForm from './components/VoidExpenseForm';
import DeleteExpenseForm from './components/DeleteExpenseForm';
import BulkReasonForm from './components/BulkReasonForm';
import NoReceiptForm from './components/NoReceiptForm';
import type { RowMenuItem } from '../../components/shared/RowMenu';
import CardsPanel from './components/CardsPanel';
import StatementsPanel from './statements/StatementsPanel';
import TieOutStrip from './components/TieOutStrip';
import { statementMonthLabel } from '../../utils/statementMonth';
import { bankName, isNoStatement, SCOPE_BANKS } from '../../utils/statementScope';
import type { Issuer } from '../../utils/amexStatement';
import type { Expense, ReceiptsUser } from './types';
import './CardReceipts.css';

export type CardReceiptsPageProps = { currentUser: ReceiptsUser | null; sidebarToggle?: ReactNode };

type Tab = 'expenses' | 'waiting' | 'statements' | 'cards';
type Open = { kind: 'choose' } | { kind: 'export' } | { kind: 'audit' } | { kind: 'camera' } | { kind: 'several' } | { kind: 'add'; lost?: boolean; files?: File[] } | { kind: 'edit'; expense: Expense; files?: File[]; lost?: boolean } | { kind: 'attach'; expense: Expense } | { kind: 'attach-camera'; expense: Expense } | { kind: 'void'; expense: Expense } | { kind: 'delete'; expense: Expense } | { kind: 'bulk'; mode: 'void' | 'delete'; expenses: Expense[] } | { kind: 'noreceipt'; expenses: Expense[] }
  | { kind: 'ask'; expense: Expense } | { kind: 'sendback'; expense: Expense } | { kind: 'reopen'; expense: Expense } | { kind: 'remind'; expenses: Expense[] } | null;

/**
 * Sales → Credit Card Receipts (2026-11-05). Design: the claude.ai
 * artifacts "Credit Card Receipts Architecture" and "Credit Card Receipts UX".
 * Cardholders upload a receipt right after paying (the round gold +); someone
 * above them approves it (Waiting for me); accounting sees everyone's with
 * View all, manages the cards and exports the month. The Amex statement
 * check and reading receipts automatically come next.
 */
export default function CardReceiptsPage({ currentUser, sidebarToggle = null }: CardReceiptsPageProps) {
  const isPhone = useIsPhone();
  // Statements puts its search, Upload and dropdowns into the header and tab row (as the Customers tab has them).
  const [headSlot, setHeadSlot] = useState<HTMLDivElement | null>(null);
  const [tabSlot, setTabSlot] = useState<HTMLSpanElement | null>(null);
  const [statementCount, setStatementCount] = useState<number | null>(null);
  /** The statement's period on screen ("Oct 30 – Nov 27"), from the Statements panel, for the month bar. */
  const [statementPeriod, setStatementPeriod] = useState('');
  const [cardsSummary, setCardsSummary] = useState<{ total: number; active: number; unassigned: number } | null>(null);
  /** The tie-out strip's "Show in Statements →" and its Upload statement: asks the Statements tab for a status filter / its upload form. */
  const [statusRequest, setStatusRequest] = useState<{ status: string; n: number } | null>(null);
  const [uploadRequest, setUploadRequest] = useState(0);
  /** The strip's "Assign cardholder": which card Cards should open on. */
  const [cardFocus, setCardFocus] = useState<{ cardId: string; label: string; n: number } | null>(null);
  const data = useCardReceipts(currentUser);
  const { me } = data;
  const canUse = can(currentUser, CARD_RECEIPTS.USE);
  const canExport = can(currentUser, CARD_RECEIPTS.EXPORT);
  const canExportAll = can(currentUser, CARD_RECEIPTS.EXPORT_ALL);
  const canAudit = mayDownloadAudit(currentUser);
  // Statements and Cards are Accounting's and the Admins' tabs (owner, 2026-12-12); the server enforces it, these only mirror it.
  const canCards = mayUseCards(currentUser);
  const canStatements = mayUseStatements(currentUser);
  const canRemind = can(currentUser, CARD_RECEIPTS.REMIND);
  const canMark = can(currentUser, CARD_RECEIPTS.MARK_NO_RECEIPT);
  const canAddForOthers = can(currentUser, CARD_RECEIPTS.ADD_FOR_OTHERS);
  // Add several needs its own switch as well as adding for others.
  const canAddSeveral = canAddForOthers && can(currentUser, CARD_RECEIPTS.ADD_SEVERAL);
  // Accounting's switches (2026-11-24): change or void anyone's receipt, approved ones too; admins delete.
  const canEditAny = can(currentUser, CARD_RECEIPTS.EDIT_ANY);
  const canVoidAny = can(currentUser, CARD_RECEIPTS.VOID_ANY);
  const canDelete = can(currentUser, CARD_RECEIPTS.DELETE);
  // Who a receipt can be added for: read by the data hook after the month's list (useCardReceipts), not at the same moment.
  const addHolders = data.addHolders;
  const canAdd = (canUse && Boolean(me?.card)) || (canAddForOthers && addHolders.length > 0);
  // Someone who only runs the Amex check opens on it.
  const [tab, setTab] = useState<Tab>(() => ([CARD_RECEIPTS.USE, CARD_RECEIPTS.VIEW_ALL, CARD_RECEIPTS.APPROVE].some((p) => can(currentUser, p)) || !mayUseStatements(currentUser) ? 'expenses' : 'statements'));
  // Filters stay until the person changes them, a refresh included (owner, 2026-11-24): kept per person on this device.
  const viewerId = String(me?.user.id || currentUser?.id || currentUser?._id || '');
  const { filters, setFilters, waitFilter, setWaitFilter } = useSavedFilters(viewerId);
  const [openId, setOpenId] = useState<string | null>(null);
  // A link that names one receipt (a tapped push, an email button: ?receipt=<id>) opens it over whatever the page shows, from any month.
  // It's read on its own too (`data.pin`), since it may be on none of the lists; if it isn't the person's to see, they are told.
  const { linkedId, clear: clearLink } = useReceiptLink();
  const askedLink = useRef('');
  const linkShown = useRef(false);
  useEffect(() => {
    if (!linkedId) { askedLink.current = ''; return; }
    if (!data.me || askedLink.current === linkedId) return;
    askedLink.current = linkedId;
    setOpenId(linkedId);
    data.pin(linkedId).catch(() => {
      setOpenId((now) => (now === linkedId ? null : now));
      clearLink();
      say('That receipt isn’t available to you.');
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `data.pin` is stable; `say` only sets state
  }, [linkedId, data.me]);
  // Once the linked receipt has been shown, closing it (or stepping to another) takes it out of the address.
  useEffect(() => {
    if (!linkedId) { linkShown.current = false; return; }
    if (openId === linkedId) linkShown.current = true;
    else if (linkShown.current) { linkShown.current = false; clearLink(); }
  }, [openId, linkedId, clearLink]);
  const [open, setOpen] = useState<Open>(null);
  // Wake the receipt reader as Add receipt opens, so the first reading doesn't wait for its server to start (2026-12-21).
  useEffect(() => { if (wakesReader(open)) warmReader(); }, [open]);
  const [toast, setToast] = useState('');
  // Receipts ticked for Send reminder… (and a phone's Select mode).
  const [selected, setSelected] = useState<Set<string>>(() => new Set());
  const [selecting, setSelecting] = useState(false);
  const pager = usePagination();
  const categories = me?.categories || [];
  // Waiting for me: approvers always; anyone else while a question is asked of them.
  const showWaiting = data.approver || data.waiting.length > 0 || tab === 'waiting';
  const waitN = useMemo(() => waitCounts(data.waiting), [data.waiting]);

  const source = tab === 'waiting' ? byWaitFilter(data.waiting, waitFilter) : data.expenses;
  // One People filter for cardholder and branch (the shared one): only who this login may see.
  const staff = useStaffList();
  const people = useMemo(() => holderPeople(source, staff, currentUser, data.holders), [source, staff, currentUser, data.holders]);
  // "Me" only when the viewer is one of the cardholders listed.
  const meId = people.some((p) => p.value === viewerId) ? viewerId : '';
  const peopleFilter = usePeopleFilter({
    options: people, me: meId, start: 'team', label: 'Cardholder', storageKey: savedPeopleKey(viewerId) || undefined, storage: 'local',
    teamLabel: data.teamOnly ? 'My team' : 'All cardholders', hideMe: !meId
  });
  const receiptFilters = useMemo(() => ({ ...filters, people: peopleFilter.value }), [filters, peopleFilter.value]);
  const { base, rows, totals, shown } = visibleExpenses(source, receiptFilters, categories);
  // What each Filters choice would show with the others as they are now: the number beside it.
  const counts = useMemo(() => {
    const n = (patch: Partial<ReceiptFilters>) => visibleExpenses(source, { ...receiptFilters, ...patch }, categories).rows.length;
    return {
      status: Object.fromEntries([['all', n({ status: 'all' })], ...FILTER_STATUSES.map((s) => [s.key, n({ status: s.key })])]) as Record<string, number>,
      bank: Object.fromEntries([['', n({ bank: '' })], ...BANK_FILTERS.map((b) => [b.key, n({ bank: b.key })])]) as Record<string, number>,
      statement: Object.fromEntries([['', n({ statement: '' })], ...STATEMENT_FILTERS.map((s) => [s.key, n({ statement: s.key })])]) as Record<string, number>,
      category: Object.fromEntries([['', n({ category: '' })], ...categories.map((c) => [c.name, n({ category: c.name })])]) as Record<string, number>
    };
  }, [source, receiptFilters, categories]);
  const paged = rows.slice((pager.currentPage - 1) * pager.rowsPerPage, pager.currentPage * pager.rowsPerPage);
  // Changing what's listed goes back to page 1.
  const { resetPage } = pager;
  useEffect(() => { resetPage(); }, [receiptFilters, tab, data.month, data.range, waitFilter, resetPage]);
  // Another tab or month starts with nothing ticked.
  useEffect(() => { setSelected(new Set()); setSelecting(false); }, [tab, data.month]);

  // What "Select all shown" ticks: every row the filters show (not just this page) that a reminder can go about.
  // Voiding and deleting ticked receipts also use the ticks (Void any receipt / Delete receipts).
  // A Missing receipt row too (2026-11-25, owner): by these switches only, never the holder's own void rule. The charge then
  // reads "Removed" on Statements and the check makes no new row.
  const bulkVoidable = (e: Expense) => canVoidAny && !e.voided;
  const deletable = (e: Expense) => canDelete;
  // "No receipt needed" (Accounting's switch): the server says per receipt whether it may be marked.
  const markable = (e: Expense) => canMark && Boolean(e.actions?.markNoReceipt);
  const selectable = (e: Expense) => (canRemind && remindable(e)) || bulkVoidable(e) || deletable(e) || markable(e);
  const remindRows = tab === 'expenses' || tab === 'waiting' ? rows.filter(selectable) : [];
  const ticked = remindRows.filter((e) => selected.has(e.id));
  const remindTicked = canRemind ? ticked.filter(remindable) : [];
  const allShown = remindRows.length > 0 && ticked.length === remindRows.length;
  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const toggleAll = () => setSelected(allShown ? new Set() : new Set(remindRows.map((e) => e.id)));
  const clearSelection = () => { setSelected(new Set()); setSelecting(false); };
  // A phone has no Select button (owner, 2026-11-26): press and hold a row starts selecting with that row ticked.
  const selection: ListSelection | null = remindRows.length
    ? { selected, onToggle: toggle, allShown, onToggleAll: toggleAll, active: selecting, selectable, onStart: (id) => { setSelecting(true); setSelected(new Set([id])); } }
    : null;
  // A row in Waiting for me (phone) approves in one tap when nothing more is asked for, and sends back with a short form.
  const [busyId, setBusyId] = useState('');
  const quick: QuickActions | undefined = isPhone && tab === 'waiting' ? {
    busyId,
    approve: async (e) => {
      setBusyId(e.id);
      try { const saved = await data.approve(e, ''); say(saved.status === 'approved' ? 'Approved' : 'Approval saved'); } catch (err) { say((err as Error).message || 'Couldn’t approve it'); } finally { setBusyId(''); }
    },
    sendBack: (e) => setOpen({ kind: 'sendback', expense: e }),
    withdraw: async (e) => {
      setBusyId(e.id);
      try { await data.withdrawAsk(e); say('Question withdrawn'); } catch (err) { say((err as Error).message || 'Couldn’t withdraw it'); } finally { setBusyId(''); }
    }
  } : undefined;

  const openedRow = openId ? source.find((e) => e.id === openId) || data.expenses.find((e) => e.id === openId) || data.waiting.find((e) => e.id === openId)
    || data.todo.find((e) => e.id === openId) || (data.pinned?.id === openId ? data.pinned : null) : null;
  const opened = useOpenedHistory(openedRow);
  const index = opened ? rows.findIndex((e) => e.id === opened.id) : -1;
  // The arrows in an opened receipt step through the page of the list on screen, in its order (never across pages).
  const around = opened ? neighboursOf(paged.map((e) => e.id), opened.id) : null;
  // While one receipt is read, the photos either side of it load, so Next / Previous show theirs at once.
  const openedId = opened?.id ?? '';
  useEffect(() => {
    if (openedId) prefetchImages(neighbourImageUrls(paged, openedId));
  }, [openedId, paged]);
  // To do (review B1): the cardholder's unfinished receipts from every month, from the server — a charge from last month found
  // by this month's statement has no row on this month's list. Anything already on the list shows there with its own status
  // (Missing receipt, Draft, Sent back), so only the ones that aren't get this extra list (owner, 2026-11-26: no second copy).
  const onList = new Set(data.expenses.map((e) => e.id));
  const todo = data.loading ? [] : data.todo.filter((e) => !onList.has(e.id));
  const [allTodo, setAllTodo] = useState(false);
  const todoShown = allTodo ? todo : todo.slice(0, TODO_SHOWN);

  /** After a decision from Waiting for me, the next one opens; otherwise the drawer closes. */
  const openNext = (id: string) => {
    const next = tab === 'waiting' ? rows[index + 1] || rows[index - 1] : null;
    setOpenId(next && next.id !== id ? next.id : null);
  };

  const say = (text: string) => { setToast(text); window.setTimeout(() => setToast(''), 2600); };
  const patchFilters = (patch: Partial<ReceiptFilters>) => setFilters((f) => ({ ...f, ...patch }));
  // Waiting for me's queue (Needs Accounting / second approval / Asked of me) is a Filters field, only for approvers.
  const queueField = tab === 'waiting' && data.approver;
  const queueActive = queueField && waitFilter !== 'all';
  const filtered = Boolean(peopleFilter.active || filters.category || filters.bank || filters.statement || filters.status !== 'all' || queueActive);
  // The period lives in the Filters panel on the Expenses tab (2026-11-25); it counts as a filter when it isn't this month.
  // A statement picked in Period (Accounting / Admin, 2026-12-11) counts too, on Expenses and on Waiting for me.
  const statementOn = (tab === 'expenses' || tab === 'waiting') && Boolean(data.statement);
  const periodOn = statementOn || (tab === 'expenses' && Boolean(data.month) && !data.statement && (Boolean(data.range) || Boolean(me?.today && data.month !== monthOf(me.today))));
  const clearFilters = () => {
    setFilters((f) => ({ ...NO_FILTERS, search: f.search })); peopleFilter.reset(); setWaitFilter('all');
    data.setStatement(null);
    if (tab === 'expenses') { data.setRange(null); if (me?.today) data.setMonth(monthOf(me.today)); }
  };

  // Export…: one pop-up (Card, Period, Format). The period is what the page is on — the custom From–To when one is
  // set, else the month shown (this one or an older one) — for the bank picked, whatever the other filters say; "All months" asks the server and needs the Export all switch.
  // A failure is thrown back to the pop-up, which stays open and says so.
  const runExport = async (c: ExportChoice) => {
    // A statement picked in Period is the period exported (2026-12-11), on its own bank; "All months" ignores it.
    const stmt = c.months === 'month' ? data.statement : null;
    const file = exportFileName(c, exportPeriodKey(data.month || '', periodRange, stmt));
    if (c.months === 'all') {
      say('Getting every month…');
      const res = await listAllExpenses(c.bank);
      // Review 2026-11-30: a file that quietly leaves receipts out is worse than none (it gets filed as complete).
      if (res.truncated) throw new Error('There are too many receipts for one file. Export one month at a time instead.');
      await writeExcel(res.expenses, categories, file);
      say(`Downloaded ${res.expenses.filter((e) => !e.voided).length} expenses`);
      return;
    }
    // The period's file is read from the server too: the Export switch is checked there and the export is logged.
    const month = await listPeriodForExport(data.month || '', c.bank, periodRange, stmt);
    if (month.truncated) throw new Error(`${stmt ? 'This statement' : periodRange ? 'This range' : 'This month'} has too many receipts for one file. ${stmt ? 'Pick one card or a smaller statement' : periodRange ? 'Choose fewer days' : 'Pick one card or use a shorter custom range'} and try again.`);
    const list = month.expenses.filter((e) => !e.voided && onBank(e, c.bank));
    if (c.format === 'pdf') await writePdf(list, categories, exportScope(c, stmt ? statementPeriodText(stmt) : periodName), file);
    else await writeExcel(list, categories, file);
    say(`Downloaded ${list.length} expenses`);
  };
  // A row's ⋯ (desktop): Void and Delete for the receipts those switches reach, or the holder's own void rule.
  const voidableRow = (e: Expense) => (e.status !== 'missing' && e.mine && canUse && holderMayEdit(e) && !e.canDecide) || bulkVoidable(e);
  const rowActions = (e: Expense): RowMenuItem[] => [
    ...(markable(e) ? [{ key: 'noreceipt', label: 'No receipt needed…', icon: ReceiptText, onClick: () => setOpen({ kind: 'noreceipt', expenses: [e] }) }] : []),
    ...(voidableRow(e) ? [{ key: 'void', label: 'Void receipt', icon: Ban, danger: true, onClick: () => setOpen({ kind: 'void', expense: e }) }] : []),
    ...(deletable(e) ? [{ key: 'delete', label: 'Delete receipt…', icon: Trash2, danger: true, onClick: () => setOpen({ kind: 'delete', expense: e }) }] : [])
  ];
  const showRowActions = canVoidAny || canDelete || canMark || rows.some((e) => voidableRow(e));
  // Ticked receipts, in the header ⋯ under Export…
  const tickedVoid = ticked.filter(bulkVoidable);
  const tickedDelete = ticked.filter(deletable);
  const tickedMark = ticked.filter(markable);
  const bulkItems: RowMenuItem[] = [
    ...(tickedMark.length ? [{ key: 'noreceipt-sel', label: `Mark ${tickedMark.length} as no receipt needed…`, icon: ReceiptText, onClick: () => setOpen({ kind: 'noreceipt', expenses: tickedMark }) }] : []),
    ...(tickedVoid.length ? [{ key: 'void-sel', label: `Void ${tickedVoid.length} selected…`, icon: Ban, danger: true, onClick: () => setOpen({ kind: 'bulk', mode: 'void', expenses: tickedVoid }) }] : []),
    ...(tickedDelete.length ? [{ key: 'delete-sel', label: `Delete ${tickedDelete.length} selected…`, icon: Trash2, danger: true, onClick: () => setOpen({ kind: 'bulk', mode: 'delete', expenses: tickedDelete }) }] : [])
  ];
  /** Void or delete the ticked ones one by one; answers the ones the server refused, in its words. */
  const runBulk = async (mode: 'void' | 'delete', list: Expense[], reason: string) => {
    const failed: string[] = [];
    for (const e of list) {
      try { if (mode === 'void') await data.voidOne(e, reason); else await data.deleteOne(e, reason); } catch (err) { failed.push(`${e.merchant} ${formatMoney(e.cents)}: ${(err as Error).message}`); }
    }
    clearSelection();
    const done = list.length - failed.length;
    if (done) say(`${done} receipt${done === 1 ? '' : 's'} ${mode === 'void' ? 'voided' : 'deleted'}`);
    if (!failed.length) setOpen(null);
    return failed;
  };
  const exportItems = [
    ...(canExport || canExportAll ? [{ key: 'export', label: 'Export…', icon: Download, accent: true, onClick: () => setOpen({ kind: 'export' }) }] : []),
    // Download receipts for audit (2026-12-09): Accounting and Admins with Export all.
    ...(canAudit ? [{ key: 'audit', label: 'Download receipts for audit…', icon: FileArchive, onClick: () => setOpen({ kind: 'audit' }) }] : [])
  ];

  // A left-out charge on a card nobody holds: open that card in Cards, on its Assign form.
  const assignCard = (card: { id: string; label: string }) => { setCardFocus({ cardId: card.id, label: card.label, n: Date.now() }); setTab('cards'); };
  // The Statements tab's ‹ › follows a statement picked in Period (the pick moves to that month); with none it is the plain month.
  const stepMonth = (m: string) => {
    if (data.statement && !isNoStatement(data.statement)) data.setStatement({ issuer: data.statement.issuer, month: m });
    else data.setMonth(m);
  };
  // The period on screen: a custom range on the Expenses tab, else the month.
  const periodRange = tab === 'expenses' ? data.range : null;
  // "November 2026 statement" / "Not on a statement yet" while a statement is picked (both banks; the Card filter narrows it). An older
  // pick that names a bank says it first: "Amex, November 2026 statement".
  const statementName = data.statement ? `${data.statement.issuer ? `${bankName(data.statement.issuer)}, ` : ''}${isNoStatement(data.statement) ? (data.statement.issuer ? 'not on a statement yet' : 'Not on a statement yet') : `${statementMonthLabel(data.statement.month)} statement`}` : '';
  const periodName = tab === 'expenses' && statementName ? statementName : periodRange ? rangeLabel(periodRange.from, periodRange.to) : data.month ? monthLabel(data.month) : '';

  // The header follows the Customers tab (2026-11-24, owner: "match whole page"): the title with a gold count,
  // then who and what period it is in a muted line beside it; Statements and Cards need no line.
  const subtitle = tab === 'waiting' ? `${formatMoney(data.waiting.reduce((s, e) => s + e.cents, 0))} waiting${statementName ? ` · ${statementName}` : ''}`
    : tab === 'cards' ? (cardsSummary ? `Company cards · ${cardsSummary.active.toLocaleString()} active` : '')
    : tab === 'statements' ? ''
    : `${periodName} · ${data.viewAll ? (data.teamOnly ? 'Your team' : 'All cardholders') : me?.card ? `${me.card.label}${me.user.location ? ` · ${me.user.location}` : ''}` : 'Your receipts'}`;
  const titleCount = tab === 'waiting' ? data.waiting.length : tab === 'statements' ? statementCount : tab === 'cards' ? (cardsSummary?.total ?? null) : rows.length;

  const searchNode = (
        <DashboardSearch value={filters.search} onChange={(search) => patchFilters({ search })} label="Search expenses"
          placeholder="Search merchant, cardholder, note" count={filters.search ? `${rows.length} of ${base.length}` : null} />
  );
  const filterNode = (
        <LocationFilter
          options={[]}
          value=""
          onChange={() => {}}
          user={currentUser}
          active={filtered || periodOn}
          wide
          phoneSheet
          onClear={clearFilters}
          activeCount={(periodOn ? 1 : 0) + (queueActive ? 1 : 0) + (peopleFilter.active ? 1 : 0) + (filters.category ? 1 : 0) + (filters.bank ? 1 : 0) + (filters.statement ? 1 : 0) + (filters.status !== 'all' ? 1 : 0)}
          doneLabel={rows.length ? `Show ${rows.length} receipt${rows.length === 1 ? '' : 's'}` : 'No receipts match'}
        >
          {/* Card, Status, Category, Cardholder — each choice says how many receipts it would show
              given the others (the Follow-ups panel's "Label · 3" format). */}
          <div className="fm-tokens ccr-fields">
            {(tab === 'expenses' && data.month) || (tab === 'waiting' && data.canStatements && data.month) ? (
              <PeriodField month={data.month!} range={data.range} today={me?.today || ''} onMonth={data.setMonth} onRange={data.setRange}
                canStatements={data.canStatements} statement={data.statement} onStatement={data.setStatement} statementOnly={tab === 'waiting'} />
            ) : null}
            {queueField ? (
              <div className="lf-group">
                <label className="lf-group-label" htmlFor="ccr-f-queue">Queue</label>
                <FormPicker id="ccr-f-queue" value={waitFilter} onChange={(v) => setWaitFilter(v as WaitFilter)}
                  options={WAIT_FILTERS.map((f) => ({ value: f.key, label: `${f.label} · ${waitN[f.key]}` }))}
                  sheetTitle="Queue" keepInForm />
              </div>
            ) : null}
            {data.viewAll || canExport || canExportAll ? (
              <div className="lf-group" role="group" aria-labelledby="ccr-f-bank">
                <span className="lf-group-label" id="ccr-f-bank">Card</span>
                <SegmentedToggle<string>
                  label="Card"
                  value={filters.bank}
                  onChange={(bank) => patchFilters({ bank })}
                  options={[{ value: '', label: `All · ${counts.bank['']}` }, ...BANK_FILTERS.map((b) => ({ value: b.key, label: `${b.label} · ${counts.bank[b.key]}` }))]}
                />
              </div>
            ) : null}
            {/* Cardholder is second, right under Card, so its list has the panel's room below it. */}
            {people.length > 1 ? <PeopleField {...peopleFilter.field} /> : null}
            <div className="lf-group">
              <label className="lf-group-label" htmlFor="ccr-f-status">Status</label>
              <FormPicker id="ccr-f-status" value={filters.status} onChange={(status) => patchFilters({ status })}
                options={[{ value: 'all', label: `Every status · ${counts.status.all}` }, ...FILTER_STATUSES.map((s) => ({ value: s.key, label: `${s.label} · ${counts.status[s.key]}` }))]}
                sheetTitle="Status" keepInForm />
            </div>
            <div className="lf-group">
              <label className="lf-group-label" htmlFor="ccr-f-statement">Statement</label>
              <FormPicker id="ccr-f-statement" value={filters.statement} onChange={(statement) => patchFilters({ statement })}
                options={[{ value: '', label: `All · ${counts.statement['']}` }, ...STATEMENT_FILTERS.map((s) => ({ value: s.key, label: `${s.label} · ${counts.statement[s.key]}` }))]}
                sheetTitle="Statement" keepInForm />
            </div>
            <div className="lf-group">
              <label className="lf-group-label" htmlFor="ccr-f-category">Category</label>
              <FormSearchPicker id="ccr-f-category" value={filters.category} onChange={(category) => patchFilters({ category })}
                options={[{ value: '', label: `Every category · ${counts.category['']}` }, ...categories.map((c) => ({ value: c.name, label: `${c.label} · ${counts.category[c.name] ?? 0}` }))]}
                searchPlaceholder="Search categories" sheetTitle="Category" maxResults={200} keepInForm />
            </div>
          </div>
        </LocationFilter>
  );
  const moreNode = (exportItems.length || bulkItems.length) ? <RowMenu label="More" items={[...exportItems, ...bulkItems.map((it, i) => (i === 0 && exportItems.length ? { ...it, divider: true } : it))]} /> : null;
  const phoneHead = isPhone && tab !== 'cards' && tab !== 'statements';
  // What the phone's filter row says beside the Filters button: the period (or what's waiting).
  const phoneSub = tab === 'waiting' ? subtitle : periodName;

  return (
    <div className="ccr">
      <div className="ccr-page ccr-page--wide">
        <div className="ccr-head">
          {sidebarToggle}
          <div className="ccr-ttl">
            <h1>{isPhone ? 'CC Receipts' : 'Credit Card Receipts'}</h1>
            {titleCount != null ? <span className="ccr-hcount">{titleCount.toLocaleString()}</span> : null}
            {subtitle && !phoneHead ? <span className="ccr-ttl-sub">{subtitle}</span> : null}
          </div>
          {tab === 'statements' || tab === 'cards' ? <div className="ccr-tools" ref={setHeadSlot} /> : null}
          {tab !== 'cards' && tab !== 'statements' && !isPhone ? (
            <div className="ccr-tools">
              {searchNode}
              {filterNode}
              {moreNode}
            </div>
          ) : null}
          {/* Phone: the round Filters icon beside the round ⋯ (owner, 2026-12-09, canvas comment) — no Filters row under the tabs. */}
          {phoneHead ? <div className="ccr-ptools">{filterNode}{moreNode ? <div className="ccr-more-sq">{moreNode}</div> : null}</div> : null}
        </div>
        {phoneHead ? <div className="ccr-psearch">{searchNode}</div> : null}

        {showWaiting || canCards || canStatements ? (
          <div className={`ccr-tabs${tab === 'statements' && data.month && !isPhone ? ' has-month' : ''}`}>
            {/* Only the tabs are the tablist (audit R-12): the month stepper and tools beside them are not tabs. `display: contents` keeps the layout. */}
            <div className="ccr-tablist" role="tablist">
            <button type="button" role="tab" aria-selected={tab === 'expenses'} className={`ccr-tab${tab === 'expenses' ? ' is-on' : ''}`} onClick={() => setTab('expenses')}>
              <ReceiptText size={17} aria-hidden="true" />{data.viewAll ? 'Expenses' : 'My expenses'}
            </button>
            {showWaiting ? (
              <button type="button" role="tab" aria-selected={tab === 'waiting'} className={`ccr-tab${tab === 'waiting' ? ' is-on' : ''}`} onClick={() => setTab('waiting')}>
                <Clock size={17} aria-hidden="true" />Waiting for me{data.waiting.length ? <span className="n">{data.waiting.length}</span> : null}
              </button>
            ) : null}
            {canStatements ? (
              <button type="button" role="tab" aria-selected={tab === 'statements'} className={`ccr-tab${tab === 'statements' ? ' is-on' : ''}`} onClick={() => setTab('statements')}>
                <FileText size={17} aria-hidden="true" />Statements
              </button>
            ) : null}
            {canCards ? (
              <button type="button" role="tab" aria-selected={tab === 'cards'} className={`ccr-tab${tab === 'cards' ? ' is-on' : ''}`} onClick={() => setTab('cards')}>
                <CreditCard size={17} aria-hidden="true" />Cards
              </button>
            ) : null}
            </div>
            {tab === 'statements' && data.month && !isPhone ? <span className="ccr-tabs-break" aria-hidden="true" /> : null}
            {tab === 'statements' && data.month && !isPhone ? <PeriodBar month={data.month} today={me?.today || ''} onMonth={stepMonth} statement={statementPeriod} /> : null}
            {tab === 'statements' && !isPhone ? <span className="ccr-tab-tools" ref={setTabSlot} /> : null}
          </div>
        ) : null}
        {/* Phone: the Statements month is its own row under the tabs, so the tabs can scroll sideways. */}
        {isPhone && tab === 'statements' && data.month ? <PeriodBar month={data.month} today={me?.today || ''} onMonth={stepMonth} statement={statementPeriod} /> : null}
        {/* Phone: the period (or what's waiting) as a quiet line under the tabs. */}
        {phoneHead && phoneSub ? <div className="ccr-fbar"><span className="ccr-ttl-sub">{phoneSub}</span></div> : null}

        {data.error ? (
          <div className="ccr-note is-error" role="alert"><span>{data.error}</span> <button type="button" className="ccr-btn" onClick={data.reload}>Try again</button></div>
        ) : null}
        {data.truncated && tab !== 'waiting' ? (
          <div className="ccr-note is-error" role="alert">This list is too long to show in full: the newest receipts are here and older ones are left out, so the totals below are only for these. Narrow the month, range or filters to see the rest.</div>
        ) : null}
        {data.todoError ? (
          <div className="ccr-note is-error" role="alert"><span>Receipts from earlier months you still have to finish may be missing: {data.todoError}</span> <button type="button" className="ccr-btn" onClick={data.reload}>Try again</button></div>
        ) : null}
        {tab === 'waiting' && data.waitingError ? (
          <div className="ccr-note is-error" role="alert"><span>{data.waitingError}</span> <button type="button" className="ccr-btn" onClick={data.reload}>Try again</button></div>
        ) : null}
        {canUse && me && !me.card && tab === 'expenses' ? (
          <div className="ccr-note"><Info size={16} aria-hidden="true" /><span>You don’t have a company card set up yet. Ask accounting to add it, then you can upload receipts here.</span></div>
        ) : null}

        {tab === 'cards' ? (
          <CardsPanel canManage={mayManageCards(currentUser)} canSetUp={canStatements} month={data.month || ''} onSaved={say}
            user={currentUser} headSlot={headSlot} onSummary={setCardsSummary} focus={cardFocus} onFocused={() => setCardFocus(null)} />
        ) : tab === 'statements' ? (
          data.month ? (
            <>
              {/* No tie-out strip here (owner, 2026-12-12: "we dont need this"): the ledger card below holds the totals. */}
              <StatementsPanel month={data.month} today={me?.today || ''} isPhone={isPhone} canCards={canCards} onOpenCards={() => setTab('cards')} onAssignCard={assignCard}
                headSlot={headSlot} tabSlot={tabSlot} onCount={setStatementCount} onPeriod={setStatementPeriod} canExport={canExport || canExportAll}
                bank={data.statement?.issuer || undefined} onBank={(b: Issuer) => { if (data.statement?.issuer) data.setStatement({ issuer: b, month: data.statement.month }); }}
                statusRequest={statusRequest} uploadRequest={uploadRequest} currentUser={currentUser} viewerId={viewerId} teamOnly={data.teamOnly}
                onSaved={(text) => { say(text); data.reload(); }} />
            </>
          ) : null
        ) : (
          <>
            {isPhone && tab === 'expenses' ? (
              <NeedsYou todo={todo} categories={categories} expanded={allTodo} onToggle={() => setAllTodo((a) => !a)} onOpen={(e) => setOpenId(e.id)} />
            ) : null}

            {!isPhone && tab === 'expenses' && todo.length ? (
              <section className="ccr-todos" aria-label="From earlier months">
                <h2 className="ccr-todo-h">From earlier months · {todo.length}</h2>
                <div className="ccr-todo-grid">
                  {todoShown.map((e) => (
                    <button key={e.id} type="button" className={`ccr-todo${e.status === 'missing' ? ' is-miss' : ''}`} onClick={() => setOpenId(e.id)}>
                      <span className="ccr-todo-top"><b>{e.merchant}</b><span className="ccr-amt">{formatMoney(e.cents)}</span></span>
                      <span className="ccr-sub" style={{ fontSize: 13 }}>{usDate(e.date)} · {statusLine(e, categories)}</span>
                    </button>
                  ))}
                </div>
                {todo.length > TODO_SHOWN ? (
                  <button type="button" className="ccr-btn ccr-todo-more" onClick={() => setAllTodo((a) => !a)}>
                    {allTodo ? 'Show fewer' : `Show all ${todo.length}`}
                  </button>
                ) : null}
              </section>
            ) : null}

            {tab === 'waiting' && data.statement ? (
              // One strip per bank, each tying to its own file: the picked bank's when the Card filter names one, else both banks'.
              (data.statement.issuer ? [data.statement.issuer] : filters.bank ? [filters.bank] : [...SCOPE_BANKS]).map((b) => (
                <TieOutStrip key={b} scope={{ issuer: b === 'encore' ? 'encore' : 'amex', month: data.statement!.month }} variant="slim" expenses={data.expenses.filter((e) => onBank(e, b))} refresh={data.expenses}
                  waitingHere={data.waiting.filter((e) => onBank(e, b)).length}
                  onShowLines={(status) => { setStatusRequest({ status, n: Date.now() }); setTab('statements'); }} onUpload={() => { setUploadRequest((n) => n + 1); setTab('statements'); }}
                  onAssignCard={assignCard} onSetUpCards={() => setTab('cards')} />
              ))
            ) : null}

            {remindRows.length && (ticked.length || (isPhone && selecting)) ? (
              <div className="ccr-selbar" role="region" aria-label="Selected receipts">
                <span className="ccr-selbar-info">
                  <b>{ticked.length} selected · {formatMoney(ticked.reduce((sum, e) => sum + (Number(e.cents) || 0), 0))}</b>
                  {canRemind && skipNote(ticked, me?.today || '') ? <span className="ccr-selbar-warn"><Clock size={12} aria-hidden="true" />{skipNote(ticked, me?.today || '')}</span> : null}
                </span>
                <span className="ccr-selbar-acts">
                  {canRemind ? <button type="button" className="ccr-btn gold" disabled={!remindTicked.length} onClick={() => setOpen({ kind: 'remind', expenses: remindTicked })}>Send reminder</button> : null}
                  {!allShown ? <button type="button" className="ccr-btn" onClick={toggleAll}>Select all {remindRows.length}</button> : null}
                </span>
                <button type="button" className="ccr-selbar-x" onClick={clearSelection} aria-label="Clear selection" title="Clear selection"><X size={18} aria-hidden="true" /></button>
              </div>
            ) : null}

            <div className={`ccr-box${data.loading ? ' is-loading' : ''}${isPhone && rows.length ? ' is-flat' : ''}`} aria-busy={data.loading}>
              {rows.length ? (
                <ExpenseList rows={paged} isPhone={isPhone} categories={categories} showHolder={tab === 'waiting' || data.viewAll}
                  shownCents={shown.cents} shownCount={shown.count} onOpen={(e) => setOpenId(e.id)} selection={selection}
                  rowActions={showRowActions ? rowActions : undefined} today={me?.today || ''} quick={quick} />
              ) : (
                <div className="ccr-empty">
                  {data.loading ? <span>Loading…</span> : data.error && tab !== 'waiting' ? (
                    <><h3>Couldn’t load your receipts</h3><span>Check your connection and try again. Your receipts are not lost.</span></>
                  ) : tab === 'waiting' && data.waitingError ? (
                    <span>The receipts waiting for you couldn’t be loaded.</span>
                  ) : base.length || filtered || filters.search ? (
                    <><h3>Nothing matches</h3><span>Clear the search or the filters.</span></>
                  ) : tab === 'waiting' ? (
                    data.waiting.length
                      ? <><h3>Nothing in this group</h3><span>Pick All to see everything waiting for you.</span></>
                      : <><h3>Nothing is waiting for you</h3><span>Receipts you approve, and questions asked of you, show here.</span></>
                  ) : (
                    <>
                      <h3>{tab === 'expenses' && data.statement ? `No receipts answer the ${statementName}` : `No receipts for ${periodName || 'this month'}`}</h3>
                      {canAdd ? <button type="button" className="ccr-btn gold" onClick={() => setOpen({ kind: 'choose' })}><Camera size={16} aria-hidden="true" /> Add receipt</button> : null}
                    </>
                  )}
                </div>
              )}
            </div>
            <Pagination currentPage={pager.currentPage} totalPages={Math.max(1, Math.ceil(rows.length / pager.rowsPerPage))}
              onPageChange={pager.setCurrentPage} rowsPerPage={pager.rowsPerPage} onRowsPerPageChange={pager.setRowsPerPage} totalCount={rows.length}>
              {/* What the status tiles held, now in the pager's bar (Customers has no tiles): each status's money, then the total. */}
              {!isPhone && tab === 'expenses' && totals.count ? (
                <span className="ccr-pg-totals">
                  {STATUSES.filter((s) => totals.byStatus[s.key]!.count).map((s) => (
                    <span key={s.key} title={`${totals.byStatus[s.key]!.count} ${totals.byStatus[s.key]!.count === 1 ? 'expense' : 'expenses'}`}>
                      <span className={`ccr-sdot is-${s.colour}`} aria-hidden="true" />{s.label} <b>{formatMoney(totals.byStatus[s.key]!.cents)}</b>
                    </span>
                  ))}
                  <span className="is-total">{periodRange || data.statement ? 'Total' : `Total for ${data.month ? monthLabel(data.month).split(' ')[0] : 'the month'}`} <b>{formatMoney(totals.cents)}</b></span>
                </span>
              ) : null}
            </Pagination>
          </>
        )}
      </div>

      {canAdd ? (
        <button type="button" className="ccr-fab" aria-label="Add receipt" title="Add receipt" onClick={() => setOpen({ kind: 'choose' })}>
          <Camera size={24} strokeWidth={2.2} aria-hidden="true" />
        </button>
      ) : null}

      {opened ? (
        <ExpenseDrawer
          expense={opened}
          categories={categories}
          today={me?.today || ''}
          canEdit={(opened.mine && canUse && holderMayEdit(opened)) || (canEditAny && anyoneMayEdit(opened)) || (!opened.mine && can(currentUser, CARD_RECEIPTS.MANAGE_CARDS) && managerMayEdit(opened))}
          canVoid={voidableRow(opened)}
          canDelete={canDelete}
          onDelete={() => setOpen({ kind: 'delete', expense: opened })}
          canRemind={canRemind}
          onEdit={() => setOpen({ kind: 'edit', expense: opened })}
          onUploadReceipt={() => setOpen({ kind: 'attach', expense: opened })}
          onVoid={() => setOpen({ kind: 'void', expense: opened })}
          onApprove={async (comment) => {
            const saved = await data.approve(opened, comment);
            say(saved.status === 'approved' ? 'Approved' : 'Approval saved');
            openNext(opened.id);
          }}
          onAnswer={async (text) => { await data.answer(opened, text); say('Answered and approved'); openNext(opened.id); }}
          onSendBack={() => setOpen({ kind: 'sendback', expense: opened })}
          onReturn={async (text) => { await data.returnToAccounting(opened, text); say('Returned to Accounting'); openNext(opened.id); }}
          onAsk={() => setOpen({ kind: 'ask', expense: opened })}
          onWithdrawAsk={async () => { await data.withdrawAsk(opened); say('Question withdrawn'); }}
          onReopen={() => setOpen({ kind: 'reopen', expense: opened })}
          onRemind={() => setOpen({ kind: 'remind', expenses: [opened] })}
          onFillDetails={async (body) => { await data.fillDetails(opened, body); say('Details saved'); }}
          onMarkNoReceipt={canMark ? () => setOpen({ kind: 'noreceipt', expenses: [opened] }) : undefined}
          onUnmarkNoReceipt={canMark ? async () => { await data.unmarkNoReceipt(opened); say('A receipt is needed again'); } : undefined}
          onAcceptChange={async () => { const again = Boolean(opened.chargeChange && opened.chargeChange.now.cents !== opened.cents && (opened.approval || opened.secondApproval)); await data.acceptChange(opened); say(again ? 'Accepted — it needs approving again' : 'Accepted the bank’s change'); }}
          onReleaseChange={async () => { await data.releaseChange(opened); say('Let go — the charge needs its own receipt'); }}
          nearReceipts={data.nearReceipts}
          onUseReceipt={async (receiptId) => {
            const saved = await data.matchToCharge(opened, receiptId);
            say('Matched to the charge');
            // Open the receipt that now answers the charge (in its own month).
            if (tab === 'expenses' && (data.range ? !inRange(saved.date, data.range.from, data.range.to) : monthOf(saved.date) !== data.month)) data.setMonth(monthOf(saved.date));
            setOpenId(saved.id);
          }}
          onClose={() => setOpenId(null)}
          nav={around ? { position: around.position, total: around.total, onPrev: around.prevId ? () => setOpenId(around.prevId) : undefined, onNext: around.nextId ? () => setOpenId(around.nextId) : undefined } : undefined}
          navPaused={open !== null}
        />
      ) : null}

      {open?.kind === 'choose' ? (
        <AddReceiptChoice
          onClose={() => setOpen(null)}
          onCamera={() => setOpen({ kind: 'camera' })}
          onLost={() => setOpen({ kind: 'add', lost: true })}
          onSeveral={canAddSeveral && addHolders.length ? () => setOpen({ kind: 'several' }) : undefined}
          onFiles={(files) => setOpen({ kind: 'add', files })}
        />
      ) : null}

      {open?.kind === 'attach' ? (
        <AddReceiptChoice
          title="Upload receipt"
          onClose={() => setOpen(null)}
          onCamera={() => setOpen({ kind: 'attach-camera', expense: open.expense })}
          onLost={() => setOpen({ kind: 'edit', expense: open.expense, lost: true })}
          onNoReceipt={markable(open.expense) ? () => setOpen({ kind: 'noreceipt', expenses: [open.expense] }) : undefined}
          onFiles={(files) => setOpen({ kind: 'edit', expense: open.expense, files })}
        />
      ) : null}

      {open?.kind === 'attach-camera' ? (
        <CameraCapture onClose={() => setOpen({ kind: 'attach', expense: open.expense })} onFile={(file) => setOpen({ kind: 'edit', expense: open.expense, files: [file] })} />
      ) : null}

      {open?.kind === 'several' ? (
        <BulkReceiptsForm
          holders={addHolders}
          ownCards={me?.cards || []}
          meId={me?.user.id || ''}
          categories={categories}
          today={me?.today || ''}
          upload={data.upload}
          scan={data.scan}
          addOne={data.addOne}
          mergeOne={data.mergeOne}
          onSaved={(text) => { say(text || 'Saved'); data.reload(); }}
          onClose={() => setOpen(null)}
        />
      ) : null}

      {open?.kind === 'camera' ? (
        <CameraCapture onClose={() => setOpen({ kind: 'choose' })} onFile={(file) => setOpen({ kind: 'add', files: [file] })} />
      ) : null}

      {open?.kind === 'add' || open?.kind === 'edit' ? (
        <ExpenseForm
          expense={open.kind === 'edit' ? open.expense : null}
          startLost={Boolean(open.lost)}
          initialFile={open.files?.[0] ?? null}
          initialMore={open.files?.slice(1)}
          cardLabel={me?.card?.label || ''}
          cards={open.kind === 'edit' && !open.expense.mine ? [] : me?.cards || []}
          holders={canAddForOthers ? addHolders : []}
          meId={me?.user.id || ''}
          holderName={me?.user.name || ''}
          categories={categories}
          today={me?.today || ''}
          upload={data.upload}
          scan={data.scan}
          usualCategories={data.usualCategories}
          onClose={() => setOpen(null)}
          onSave={async (body) => {
            const saved = open.kind === 'edit' ? await data.edit(open.expense.id, body, open.expense.updatedAt) : await data.add(body);
            setOpen(null);
            if (tab === 'expenses' && (data.range ? !inRange(saved.date, data.range.from, data.range.to) : monthOf(saved.date) !== data.month)) data.setMonth(monthOf(saved.date));
            say(saved.status === 'waiting' ? 'Sent for approval' : 'Saved');
          }}
          onMerge={open.kind === 'add' ? async (savedId, body) => {
            const saved = await data.mergeOne(savedId, body);
            setOpen(null);
            if (tab === 'expenses' && (data.range ? !inRange(saved.date, data.range.from, data.range.to) : monthOf(saved.date) !== data.month)) data.setMonth(monthOf(saved.date));
            say('Updated the saved receipt');
          } : undefined}
        />
      ) : null}

      {open?.kind === 'export' ? (
        <ExportDialog month={data.month || ''} range={periodRange} statement={data.statement} canExport={canExport} canExportAll={canExportAll} startBank={filters.bank}
          onExport={runExport} onClose={() => setOpen(null)} />
      ) : null}

      {open?.kind === 'audit' ? (
        <AuditDialog today={me?.today || new Date().toISOString().slice(0, 10)} startBank={filters.bank} onClose={() => setOpen(null)} say={say} />
      ) : null}

      {open?.kind === 'void' ? (
        <VoidExpenseForm expense={open.expense} onClose={() => setOpen(null)}
          onVoid={async (reason) => { await data.voidOne(open.expense, reason); setOpen(null); setOpenId(null); say('Expense voided'); }} />
      ) : null}

      {open?.kind === 'ask' ? (
        <AskForm expense={open.expense} loadTargets={data.askTargets} onClose={() => setOpen(null)}
          onAsk={async (to, question) => { await data.ask(open.expense, to, question); setOpen(null); say('Question sent'); }} />
      ) : null}

      {open?.kind === 'sendback' ? (
        <SendBackForm expense={open.expense} onClose={() => setOpen(null)}
          onSendBack={async (comment, reason) => { await data.sendBack(open.expense, comment, reason); setOpen(null); setOpenId(null); say('Sent back'); }} />
      ) : null}

      {open?.kind === 'reopen' ? (
        <ReopenForm expense={open.expense} onClose={() => setOpen(null)}
          onReopen={async (reason) => { await data.reopen(open.expense, reason); setOpen(null); say('Reopened'); }} />
      ) : null}

      {open?.kind === 'remind' ? (
        <RemindDialog expenses={open.expenses} onSend={data.remind}
          onClose={() => { if (open.expenses.length > 1) clearSelection(); setOpen(null); }} />
      ) : null}

      {open?.kind === 'delete' ? (
        <DeleteExpenseForm expense={open.expense} onClose={() => setOpen(null)}
          onDelete={async (reason) => { await data.deleteOne(open.expense, reason); setOpen(null); setOpenId(null); say('Receipt deleted'); }} />
      ) : null}

      {open?.kind === 'noreceipt' ? (
        <NoReceiptForm expenses={open.expenses} categories={categories} loadReasons={loadNoReceiptReasons} onMark={data.markNoReceipt}
          onClose={(marked) => {
            if (marked) { say(`${marked} marked no receipt needed`); if (open.expenses.length > 1) clearSelection(); }
            setOpen(null);
          }} />
      ) : null}

      {open?.kind === 'bulk' ? (
        <BulkReasonForm mode={open.mode} expenses={open.expenses} onClose={() => setOpen(null)} onRun={(reason) => runBulk(open.mode, open.expenses, reason)} />
      ) : null}

      {toast ? <div className="ccr-toast" role="status">{toast}</div> : null}
    </div>
  );
}

/** The Statements tab's month, on its tab row. (The Expenses tab's period is a field in its Filters panel: components/PeriodField.tsx.) */
/**
 * The Statements tab's month: a **statement** month since 2026-12-11 (src/utils/statementMonth.ts) — "‹ November 2026 statement ›"
 * with the statement's period under it ("Amex · Oct 30 – Nov 27") once an upload names one.
 */
function PeriodBar({ month, today, onMonth, statement }: { month: string; today: string; onMonth: (m: string) => void; statement?: string }) {
  return <div className="ccr-month is-statement"><MonthStepper month={month} today={today} onMonth={onMonth} label={`${monthLabel(month)} statement`} sub={statement} /></div>;
}

/** ‹ October 2026 › — no month after this one. */
function MonthStepper({ month, today, onMonth, label, sub }: { month: string; today: string; onMonth: (m: string) => void; label?: string; sub?: string }) {
  const latest = today ? monthOf(today) : month;
  return (
    <>
      <button type="button" className="ccr-round is-small" aria-label="Previous month" onClick={() => onMonth(shiftMonth(month, -1))}><ChevronLeft size={16} /></button>
      {label ? <span className="ccr-month-l"><b>{label}</b>{sub ? <small>{sub}</small> : null}</span> : <span>{monthLabel(month)}</span>}
      <button type="button" className="ccr-round is-small" aria-label="Next month" disabled={month >= latest} onClick={() => onMonth(shiftMonth(month, 1))}><ChevronRight size={16} /></button>
    </>
  );
}
