import { useEffect, useRef, useState } from 'react';
import { Copy, Download, ExternalLink, Pin, PinOff } from 'lucide-react';
import { formatDate } from '../../../utils/dateUtils';
import { fileKind, formatSize, modifiedOf } from '../../../utils/teamFiles';
import { renderPdfPages, PDF_THUMBNAIL } from '../../../components/shared/viewer/renderPdfPages';
import { getEntry, hrefOf, type TeamEntry } from '../teamFilesApi';
import { trailText } from '../folderOptions';
import FileIcon from './FileIcon';

export type PreviewPanelProps = {
    entry: TeamEntry | null;
    canManage: boolean;
    /** Where the file sits, as a trail (the list rows may not carry it). */
    where: string;
    onOpen: (entry: TeamEntry) => void;
    onDownload: (entry: TeamEntry) => void;
    onCopyLink: (entry: TeamEntry) => void;
    onTogglePin: (entry: TeamEntry) => void;
};

/**
 * The right-hand panel on a wide screen: the selected file's picture (an image shows itself; the rest show their icon), its
 * details and Open / Download / Copy link, with Pin for people who can manage. A file's content isn't in the list, so a
 * picture is fetched only for the one selected.
 */
export default function PreviewPanel({ entry, canManage, where, onOpen, onDownload, onCopyLink, onTogglePin }: PreviewPanelProps) {
    const [src, setSrc] = useState('');
    const [drawn, setDrawn] = useState(false);
    const pdfHost = useRef<HTMLDivElement>(null);
    const id = entry?._id;
    const isImage = entry ? fileKind(entry) === 'image' : false;
    const isPdf = entry ? fileKind(entry) === 'pdf' : false;

    useEffect(() => {
        setSrc('');
        if (!id || !isImage) return undefined;
        let stale = false;
        getEntry(id).then((full) => { if (!stale) setSrc(hrefOf(full.content)); }).catch(() => { /* the icon stays */ });
        return () => { stale = true; };
    }, [id, isImage]);

    // A PDF shows its first page (drawn here); if it can't be read the icon stays.
    useEffect(() => {
        setDrawn(false);
        pdfHost.current?.replaceChildren();
        if (!id || !isPdf) return undefined;
        let stale = false;
        getEntry(id)
            .then((full) => renderPdfPages(hrefOf(full.content), () => !stale, { ...PDF_THUMBNAIL, label: full.name, className: 'tf-pv-canvas' }))
            .then((pages) => { if (!stale && pages.length) { pdfHost.current?.replaceChildren(...pages); setDrawn(true); } })
            .catch(() => { /* the icon stays */ });
        return () => { stale = true; };
    }, [id, isPdf]);

    if (!entry) {
        return (
            <aside className="tf-preview tf-preview-empty" aria-label="Preview">
                <p>Select a file to see its details here.</p>
                <p className="tf-note">A double click (or Enter) opens it.</p>
            </aside>
        );
    }

    const kind = fileKind(entry);
    const isLink = entry.type === 'link';
    return (
        <aside className="tf-preview" aria-label="Preview">
            <div className="tf-pv-pic">
                {src ? <img src={src} alt={entry.name} /> : !drawn && <FileIcon item={entry} size="lg" />}
                <div ref={pdfHost} className="tf-pv-pdf" hidden={!drawn} />
            </div>
            <h3 className="tf-pv-title">{entry.name}</h3>
            <dl className="tf-meta">
                <dt>Type</dt><dd>{isLink ? 'Link' : `${kind === 'file' ? 'File' : kind.toUpperCase()}${entry.size ? ` · ${formatSize(entry.size)}` : ''}`}</dd>
                <dt>Folder</dt><dd>{where}</dd>
                <dt>Added</dt><dd>{formatDate(entry.createdAt)}{entry.uploadedByName ? ` by ${entry.uploadedByName}` : ''}</dd>
                {entry.updatedAt && <><dt>Changed</dt><dd>{formatDate(modifiedOf(entry))}{entry.updatedByName ? ` by ${entry.updatedByName}` : ''}</dd></>}
                {entry.pinned && <><dt>Pinned</dt><dd>Yes, for everyone</dd></>}
            </dl>
            <div className="tf-pv-actions">
                <button type="button" className="tf-btn tf-btn-primary" onClick={() => onOpen(entry)}><ExternalLink size={15} /> Open</button>
                {!isLink && <button type="button" className="tf-btn" onClick={() => onDownload(entry)}><Download size={15} /> Download</button>}
                <button type="button" className="tf-btn" onClick={() => onCopyLink(entry)}><Copy size={15} /> Copy link</button>
                {canManage && <button type="button" className="tf-btn" onClick={() => onTogglePin(entry)}>{entry.pinned ? <><PinOff size={15} /> Unpin</> : <><Pin size={15} /> Pin</>}</button>}
            </div>
        </aside>
    );
}

/** The folder line for a file shown in the panel: its own trail when the row carries one, else the open folder's. */
export const whereText = (entry: TeamEntry, openPath: { name: string }[]) => trailText(entry.path ?? openPath);
