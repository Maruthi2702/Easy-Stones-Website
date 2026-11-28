import { RotateCw, X } from 'lucide-react';
import { formatSize } from '../../../utils/teamFiles';
import type { UploadJob } from '../useTeamFileUploads';
import FileIcon from './FileIcon';

export type UploadQueueProps = {
    jobs: UploadJob[];
    onRetry: (id: string) => void;
    onDismiss: (id: string) => void;
    onClearDone: () => void;
};

/** One line per file, newest on top: a bar while it sends, "Uploaded", or why it stopped with Retry. */
export default function UploadQueue({ jobs, onRetry, onDismiss, onClearDone }: UploadQueueProps) {
    if (jobs.length === 0) return null;
    const active = jobs.filter((j) => j.status === 'waiting' || j.status === 'uploading').length;
    const done = jobs.filter((j) => j.status === 'done').length;
    return (
        <section className="tf-uploads" aria-label="Uploads" aria-live="polite">
            <header>
                <b>{active ? `Uploading ${active} ${active === 1 ? 'file' : 'files'}` : 'Uploads'}</b>
                {done > 0 && <button type="button" className="tf-link-btn" onClick={onClearDone}>Clear finished</button>}
            </header>
            <ul>
                {jobs.map((job) => (
                    <li key={job.id} className={`tf-up tf-up-${job.status}`}>
                        <FileIcon item={{ name: job.file.name, type: 'file', contentType: job.file.type }} size="sm" />
                        <div className="tf-up-text">
                            <b title={job.name}>{job.name}</b>
                            {job.status === 'uploading' && <div className="tf-bar" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={Math.round(job.progress * 100)}><i style={{ width: `${Math.round(job.progress * 100)}%` }} /></div>}
                            {job.status === 'waiting' && <small>Waiting · to {job.folderName}</small>}
                            {job.status === 'done' && <small className="tf-ok">Uploaded to {job.folderName} · {formatSize(job.file.size)}</small>}
                            {job.status === 'failed' && <small className="tf-err">{job.error}</small>}
                        </div>
                        {job.status === 'uploading' && <span className="tf-dim">{Math.round(job.progress * 100)}%</span>}
                        {job.status === 'failed' && !job.error.includes('200 MB') && <button type="button" className="tf-btn tf-btn-sm" onClick={() => onRetry(job.id)}><RotateCw size={13} /> Retry</button>}
                        {(job.status === 'failed' || job.status === 'done') && <button type="button" className="tf-x" aria-label={`Dismiss ${job.name}`} onClick={() => onDismiss(job.id)}><X size={14} /></button>}
                    </li>
                ))}
            </ul>
        </section>
    );
}
