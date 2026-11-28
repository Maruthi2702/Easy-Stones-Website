import { useState } from 'react';
import FormModal from '../../../components/shared/form/FormModal';
import { canMoveInto, type FolderRef, type TreeNode } from '../../../utils/teamFiles';
import { FolderGlyph } from '../components/FileIcon';
import { useAsyncSubmit } from './useAsyncSubmit';
import type { TeamEntry } from '../teamFilesApi';

type Props = {
    entry: TeamEntry;
    tree: TreeNode[];
    folders: FolderRef[];
    /** Whether the login can change things in a folder (null = the top): the only places it can move to. */
    canWrite: (folderId: string | null) => boolean;
    onMove: (targetId: string | null) => Promise<string | null>;
    onClose: () => void;
};

/**
 * Move to…: the folder tree with every place the item can't go greyed out, using the rule the server checks again
 * (never into itself or its own folders, and not where it already is). Form template, size S.
 */
export default function MoveDialog({ entry, tree, folders, canWrite, onMove, onClose }: Props) {
    const [target, setTarget] = useState<string | null | undefined>(undefined);
    const { saving, error, submit } = useAsyncSubmit(() => onMove(target ?? null), onClose);
    const here = entry.parentId ?? null;
    const item = { _id: entry._id, isFolder: entry.isFolder, parentId: here };
    const allowed = (id: string | null) => canMoveInto(item, id, folders) && canWrite(id);
    const nameOf = (id: string | null) => (id === null ? 'All files' : folders.find((f) => String(f._id) === id)?.name || 'that folder');

    const row = (id: string | null, name: string, depth: number) => {
        const ok = allowed(id);
        const note = !ok ? (!canMoveInto(item, id, folders) ? (id === here ? 'here now' : id === entry._id ? 'itself' : 'inside it') : 'not yours') : '';
        return (
            <li key={id ?? 'top'}>
                <button
                    type="button"
                    className={`tf-move-row${target === id ? ' is-on' : ''}`}
                    style={{ paddingLeft: 10 + depth * 18 }}
                    disabled={!ok || saving}
                    aria-pressed={target === id}
                    onClick={() => setTarget(id)}
                >
                    <FolderGlyph />
                    <span className="tf-move-name">{name}</span>
                    {note && <small>{note}</small>}
                </button>
            </li>
        );
    };
    const nodes = (list: TreeNode[], depth: number): React.ReactNode =>
        list.map((n) => (<span key={n.id} style={{ display: 'contents' }}>{row(n.id, n.name, depth)}{n.children.length > 0 && nodes(n.children, depth + 1)}</span>));

    return (
        <FormModal
            title={`Move “${entry.name}”`}
            size="s"
            submitLabel={target === undefined ? 'Move' : `Move to ${nameOf(target)}`}
            savingLabel="Moving…"
            saving={saving}
            submitDisabled={target === undefined}
            dirtyCount={target === undefined ? 0 : 1}
            onClose={onClose}
            onSubmit={() => { if (target !== undefined) void submit(); }}
        >
            {error ? <p role="alert" className="tf-dialog-error">{error}</p> : null}
            <ul className="tf-move-list" aria-label="Folders">
                {row(null, 'All files', 0)}
                {nodes(tree, 1)}
            </ul>
            {entry.isFolder && <p className="tf-note">A folder can’t go inside itself or its own subfolders; those are greyed out.</p>}
        </FormModal>
    );
}
