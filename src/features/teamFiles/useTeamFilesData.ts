import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { buildTree, canMoveInto, sortItems, type Crumb, type TreeNode } from '../../utils/teamFiles';
import * as api from './teamFilesApi';
import type { TeamEntry, TreeFolder } from './teamFilesApi';

/** What the middle panel shows: a folder (or the top), the team's pinned files, or what changed lately. */
export type TeamView = 'folder' | 'pinned' | 'recent';
export type SortBy = 'modified' | 'name';
export type Listing = { status: 'loading' | 'ready' | 'error' | 'gone'; path: Crumb[]; items: TeamEntry[]; message: string };

/** How long the search box waits after typing before it asks the server. */
export const SEARCH_DELAY_MS = 250;

const readUrl = () => {
    const params = new URLSearchParams(window.location.search);
    return { folder: params.get('folder') || null, file: params.get('file') || null };
};

/** Puts the open folder in the address (so Back and a shared link work), keeping the rest of it. */
function writeUrl(folderId: string | null, push: boolean) {
    const url = new URL(window.location.href);
    if (folderId) url.searchParams.set('folder', folderId); else url.searchParams.delete('folder');
    url.searchParams.delete('file');
    if (url.href === window.location.href) return;
    window.history[push ? 'pushState' : 'replaceState'](window.history.state, '', url);
}

export type TeamFilesDataDeps = {
    /** Whether the Team Files page is showing (nothing loads until it is). */
    active: boolean;
    /** Bumped when something changed elsewhere (the socket's `resource_update`), to read again. */
    refreshTrigger: number;
};

/**
 * Sales → Team Files: what the page shows and how it changes. The open folder lives in the address (`?folder=`), the tree,
 * the pinned list and the open folder are read together and again after every change, a search looks in every folder,
 * and each write answers with the server's sentence when it is refused (the dialogs show it).
 */
