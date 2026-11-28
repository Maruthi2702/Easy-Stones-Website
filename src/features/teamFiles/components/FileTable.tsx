import { useState } from 'react';
import type { DragEvent, KeyboardEvent } from 'react';
import { ArrowDown, Star } from 'lucide-react';
import RowMenu from '../../../components/shared/RowMenu';
import { formatDate } from '../../../utils/dateUtils';
import { formatSize, modifiedOf } from '../../../utils/teamFiles';
import type { SortBy } from '../useTeamFilesData';
import type { TeamEntry } from '../teamFilesApi';
import { entryActions, type EntryHandlers } from '../rowActions';
import { dragKind, droppedFiles, ENTRY_DRAG } from '../dnd';
import { trailText } from '../folderOptions';
import FileIcon from './FileIcon';

export type FileTableProps = {
    rows: TeamEntry[];
    /** Whether the login can change things in a folder (null = the top). */
    canWrite: (folderId: string | null) => boolean;
    /** The line under a built-in top-level folder ("Shared with everyone"), or ''. */
    placeNote: (entry: TeamEntry) => string;
    selectedId: string | null;
    /** Search, Pinned and Recent rows sit away from their own folder, so each says where. */
    showWhere: boolean;
    sortBy: SortBy;
    onSort: (by: SortBy) => void;
    onSelect: (entry: TeamEntry) => void;
    onOpen: (entry: TeamEntry) => void;
    handlers: EntryHandlers;
    onDropFiles: (files: File[], folderId: string | null) => void;
    onDropEntry: (entryId: string, folderId: string | null) => void;
};

const subline = (e: TeamEntry, showWhere: boolean, note: string) => {
    if (note) return note;
    if (showWhere && e.path) return trailText(e.path);
    if (e.type === 'link') return 'Link · opens in a new tab';
    if (e.isFolder) return `${e.files ?? 0} ${e.files === 1 ? 'file' : 'files'}`;
    return '';
};

/**
 * The open folder as a table (Name, Modified, By, Size, ⋯). A click selects (and previews); a double click or Enter opens;
 * a folder row opens the folder. With Manage a row can be dragged to a folder, and files dropped on a folder row upload there.
 */
export default function FileTable({ rows, canWrite, placeNote, selectedId, showWhere, sortBy, onSort, onSelect, onOpen, handlers, onDropFiles, onDropEntry }: FileTableProps) {
    const [over, setOver] = useState<string | null>(null);

    const rowKeys = (entry: TeamEntry) => (e: KeyboardEvent) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === 'Enter') { e.preventDefault(); onOpen(entry); }
        else if (e.key === ' ') { e.preventDefault(); onSelect(entry); }
    };
    const dropOnFolder = (entry: TeamEntry) => entry.isFolder && canWrite(entry._id) ? {
        onDragOver: (e: DragEvent) => { if (dragKind(e)) { e.preventDefault(); setOver(entry._id); } },
        onDragLeave: () => setOver((now) => (now === entry._id ? null : now)),
        onDrop: (e: DragEvent) => {
            const kind = dragKind(e);
            if (!kind) return;
            e.preventDefault(); e.stopPropagation(); setOver(null);
            if (kind === 'files') onDropFiles(droppedFiles(e), entry._id);
            else if (e.dataTransfer.getData(ENTRY_DRAG) !== entry._id) onDropEntry(e.dataTransfer.getData(ENTRY_DRAG), entry._id);
        }
    } : {};

    /** Whether this item can be changed: its folder is the login's to change, and it isn't a built-in folder. */
    const changeable = (entry: TeamEntry) => canWrite(entry.parentId ?? null) && !(entry.isFolder && entry.scope);
    return (
        <div className="tf-scroll">
            <table className="tf-table">
                <thead>
                    <tr>
                        <th scope="col"><button type="button" className="tf-th-btn" onClick={() => onSort('name')} aria-sort={sortBy === 'name' ? 'ascending' : undefined}>Name{sortBy === 'name' && <ArrowDown size={12} />}</button></th>
                        <th scope="col"><button type="button" className="tf-th-btn" onClick={() => onSort('modified')} aria-sort={sortBy === 'modified' ? 'descending' : undefined}>Modified{sortBy === 'modified' && <ArrowDown size={12} />}</button></th>
                        <th scope="col" className="tf-col-by">By</th>
                        <th scope="col" className="tf-col-size">Size</th>
                        <th scope="col"><span className="tf-sr">Actions</span></th>
                    </tr>
                </thead>
                <tbody>
                    {rows.map((entry) => (
                        <tr
                            key={entry._id}
                            className={`tf-row${selectedId === entry._id ? ' is-sel' : ''}${over === entry._id ? ' is-drop' : ''}`}
                            tabIndex={0}
                            aria-selected={selectedId === entry._id}
                            draggable={changeable(entry)}
                            onDragStart={(e) => { e.dataTransfer.setData(ENTRY_DRAG, entry._id); e.dataTransfer.effectAllowed = 'move'; }}
                            onClick={() => (entry.isFolder ? onOpen(entry) : onSelect(entry))}
                            onDoubleClick={() => onOpen(entry)}
                            onKeyDown={rowKeys(entry)}
                            {...dropOnFolder(entry)}
                        >
                            <td>
                                <div className="tf-name">
                                    <FileIcon item={entry} />
                                    <div className="tf-name-text">
                                        <span className="tf-name-main" title={entry.name}>{entry.name}</span>
                                        {entry.pinned && !entry.isFolder && <small className="tf-pinned-tag"><Star size={11} aria-hidden="true" /> Pinned</small>}
                                        {subline(entry, showWhere, placeNote(entry)) && <small>{subline(entry, showWhere, placeNote(entry))}</small>}
                                    </div>
                                </div>
                            </td>
                            <td className="tf-dim">{formatDate(modifiedOf(entry))}</td>
                            <td className="tf-col-by">{entry.updatedByName || entry.uploadedByName || '—'}</td>
                            <td className="tf-dim tf-col-size">{entry.isFolder ? '' : formatSize(entry.size)}</td>
                            <td className="tf-col-actions" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
                                <RowMenu label={`More for ${entry.name}`} items={entryActions(entry, changeable(entry), handlers, showWhere ? 'elsewhere' : 'folder')} />
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
    );
}
