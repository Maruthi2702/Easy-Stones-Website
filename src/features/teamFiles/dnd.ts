import type { DragEvent } from 'react';

/** The drag type for an item being moved inside Team Files (dragging a file in from the computer is the browser's "Files"). */
export const ENTRY_DRAG = 'application/x-team-file-id';

/** What is being dragged over a drop target: files from the computer, an item from this page, or neither. */
export function dragKind(e: DragEvent): 'files' | 'entry' | null {
    const types = Array.from(e.dataTransfer?.types ?? []);
    if (types.includes('Files')) return 'files';
    if (types.includes(ENTRY_DRAG)) return 'entry';
    return null;
}

/** The files of a drop (folders dragged from the computer have no size and are left out). */
export function droppedFiles(e: DragEvent): File[] {
    return Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type !== '' || f.size > 0);
}
