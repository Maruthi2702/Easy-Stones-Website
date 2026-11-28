import { useCallback, useMemo, useRef, useState } from 'react';
import type { DragEvent, ReactNode } from 'react';
import { ChevronLeft, FolderPlus, Plus, Search, Upload, X, Link2 } from 'lucide-react';
import useIsPhone from '../../components/shared/form/useIsPhone';
import { canPreviewInline, fileKind, sortItems, type TreeNode } from '../../utils/teamFiles';
import { canChangeAnything, canWriteIn, isMine, isPlaceRoot, orderRoots, parsePlace, placeLabel, viewerOf, writableFolders } from '../../utils/teamFilesScope';
import type { Loose } from '../../types/records';
import * as api from './teamFilesApi';
import type { TeamEntry } from './teamFilesApi';
import { useTeamFilesData } from './useTeamFilesData';
import { useTeamFileUploads } from './useTeamFileUploads';
import useMatchMedia from './useMatchMedia';
import { entryActions, type EntryHandlers } from './rowActions';
import { dragKind, droppedFiles } from './dnd';
import { trailText } from './folderOptions';
import FolderTree from './components/FolderTree';
import FileTable from './components/FileTable';
import FileCards from './components/FileCards';
import FileIcon from './components/FileIcon';
import PreviewPanel, { whereText } from './components/PreviewPanel';
import UploadQueue from './components/UploadQueue';
import ActionSheet from './components/ActionSheet';
import NameDialog from './dialogs/NameDialog';
import MoveDialog from './dialogs/MoveDialog';
import DeleteDialog from './dialogs/DeleteDialog';
import UploadDialog from './dialogs/UploadDialog';
import FileViewer from './components/FileViewer';
import './TeamFiles.css';

export type TeamFilesPageProps = {
    /** The page's menu button (opens the side nav), or null. */
    sidebarToggle: ReactNode;
    /** Who is signed in: which folders they can read and change is worked out from their switches and locations (the server decides again). */
    currentUser: Loose | null | undefined;
    /** Whether the page is showing; nothing loads until it is. */
    active: boolean;
    /** Bumped when something changed elsewhere (the socket), to read again. */
    refreshTrigger: number;
};

type Dialog =
    | { kind: 'upload'; files?: File[]; as?: 'file' | 'link' }
    | { kind: 'new-folder' }
    | { kind: 'rename'; entry: TeamEntry }
    | { kind: 'link'; entry: TeamEntry; url: string }
    | { kind: 'move'; entry: TeamEntry }
    | { kind: 'delete'; entry: TeamEntry };

const flatten = (nodes: TreeNode[]): TreeNode[] => nodes.flatMap((n) => [n, ...flatten(n.children)]);

/**
 * Sales → Team Files (design: the claude.ai artifact "Team Files Page Canvas", https://claude.ai/artifact/NRBYg5zf4Ycw8NCuMrpd97).
 * A folder tree, the open folder, and the selected file's details; search across every folder; Pinned and Recent;
 * drag files in to upload, drag a row onto a folder to move it. Reading needs View Team Files; every change needs Manage
 * (the server checks it again). Rules: src/utils/teamFiles.ts. Data: useTeamFilesData. Uploads: useTeamFileUploads.
 */
