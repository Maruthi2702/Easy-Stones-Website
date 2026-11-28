import { useCallback, useEffect, useRef, useState } from 'react';
import { checkUpload, nameFromFile } from '../../utils/teamFiles';
import { sendFile } from './teamFilesApi';

export type UploadStatus = 'waiting' | 'uploading' | 'done' | 'failed';

/** One file on its way: where it is going, how far it has got, and why it stopped if it did. */
export type UploadJob = {
    id: string;
    file: File;
    name: string;
    parentId: string | null;
    /** The folder's name, for the line "to Price lists". */
    folderName: string;
    status: UploadStatus;
    progress: number;
    error: string;
};

let counter = 0;
const nextId = () => `up-${Date.now()}-${counter++}`;

export type UploadAdd = { file: File; name?: string };

/**
 * The page's upload queue: files go one at a time (a phone on a weak signal does better than six at once), each with its own
 * progress, and a failed one can be retried while the others carry on. A file over the server's cap is refused here, before
 * anything is sent. Each file is named after itself unless a name is given.
 */
export function useTeamFileUploads({ onUploaded }: { onUploaded: () => void }) {
    const [jobs, setJobs] = useState<UploadJob[]>([]);
    const running = useRef(false);
    const notify = useRef(onUploaded);
    notify.current = onUploaded;

    const patch = useCallback((id: string, change: Partial<UploadJob>) => {
        setJobs((all) => all.map((j) => (j.id === id ? { ...j, ...change } : j)));
    }, []);

    const add = useCallback((items: UploadAdd[], parentId: string | null, folderName: string) => {
        setJobs((all) => [
            ...items.map(({ file, name }): UploadJob => {
                const finalName = (name ?? nameFromFile(file.name)).trim();
                const problem = checkUpload({ kind: 'file', name: finalName, hasFile: true, fileSize: file.size });
                return {
                    id: nextId(), file, name: finalName, parentId, folderName,
                    status: problem ? 'failed' : 'waiting', progress: 0, error: problem || ''
                };
            }).reverse(),
            ...all
        ]);
    }, []);

    useEffect(() => {
        if (running.current) return;
        // The oldest waiting one goes first (new ones are put on top of the list).
        const next = [...jobs].reverse().find((j) => j.status === 'waiting');
        if (!next) return;
        running.current = true;
        patch(next.id, { status: 'uploading', progress: 0 });
        sendFile({ file: next.file, name: next.name, parentId: next.parentId }, (progress) => patch(next.id, { progress }))
            .then(() => { patch(next.id, { status: 'done', progress: 1 }); notify.current(); })
            .catch((error: Error) => patch(next.id, { status: 'failed', error: error.message || 'Didn’t upload. Try again.' }))
            .finally(() => { running.current = false; setJobs((all) => [...all]); });
    }, [jobs, patch]);

    const retry = useCallback((id: string) => patch(id, { status: 'waiting', progress: 0, error: '' }), [patch]);
    const dismiss = useCallback((id: string) => setJobs((all) => all.filter((j) => j.id !== id)), []);
    const clearDone = useCallback(() => setJobs((all) => all.filter((j) => j.status !== 'done')), []);

    const busy = jobs.some((j) => j.status === 'waiting' || j.status === 'uploading');
    return { jobs, busy, add, retry, dismiss, clearDone };
}

export type TeamFileUploads = ReturnType<typeof useTeamFileUploads>;
