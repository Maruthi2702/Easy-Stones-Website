import { useEffect, useState } from 'react';
import FormModal from '../../../components/shared/form/FormModal';
import { deleteSummary } from '../../../utils/teamFiles';
import { deleteSummaryOf, type TeamEntry } from '../teamFilesApi';
import { useAsyncSubmit } from './useAsyncSubmit';

/**
 * The delete check. The count of what a folder holds comes from the server before the button is live, so the number in
 * "Delete 18 files" is the real one. Deleting is for everyone and can't be undone. Form template, size S.
 */
export default function DeleteDialog({ entry, onDelete, onClose }: { entry: TeamEntry; onDelete: () => Promise<string | null>; onClose: () => void }) {
    const [inside, setInside] = useState<{ folders: number; files: number } | null>(entry.isFolder ? null : { folders: 0, files: 0 });
    const [countError, setCountError] = useState('');
    const { saving, error, submit } = useAsyncSubmit(onDelete, onClose);

    useEffect(() => {
        if (!entry.isFolder) return undefined;
        let stale = false;
        deleteSummaryOf(entry._id).then((n) => { if (!stale) setInside(n); }).catch((e: Error) => { if (!stale) setCountError(e.message); });
        return () => { stale = true; };
    }, [entry]);

    const count = inside ? inside.files + inside.folders : 0;
    const label = !inside ? 'Counting…' : entry.isFolder && inside.files > 0 ? `Delete ${inside.files} ${inside.files === 1 ? 'file' : 'files'}` : entry.isFolder ? 'Delete folder' : 'Delete';

    return (
        <FormModal
            title={`Delete “${entry.name}”?`}
            size="s"
            submitLabel={label}
            savingLabel="Deleting…"
            submitTone="danger"
            saving={saving}
            submitDisabled={!inside}
            onClose={onClose}
            onSubmit={() => { if (inside) void submit(); }}
        >
            {error || countError ? <p role="alert" className="tf-dialog-error">{error || countError}</p> : null}
            <p className={`tf-warn${count > 0 ? ' tf-warn-strong' : ''}`}>
                {inside ? deleteSummary(entry, inside) : 'Counting what is inside…'}
            </p>
        </FormModal>
    );
}
