import { MoreHorizontal, Star } from 'lucide-react';
import { formatDate } from '../../../utils/dateUtils';
import { formatSize, modifiedOf } from '../../../utils/teamFiles';
import type { TeamEntry } from '../teamFilesApi';
import { trailText } from '../folderOptions';
import FileIcon from './FileIcon';

export type FileCardsProps = {
    rows: TeamEntry[];
    showWhere: boolean;
    placeNote: (entry: TeamEntry) => string;
    onOpen: (entry: TeamEntry) => void;
    /** The row's ⋯: opens the sheet of actions. */
    onMore: (entry: TeamEntry) => void;
};

/** One line under a phone row: when, who, how big (a folder says how many files). */
const lineOf = (e: TeamEntry, showWhere: boolean, note: string) => {
    if (note) return note;
    if (showWhere && e.path) return trailText(e.path);
    if (e.isFolder) return `${e.files ?? 0} ${e.files === 1 ? 'file' : 'files'}`;
    return [formatDate(modifiedOf(e), { month: 'short', day: 'numeric' }), e.updatedByName || e.uploadedByName, e.type === 'link' ? 'link' : formatSize(e.size)].filter((p) => p && p !== '—').join(' · ');
};

/** The phone's list: tap a folder to go in, a file to open it, ⋯ for the rest. The tree is gone; the trail leads back up. */
export default function FileCards({ rows, showWhere, placeNote, onOpen, onMore }: FileCardsProps) {
    return (
        <ul className="tf-cards">
            {rows.map((entry) => (
                <li key={entry._id} className="tf-card">
                    <button type="button" className="tf-card-main" onClick={() => onOpen(entry)}>
                        <FileIcon item={entry} />
                        <span className="tf-card-text">
                            <b>{entry.name}</b>
                            <small>{lineOf(entry, showWhere, placeNote(entry))}</small>
                        </span>
                        {entry.pinned && !entry.isFolder && <Star size={13} className="tf-star" aria-label="Pinned" />}
                    </button>
                    <button type="button" className="tf-card-more" aria-label={`More for ${entry.name}`} onClick={() => onMore(entry)}><MoreHorizontal size={18} /></button>
                </li>
            ))}
        </ul>
    );
}
