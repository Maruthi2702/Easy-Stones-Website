import { useEffect, useState } from 'react';
import type { DragEvent } from 'react';
import { ChevronDown, ChevronRight, Clock, Globe, Star } from 'lucide-react';
import type { Crumb, TreeNode } from '../../../utils/teamFiles';
import type { TeamView } from '../useTeamFilesData';
import { dragKind, droppedFiles, ENTRY_DRAG } from '../dnd';
import { FolderGlyph } from './FileIcon';

export type FolderTreeProps = {
    tree: TreeNode[];
    folderId: string | null;
    path: Crumb[];
    view: TeamView;
    totalFiles: number;
    pinnedCount: number;
    /** Whether the login can change things in a folder (null = the top); only those take drops. */
    canWrite: (folderId: string | null) => boolean;
    /** A top-level folder's mark: Nation Wide, or the login's own location. */
    markOf: (folderId: string) => 'nationwide' | 'mine' | '';
    onOpenFolder: (id: string | null) => void;
    onOpenView: (view: TeamView) => void;
    /** Files dragged in from the computer, dropped on a folder (null = All files). */
    onDropFiles: (files: File[], folderId: string | null) => void;
    /** An item dragged from the list, dropped on a folder (null = All files). */
    onDropEntry: (entryId: string, folderId: string | null) => void;
};

/**
 * The folder tree on the left: Pinned, Recent, then All files with every folder and its count (files inside it and its
 * subfolders). Anything can be dropped on a folder here: files from the computer upload there, and a row from the list moves there.
 */
export default function FolderTree({ tree, folderId, path, view, totalFiles, pinnedCount, canWrite, markOf, onOpenFolder, onOpenView, onDropFiles, onDropEntry }: FolderTreeProps) {
    const [open, setOpen] = useState<Set<string>>(new Set());
    const [over, setOver] = useState<string | null | undefined>(undefined);

    // The folders above the open one stay open, so the tree always shows where you are.
    useEffect(() => {
        if (path.length) setOpen((was) => new Set([...was, ...path.map((c) => c.id)]));
    }, [path]);

    const toggle = (id: string) => setOpen((was) => { const next = new Set(was); if (next.has(id)) next.delete(id); else next.add(id); return next; });

    const dropProps = (target: string | null) => canWrite(target) ? {
        onDragOver: (e: DragEvent) => { if (dragKind(e)) { e.preventDefault(); e.dataTransfer.dropEffect = dragKind(e) === 'files' ? 'copy' : 'move'; setOver(target); } },
        onDragLeave: () => setOver((now) => (now === target ? undefined : now)),
        onDrop: (e: DragEvent) => {
            const kind = dragKind(e);
            if (!kind) return;
            e.preventDefault();
            e.stopPropagation();
            setOver(undefined);
            if (kind === 'files') onDropFiles(droppedFiles(e), target);
            else onDropEntry(e.dataTransfer.getData(ENTRY_DRAG), target);
        }
    } : {};

    const here = view === 'folder' ? folderId : undefined;
    const row = (node: TreeNode, depth: number): React.ReactNode => {
        const expanded = open.has(node.id);
        const hasKids = node.children.length > 0;
        return (
            <li key={node.id}>
                <div className={`tf-t${here === node.id ? ' is-on' : ''}${over === node.id ? ' is-drop' : ''}`} style={{ paddingLeft: 6 + depth * 16 }} {...dropProps(node.id)}>
                    {hasKids
                        ? <button type="button" className="tf-caret" aria-label={`${expanded ? 'Collapse' : 'Expand'} ${node.name}`} aria-expanded={expanded} onClick={() => toggle(node.id)}>{expanded ? <ChevronDown size={14} /> : <ChevronRight size={14} />}</button>
                        : <span className="tf-caret" aria-hidden="true" />}
                    <button type="button" className="tf-t-main" aria-current={here === node.id ? 'page' : undefined} onClick={() => onOpenFolder(node.id)}>
                        {markOf(node.id) === 'nationwide' ? <Globe size={15} className="tf-folder-glyph" aria-hidden="true" /> : <FolderGlyph />}
                        <span className="tf-t-name">{node.name}</span>
                        {markOf(node.id) === 'mine' && <span className="tf-mine">Yours</span>}
                        <small>{node.totalFiles}</small>
                    </button>
                </div>
                {hasKids && expanded && <ul>{node.children.map((c) => row(c, depth + 1))}</ul>}
            </li>
        );
    };

    return (
        <nav className="tf-tree" aria-label="Folders">
            <button type="button" className={`tf-t tf-t-flat${view === 'pinned' ? ' is-on' : ''}`} aria-current={view === 'pinned' ? 'page' : undefined} onClick={() => onOpenView('pinned')}>
                <Star size={15} aria-hidden="true" className="tf-star" /><span className="tf-t-name">Pinned</span><small>{pinnedCount}</small>
            </button>
            <button type="button" className={`tf-t tf-t-flat${view === 'recent' ? ' is-on' : ''}`} aria-current={view === 'recent' ? 'page' : undefined} onClick={() => onOpenView('recent')}>
                <Clock size={15} aria-hidden="true" /><span className="tf-t-name">Recent</span>
            </button>
            <hr />
            <ul>
                <li>
                    <div className={`tf-t${here === null ? ' is-on' : ''}${over === null ? ' is-drop' : ''}`} {...dropProps(null)}>
                        <span className="tf-caret" aria-hidden="true" />
                        <button type="button" className="tf-t-main" aria-current={here === null ? 'page' : undefined} onClick={() => onOpenFolder(null)}>
                            <FolderGlyph /><span className="tf-t-name">All files</span><small>{totalFiles}</small>
                        </button>
                    </div>
                    <ul>{tree.map((n) => row(n, 1))}</ul>
                </li>
            </ul>
        </nav>
    );
}
