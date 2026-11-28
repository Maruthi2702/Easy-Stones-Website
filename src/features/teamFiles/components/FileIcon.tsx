import { Folder } from 'lucide-react';
import { fileKind, kindLabel, type TeamItem } from '../../../utils/teamFiles';

/**
 * An item's icon tile: a gold folder, or the file's type ("PDF", "JPG", "URL") coloured by kind. Decorative: the name
 * beside it says what the item is.
 */
export default function FileIcon({ item, size = 'md' }: { item: Pick<TeamItem, 'isFolder' | 'type' | 'contentType' | 'name'>; size?: 'sm' | 'md' | 'lg' }) {
    const kind = fileKind(item);
    if (kind === 'folder') return <span className={`tf-fold tf-fold-${size}`} aria-hidden="true" />;
    return <span className={`tf-ext tf-ext-${kind} tf-ext-${size}`} aria-hidden="true">{kindLabel(item)}</span>;
}

/** The folder glyph on its own (tree rows, the Move list). */
export function FolderGlyph() {
    return <Folder size={15} className="tf-folder-glyph" aria-hidden="true" />;
}