export default function TeamFilesPage({ sidebarToggle, currentUser, active, refreshTrigger }: TeamFilesPageProps) {
    const data = useTeamFilesData({ active, refreshTrigger });
    const isPhone = useIsPhone();
    const wide = useMatchMedia('(min-width: 1181px)');
    const [dialog, setDialog] = useState<Dialog | null>(null);
    const [preview, setPreview] = useState<TeamEntry | null>(null);
    const [sheet, setSheet] = useState<'add' | TeamEntry | null>(null);
    const [notice, setNotice] = useState<{ text: string; undo?: () => void } | null>(null);
    const [dragging, setDragging] = useState(false);
    const dragDepth = useRef(0);
    const replaceInput = useRef<HTMLInputElement>(null);
    const replacing = useRef<TeamEntry | null>(null);
    const noticeTimer = useRef<number | undefined>(undefined);

    /** A short message at the bottom; with `undo` it stays longer and offers Undo (a move is easy to do by accident). */
    const say = useCallback((text: string, undo?: () => void) => {
        setNotice({ text, undo });
        window.clearTimeout(noticeTimer.current);
        noticeTimer.current = window.setTimeout(() => setNotice(null), undo ? 9000 : 3500);
    }, []);

    const uploads = useTeamFileUploads({ onUploaded: () => { void data.reload(); } });

    // ── who can change what: by folder, not just "can manage" ────────────────────────────────
    const viewer = useMemo(() => viewerOf(currentUser), [currentUser]);
    const canWrite = useCallback((folderId: string | null) => canWriteIn(currentUser, folderId, data.folders), [currentUser, data.folders]);
    const writable = useMemo(() => writableFolders(currentUser, data.folders), [currentUser, data.folders]);
    const canAdd = canChangeAnything(currentUser);
    // Where Upload and New folder go: the open folder if it is theirs to change, else the first folder that is (their own location's).
    const addTarget: string | null | undefined = canWrite(data.folderId) ? data.folderId : writable[0]?._id;
    const canAddHere = canAdd && addTarget !== undefined;
    const placeNote = useCallback((e: TeamEntry) => (e.isFolder && !e.parentId ? placeLabel(e.scope, viewer) : ''), [viewer]);
    const canChange = useCallback((e: TeamEntry) => canWrite(e.parentId ?? null) && !(e.isFolder && isPlaceRoot(e)), [canWrite]);
    const markOf = useCallback((id: string) => {
        const scope = data.folders.find((f) => String(f._id) === id)?.scope;
        return parsePlace(scope).kind === 'nationwide' ? 'nationwide' as const : isMine(scope, viewer) ? 'mine' as const : '' as const;
    }, [data.folders, viewer]);
    /** The tree's top level in the order people expect: Nation Wide, your location, the rest. */
    const orderedTree = useMemo(() => {
        const scope = new Map(data.folders.map((f) => [String(f._id), f.scope ?? '']));
        return orderRoots(data.tree.map((n) => ({ ...n, scope: scope.get(n.id) })), currentUser);
    }, [data.tree, data.folders, currentUser]);
    /** At the top of All files, the built-in folders come first in that same order; elsewhere the chosen sort. */
    const rows = useMemo(() => {
        if (data.searching || data.view !== 'folder' || data.folderId !== null) return data.rows;
        const byScope = data.rows.filter((r) => r.isFolder && r.scope);
        const rest = sortItems(data.rows.filter((r) => !(r.isFolder && r.scope)), data.sortBy);
        return [...orderRoots(byScope as (TeamEntry & { scope: string })[], currentUser), ...rest];
    }, [data.rows, data.searching, data.view, data.folderId, data.sortBy, currentUser]);

    /** The files Previous / Next step through in the viewer: the pictures and PDFs in the open list. */
    const viewable = useMemo(() => rows.filter((r) => !r.isFolder && canPreviewInline(r)), [rows]);

    const nodes = useMemo(() => flatten(data.tree), [data.tree]);
    const folderName = useCallback((id: string | null) => (id === null ? 'All files' : nodes.find((n) => n.id === id)?.name || data.path.at(-1)?.name || 'this folder'), [nodes, data.path]);
    const here = data.path.at(-1)?.name ?? 'All files';
    const showWhere = data.searching || data.view !== 'folder';

    // ── what each action does ────────────────────────────────────────────────────────────────
    const full = useCallback(async (entry: TeamEntry) => (entry.content !== undefined ? entry : api.getEntry(entry._id)), []);

    const open = useCallback(async (entry: TeamEntry) => {
        if (entry.isFolder) { data.openFolder(entry._id); return; }
        try {
            const item = await full(entry);
            if (item.type === 'link') window.open(item.content, '_blank', 'noopener,noreferrer');
            else setPreview(item);
        } catch (e) { say((e as Error).message); }
    }, [data, full, say]);

    const download = useCallback(async (entry: TeamEntry) => {
        try {
            const item = await full(entry);
            if (item.type === 'link') { window.open(item.content, '_blank', 'noopener,noreferrer'); return; }
            const a = document.createElement('a');
            a.href = api.hrefOf(item.content);
            a.download = item.name || 'download';
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
        } catch (e) { say((e as Error).message); }
    }, [full, say]);

    const copyLink = useCallback(async (entry: TeamEntry) => {
        const text = api.shareUrl(entry.parentId ?? null, entry._id);
        try { await navigator.clipboard.writeText(text); say('Link copied'); } catch { say(text); }
    }, [say]);

    const handlers: EntryHandlers = useMemo(() => ({
        open: (e) => { void open(e); },
        openFolderOf: (e) => { data.openFolder(e.parentId ?? null); data.setSelectedId(e._id); },
        download: (e) => { void download(e); },
        copyLink: (e) => { void copyLink(e); },
        togglePin: async (e) => { const problem = await data.togglePin(e); say(problem || (e.pinned ? 'Unpinned' : 'Pinned for the team')); },
        rename: (e) => setDialog({ kind: 'rename', entry: e }),
        move: (e) => setDialog({ kind: 'move', entry: e }),
        replace: async (e) => {
            if (e.type === 'link') {
                try { setDialog({ kind: 'link', entry: e, url: (await full(e)).content || '' }); } catch (err) { say((err as Error).message); }
            } else { replacing.current = e; replaceInput.current?.click(); }
        },
        remove: (e) => setDialog({ kind: 'delete', entry: e })
    }), [open, download, copyLink, data, say, full]);

    const sendReplacement = async (file: File | undefined) => {
        const entry = replacing.current;
        replacing.current = null;
        if (!file || !entry) return;
        say(`Replacing “${entry.name}”…`);
        try { await api.sendFile({ file, name: entry.name, parentId: null, replaceId: entry._id }, () => {}); await data.reload(); say('File replaced'); } catch (e) { say((e as Error).message); }
    };

    const dropFiles = useCallback((files: File[], folderId: string | null) => {
        if (!canWrite(folderId) || files.length === 0) return;
        uploads.add(files.map((file) => ({ file })), folderId, folderName(folderId));
    }, [canWrite, uploads, folderName]);

    const dropEntry = useCallback(async (entryId: string, folderId: string | null) => {
        const entry = data.rows.find((r) => r._id === entryId);
        if (!entry || !canChange(entry)) return;
        const from = entry.parentId ?? null;
        const problem = await data.move(entry, folderId);
        if (problem) { say(problem); return; }
        say(`Moved “${entry.name}” to ${folderName(folderId)}`, () => {
            void data.move({ ...entry, parentId: folderId }, from).then((back) => say(back || `Moved back to ${folderName(from)}`));
        });
    }, [data, say, folderName, canChange]);

    // Files dragged over the open folder light up the whole panel; one dropped here uploads to this folder.
    const canDropHere = canWrite(data.folderId) && data.view === 'folder' && !data.searching;
    const panelDrag = canDropHere ? {
        onDragEnter: (e: DragEvent) => { if (dragKind(e) === 'files') { dragDepth.current += 1; setDragging(true); } },
        onDragOver: (e: DragEvent) => { if (dragKind(e) === 'files') e.preventDefault(); },
        onDragLeave: (e: DragEvent) => { if (dragKind(e) === 'files') { dragDepth.current = Math.max(0, dragDepth.current - 1); if (dragDepth.current === 0) setDragging(false); } },
        onDrop: (e: DragEvent) => {
            if (dragKind(e) !== 'files') return;
            e.preventDefault();
            dragDepth.current = 0;
            setDragging(false);
            dropFiles(droppedFiles(e), data.folderId);
        }
    } : {};

    // ── pieces of the page ───────────────────────────────────────────────────────────────────
    const heading = data.searching
        ? (data.results?.status === 'loading' && !data.results.items.length ? 'Searching…' : `${data.results?.total ?? 0} ${data.results?.total === 1 ? 'file matches' : 'files match'} “${data.query.trim()}”`)
        : data.view === 'pinned' ? 'Pinned for the team' : data.view === 'recent' ? 'Recently changed' : '';

    const crumbs = (
        <nav className="tf-crumbs" aria-label="Where you are">
            {data.searching || data.view !== 'folder' ? (
                <><span className="tf-crumb-label">{heading}</span>
                    {data.view !== 'folder' && !data.searching && <button type="button" className="tf-link-btn" onClick={() => data.openFolder(data.folderId)}>Back to {here}</button>}</>
            ) : (
                <>
                    {isPhone && data.path.length > 0 && (
                        <button type="button" className="tf-up-btn" onClick={() => data.openFolder(data.path.length > 1 ? data.path.at(-2)!.id : null)}><ChevronLeft size={16} /> {data.path.length > 1 ? data.path.at(-2)!.name : 'All files'}</button>
                    )}
                    {!isPhone && (
                        <>
                            {data.path.length === 0 ? <b>All files</b> : <button type="button" className="tf-link-btn" onClick={() => data.openFolder(null)}>All files</button>}
                            {data.path.map((c, i) => (
                                <span key={c.id} className="tf-crumb">
                                    <span aria-hidden="true">›</span>
                                    {i === data.path.length - 1 ? <b aria-current="page">{c.name}</b> : <button type="button" className="tf-link-btn" onClick={() => data.openFolder(c.id)}>{c.name}</button>}
                                </span>
                            ))}
                        </>
                    )}
                    {isPhone && data.path.length === 0 && <b>All files</b>}
                    {isPhone && data.path.length > 0 && <b className="tf-crumb-here">{here}</b>}
                    {canAdd && data.listing.status === 'ready' && !canWrite(data.folderId) && <span className="tf-readonly">View only here</span>}
                </>
            )}
        </nav>
    );

    const loading = !data.searching && data.view === 'folder' && data.listing.status === 'loading';
    const searchWaiting = data.searching && data.results?.status === 'loading' && !data.results.items.length;
    const empty = data.rows.length === 0 && !loading && !searchWaiting;

    let emptyState: ReactNode = null;
    if (empty) {
        if (data.searching) emptyState = <p>No files match “{data.query.trim()}”. Search looks at names in every folder.</p>;
        else if (data.view === 'pinned') emptyState = <><b>Nothing pinned yet</b><p>{canAdd ? 'Pin a file from its ⋯ menu and everyone who can read it finds it here.' : 'Files your team pins show up here.'}</p></>;
        else if (data.view === 'recent') emptyState = <p>Nothing has been added yet.</p>;
        else emptyState = (
            <>
                <span className="tf-fold tf-fold-lg" aria-hidden="true" />
                <b>Nothing in {here} yet</b>
                <p>{canWrite(data.folderId) ? 'Drop files here, or upload a file or a link.' : 'Nothing has been added here yet.'}</p>
                {canWrite(data.folderId) && <button type="button" className="tf-btn tf-btn-primary" onClick={() => setDialog({ kind: 'upload' })}><Upload size={15} /> Upload</button>}
            </>
        );
    }

    const sheetEntry = sheet && sheet !== 'add' ? sheet : null;
    const addItems = [
        { key: 'file', label: 'Upload a file', icon: Upload, onClick: () => setDialog({ kind: 'upload' }) },
        { key: 'link', label: 'Add a link', icon: Link2, onClick: () => setDialog({ kind: 'upload', as: 'link' }) },
        { key: 'folder', label: 'New folder', icon: FolderPlus, onClick: () => setDialog({ kind: 'new-folder' }) }
    ];

    return (
        <div className="sales-dashboard-v2 tf-page">
            <div className="dashboard-header-v2">
                <div className="dashboard-header-content">
                    <div className="dashboard-left-section">
                        {sidebarToggle}
                        <div className="dashboard-title-group">
                            <h1>Team Files</h1>
                            <div className="dashboard-breadcrumbs">Folders and files shared with the whole team</div>
                        </div>
                    </div>
                </div>
            </div>

            <div className="tf">
                <div className="tf-toolbar">
                    <div className="tf-search">
                        <Search size={16} aria-hidden="true" />
                        <input
                            type="search"
                            className="no-capitalize"
                            placeholder="Search all files"
                            aria-label="Search all files"
                            value={data.query}
                            onChange={(e) => data.setQuery(e.target.value)}
                            onKeyDown={(e) => { if (e.key === 'Escape') data.setQuery(''); }}
                        />
                        {data.query && <button type="button" className="tf-x" aria-label="Clear search" onClick={() => data.setQuery('')}><X size={14} /></button>}
                    </div>
                    {canAddHere && !isPhone && (
                        <>
                            <button type="button" className="tf-btn" onClick={() => setDialog({ kind: 'new-folder' })}><FolderPlus size={15} /> New folder</button>
                            <button type="button" className="tf-btn tf-btn-primary" onClick={() => setDialog({ kind: 'upload' })}><Upload size={15} /> Upload</button>
                        </>
                    )}
                </div>

                <div className="tf-body">
                    {!isPhone && (
                        <FolderTree
                            tree={orderedTree} folderId={data.folderId} path={data.path} view={data.view}
                            totalFiles={data.totalFiles} pinnedCount={data.pinned.length} canWrite={canWrite} markOf={markOf}
                            onOpenFolder={data.openFolder} onOpenView={data.openView}
                            onDropFiles={dropFiles} onDropEntry={(id, to) => { void dropEntry(id, to); }}
                        />
                    )}

                    <div className={`tf-main${dragging ? ' is-dragging' : ''}`} {...panelDrag}>
                        {crumbs}
                        {data.listing.status === 'gone' && !data.searching && data.view === 'folder' && (
                            <p className="tf-gone" role="status">{data.listing.message} Showing <b>All files</b>.</p>
                        )}
                        {data.listing.status === 'error' && !data.searching && data.view === 'folder' && (
                            <p className="tf-gone tf-gone-error" role="alert">{data.listing.message} <button type="button" className="tf-link-btn" onClick={() => { void data.reload(); }}>Retry</button></p>
                        )}

                        <UploadQueue jobs={uploads.jobs} onRetry={uploads.retry} onDismiss={uploads.dismiss} onClearDone={uploads.clearDone} />

                        {loading || searchWaiting ? (
                            <div className="tf-skeleton" aria-busy="true" aria-label="Loading">{[70, 55, 62, 48].map((w) => <div key={w} className="tf-skel-row"><span className="tf-skel-tile" /><span className="tf-skel" style={{ width: `${w}%` }} /></div>)}</div>
                        ) : empty ? (
                            <div className="tf-empty">{emptyState}</div>
                        ) : isPhone ? (
                            <FileCards rows={rows} placeNote={placeNote} showWhere={showWhere} onOpen={(e) => { void open(e); }} onMore={setSheet} />
                        ) : (
                            <FileTable
                                rows={rows} canWrite={canWrite} placeNote={placeNote} selectedId={wide ? data.selectedId : null} showWhere={showWhere}
                                sortBy={data.sortBy} onSort={data.setSortBy}
                                onSelect={(e) => (wide ? data.setSelectedId(e._id) : void open(e))}
                                onOpen={(e) => { void open(e); }} handlers={handlers}
                                onDropFiles={dropFiles} onDropEntry={(id, to) => { void dropEntry(id, to); }}
                            />
                        )}

                        {canDropHere && !empty && !isPhone && <p className="tf-dropline">Drop files here to upload them to <b>{here}</b></p>}
                        {dragging && <div className="tf-dropzone" aria-hidden="true"><b>Drop to upload</b><span>to {here}</span></div>}
                    </div>

                    {wide && (
                        <PreviewPanel
                            entry={data.selected && !data.selected.isFolder ? data.selected : null}
                            canManage={Boolean(data.selected) && canChange(data.selected!)}
                            where={data.selected ? whereText(data.selected, data.path) : ''}
                            onOpen={handlers.open} onDownload={handlers.download} onCopyLink={handlers.copyLink} onTogglePin={handlers.togglePin}
                        />
                    )}
                </div>
            </div>

            {isPhone && canAddHere && (
                <button type="button" className="tf-fab" aria-label="Upload or new folder" onClick={() => setSheet('add')}><Plus size={26} /></button>
            )}

            {notice && (
                <p className="tf-notice" role="status">
                    {notice.text}
                    {notice.undo && <button type="button" className="tf-notice-undo" onClick={() => { const undo = notice.undo; setNotice(null); undo?.(); }}>Undo</button>}
                </p>
            )}
            <input ref={replaceInput} type="file" hidden onChange={(e) => { void sendReplacement(e.target.files?.[0]); e.target.value = ''; }} />

            {sheet === 'add' && <ActionSheet title="Add" items={addItems} onClose={() => setSheet(null)} />}
            {sheetEntry && (
                <ActionSheet
                    title={sheetEntry.name}
                    header={<><FileIcon item={sheetEntry} /><div><b>{sheetEntry.name}</b><small>{trailText(sheetEntry.path ?? data.path)}</small></div></>}
                    items={entryActions(sheetEntry, canChange(sheetEntry), handlers, showWhere ? 'elsewhere' : 'folder')}
                    onClose={() => setSheet(null)}
                />
            )}

            {dialog?.kind === 'upload' && (
                <UploadDialog
                    folders={writable} allowTop={canWrite(null)} folderId={addTarget ?? null} initialFiles={dialog.files} initialKind={dialog.as}
                    onFiles={(items, parentId) => uploads.add(items, parentId, folderName(parentId))}
                    onLink={async (name, url, parentId) => { const problem = await data.addLink(name, url, parentId); if (!problem) say('Link added'); return problem; }}
                    onClose={() => setDialog(null)}
                />
            )}
            {dialog?.kind === 'new-folder' && (
                <NameDialog mode="new-folder" where={folderName(addTarget ?? null)} onSave={(name) => data.createFolder(name, addTarget ?? null)} onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === 'rename' && (
                <NameDialog mode={dialog.entry.isFolder ? 'rename-folder' : 'rename'} initialName={dialog.entry.name} onSave={(name) => data.rename(dialog.entry, name)} onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === 'link' && (
                <NameDialog mode="link" initialUrl={dialog.url} onSave={async (_n, url) => { try { await api.replaceLink(dialog.entry._id, url); await data.reload(); return null; } catch (e) { return (e as Error).message; } }} onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === 'move' && (
                <MoveDialog entry={dialog.entry} tree={orderedTree} folders={data.folders} canWrite={canWrite} onMove={async (to) => {
                    const entry = dialog.entry;
                    const from = entry.parentId ?? null;
                    const problem = await data.move(entry, to);
                    if (!problem) {
                        say(`Moved “${entry.name}” to ${folderName(to)}`, () => {
                            void data.move({ ...entry, parentId: to }, from).then((back) => say(back || `Moved back to ${folderName(from)}`));
                        });
                    }
                    return problem;
                }} onClose={() => setDialog(null)} />
            )}
            {dialog?.kind === 'delete' && (
                <DeleteDialog entry={dialog.entry} onDelete={() => data.remove(dialog.entry)} onClose={() => setDialog(null)} />
            )}

            {preview && fileKind(preview) !== 'folder' && (
                <FileViewer
                    entry={preview} where={whereText(preview, data.path)} siblings={viewable}
                    onStep={(e) => { void open(e); }} onDownload={(e) => { void download(e); }} onClose={() => setPreview(null)}
                />
            )}
        </div>
    );
}