export function useTeamFilesData({ active, refreshTrigger }: TeamFilesDataDeps) {
    const initial = useMemo(readUrl, []);
    const [folderId, setFolderId] = useState<string | null>(initial.folder);
    const [view, setView] = useState<TeamView>('folder');
    const [listing, setListing] = useState<Listing>({ status: 'loading', path: [], items: [], message: '' });
    const [folders, setFolders] = useState<TreeFolder[]>([]);
    const [topFiles, setTopFiles] = useState(0);
    const [pinned, setPinned] = useState<TeamEntry[]>([]);
    const [recent, setRecent] = useState<TeamEntry[]>([]);
    const [query, setQuery] = useState('');
    const [results, setResults] = useState<{ items: TeamEntry[]; total: number; status: 'loading' | 'ready' | 'error' } | null>(null);
    const [selectedId, setSelectedId] = useState<string | null>(initial.file);
    const [sortBy, setSortBy] = useState<SortBy>('modified');
    const wantedFile = useRef<string | null>(initial.file);
    const seq = useRef(0);

    const searching = query.trim().length > 0;

    const loadFolder = useCallback(async () => {
        const mine = ++seq.current;
        try {
            const found = await api.listFolder(folderId);
            if (mine !== seq.current) return;
            setListing({ status: 'ready', path: found.path, items: found.items, message: '' });
        } catch (error) {
            if (mine !== seq.current) return;
            const e = error as api.TeamFilesError;
            if (e.gone) {
                // A link to a deleted folder opens All files and says so.
                setFolderId(null);
                writeUrl(null, false);
                setListing({ status: 'gone', path: [], items: [], message: e.message });
            } else {
                setListing((was) => ({ ...was, status: 'error', message: e.message }));
            }
        }
    }, [folderId]);

    const loadSide = useCallback(async () => {
        const [tree, pins] = await Promise.allSettled([api.loadTree(), api.loadPinned()]);
        if (tree.status === 'fulfilled') { setFolders(tree.value.folders); setTopFiles(tree.value.topFiles); }
        if (pins.status === 'fulfilled') setPinned(pins.value);
    }, []);

    const loadRecent = useCallback(async () => {
        try { setRecent(await api.loadRecent()); } catch { /* the list keeps what it had */ }
    }, []);

    useEffect(() => {
        if (!active) return;
        void loadFolder();
        void loadSide();
        if (view === 'recent') void loadRecent();
    }, [active, loadFolder, loadSide, loadRecent, view, refreshTrigger]);

    // Search every folder; the box waits for a pause in typing, and a late answer to an old word is ignored.
    useEffect(() => {
        const term = query.trim();
        if (!active || !term) { setResults(null); return undefined; }
        setResults((was) => ({ items: was?.items ?? [], total: was?.total ?? 0, status: 'loading' }));
        let stale = false;
        const timer = window.setTimeout(async () => {
            try {
                const found = await api.searchFiles(term);
                if (!stale) setResults({ ...found, status: 'ready' });
            } catch {
                if (!stale) setResults({ items: [], total: 0, status: 'error' });
            }
        }, SEARCH_DELAY_MS);
        return () => { stale = true; window.clearTimeout(timer); };
    }, [active, query, refreshTrigger]);

    // Back / Forward: the address says which folder.
    useEffect(() => {
        const onPop = () => { setFolderId(readUrl().folder); setView('folder'); setSelectedId(null); };
        window.addEventListener('popstate', onPop);
        return () => window.removeEventListener('popstate', onPop);
    }, []);

    // A shared link names a file: select it once its folder has loaded.
    useEffect(() => {
        if (listing.status === 'ready' && wantedFile.current) {
            const id = wantedFile.current;
            wantedFile.current = null;
            if (listing.items.some((i) => i._id === id)) setSelectedId(id);
        }
    }, [listing]);

    const tree: TreeNode[] = useMemo(() => buildTree(folders), [folders]);
    const totalFiles = useMemo(() => folders.reduce((n, f) => n + f.files, topFiles), [folders, topFiles]);

    /** The rows the middle panel lists now, in the chosen order. */
    const rows: TeamEntry[] = useMemo(() => {
        if (searching) return results?.items ?? [];
        if (view === 'pinned') return pinned;
        if (view === 'recent') return recent;
        return sortItems(listing.items, sortBy);
    }, [searching, results, view, pinned, recent, listing.items, sortBy]);

    const selected = useMemo(
        () => rows.find((r) => r._id === selectedId) ?? pinned.find((r) => r._id === selectedId) ?? null,
        [rows, pinned, selectedId]
    );

    const openFolder = useCallback((id: string | null) => {
        setQuery('');
        setView('folder');
        setSelectedId(null);
        setFolderId(id);
        writeUrl(id, true);
    }, []);

    const openView = useCallback((next: TeamView) => {
        setQuery('');
        setSelectedId(null);
        setView(next);
    }, []);

    const reload = useCallback(async () => {
        await Promise.all([loadFolder(), loadSide(), view === 'recent' ? loadRecent() : Promise.resolve()]);
    }, [loadFolder, loadSide, loadRecent, view]);

    /** Runs a write; answers null when it worked, else the server's sentence for the dialog. */
    const attempt = useCallback(async (run: () => Promise<unknown>): Promise<string | null> => {
        try {
            await run();
            await reload();
            return null;
        } catch (error) {
            return (error as Error).message || 'That didn’t go through. Try again.';
        }
    }, [reload]);

    const createFolder = (name: string, parentId: string | null = folderId) => attempt(() => api.addFolder(name, parentId));
    const addLink = (name: string, url: string, parentId: string | null = folderId) => attempt(() => api.addLink(name, url, parentId));
    const rename = (entry: TeamEntry, name: string) => attempt(() => api.changeEntry(entry._id, { name }));
    const togglePin = (entry: TeamEntry) => attempt(() => api.changeEntry(entry._id, { pinned: !entry.pinned }));
    const remove = (entry: TeamEntry) => attempt(async () => {
        await api.deleteEntry(entry._id);
        if (selectedId === entry._id) setSelectedId(null);
        // Deleting the folder you are standing in goes up one level.
        if (entry.isFolder && listing.path.some((c) => c.id === entry._id)) {
            const at = listing.path.findIndex((c) => c.id === entry._id);
            openFolder(at > 0 ? listing.path[at - 1].id : null);
        }
    });
    const move = (entry: TeamEntry, targetId: string | null) => {
        if (!canMoveInto({ _id: entry._id, isFolder: entry.isFolder, parentId: entry.parentId ?? null }, targetId, folders)) {
            return Promise.resolve('A folder can’t go inside itself or one of its own folders.');
        }
        return attempt(() => api.changeEntry(entry._id, { parentId: targetId }));
    };

    return {
        // where we are
        folderId, view, listing, path: listing.path, query, setQuery, searching, results, sortBy, setSortBy,
        // what there is
        rows, tree, folders, totalFiles, pinned, recent, selected, selectedId, setSelectedId,
        // moving around
        openFolder, openView, reload,
        // changing things
        createFolder, addLink, rename, move, togglePin, remove
    };
}

export type TeamFilesData = ReturnType<typeof useTeamFilesData>;
