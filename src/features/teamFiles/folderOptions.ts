import { pathTo, type FolderRef } from '../../utils/teamFiles';

/** The top of the tree, as a choice's value (a picker can't hold null). */
export const TOP = '';

export type FolderChoice = { value: string; label: string };

/** Every folder as a picker choice, "All files" first, then each by its whole trail ("Price lists › 2026"), A–Z. */
export function folderChoices(folders: FolderRef[], topLabel = 'All files', includeTop = true): FolderChoice[] {
    const named = folders
        .map((f) => ({ value: String(f._id), label: (pathTo(String(f._id), folders) || []).map((c) => c.name).join(' › ') }))
        .filter((c) => c.label)
        .sort((a, b) => a.label.localeCompare(b.label, undefined, { sensitivity: 'base', numeric: true }));
    return includeTop ? [{ value: TOP, label: topLabel }, ...named] : named;
}

/** The trail as one line ("All files › Price lists › 2026"). */
export const trailText = (path: { name: string }[], topLabel = 'All files') => [topLabel, ...path.map((c) => c.name)].join(' › ');
