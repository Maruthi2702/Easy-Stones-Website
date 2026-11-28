import { Copy, Download, ExternalLink, FolderInput, Pencil, Pin, PinOff, Replace, Trash2, FolderOpen } from 'lucide-react';
import type { RowMenuItem } from '../../components/shared/RowMenu';
import type { TeamEntry } from './teamFilesApi';

/** What a row's ⋯ menu (and the preview panel's buttons) can do; each is wired by the page. */
export type EntryHandlers = {
    open: (entry: TeamEntry) => void;
    openFolderOf: (entry: TeamEntry) => void;
    download: (entry: TeamEntry) => void;
    copyLink: (entry: TeamEntry) => void;
    togglePin: (entry: TeamEntry) => void;
    rename: (entry: TeamEntry) => void;
    move: (entry: TeamEntry) => void;
    replace: (entry: TeamEntry) => void;
    remove: (entry: TeamEntry) => void;
};

/**
 * The actions for one item, in the canvas's order: Open, Download, Copy link, Pin — then, only with Manage, Rename, Move,
 * Replace file / Change link and Delete under lines. A View-only login keeps Open, Download and Copy link. `where` adds
 * "Show in folder" for a search result, Pinned or Recent row, which sits away from its own folder.
 */
export function entryActions(entry: TeamEntry, canManage: boolean, h: EntryHandlers, where: 'folder' | 'elsewhere' = 'folder'): RowMenuItem[] {
    const isLink = entry.type === 'link';
    const items: RowMenuItem[] = [{ key: 'open', label: entry.isFolder ? 'Open folder' : isLink ? 'Open link' : 'Open', icon: entry.isFolder ? FolderOpen : ExternalLink, onClick: () => h.open(entry) }];
    if (where === 'elsewhere' && !entry.isFolder) items.push({ key: 'show', label: 'Show in folder', icon: FolderOpen, onClick: () => h.openFolderOf(entry) });
    if (!entry.isFolder && !isLink) items.push({ key: 'download', label: 'Download', icon: Download, onClick: () => h.download(entry) });
    if (!entry.isFolder) items.push({ key: 'copy', label: 'Copy link', icon: Copy, onClick: () => h.copyLink(entry) });
    if (canManage) {
        if (!entry.isFolder) items.push({ key: 'pin', label: entry.pinned ? 'Unpin for the team' : 'Pin for the team', icon: entry.pinned ? PinOff : Pin, onClick: () => h.togglePin(entry) });
        items.push({ key: 'rename', label: 'Rename', icon: Pencil, divider: true, onClick: () => h.rename(entry) });
        items.push({ key: 'move', label: 'Move to…', icon: FolderInput, onClick: () => h.move(entry) });
        if (!entry.isFolder) items.push({ key: 'replace', label: isLink ? 'Change link' : 'Replace file', icon: Replace, onClick: () => h.replace(entry) });
        items.push({ key: 'delete', label: 'Delete…', icon: Trash2, danger: true, divider: true, onClick: () => h.remove(entry) });
    }
    return items;
}
