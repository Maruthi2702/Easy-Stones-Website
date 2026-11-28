import { useRef, useState } from 'react';
import { FileUp, Link2 } from 'lucide-react';
import FormModal from '../../../components/shared/form/FormModal';
import { FormField, FormSearchPicker, SegmentedToggle } from '../../../components/shared/form/FormControls';
import { checkUpload, formatSize, nameFromFile, type FolderRef } from '../../../utils/teamFiles';
import { folderChoices, TOP } from '../folderOptions';
import { useAsyncSubmit } from './useAsyncSubmit';
import type { UploadAdd } from '../useTeamFileUploads';

/** A picker can't hold an empty value, so the top ("All files") is this one inside the dialog. */
const TOP_KEY = '__top';

type Props = {
    /** The folders the login can change (the rest aren't offered). */
    folders: FolderRef[];
    /** Whether the top ("All files") is offered: only for Manage. */
    allowTop: boolean;
    /** Where it opens: the folder you are in. */
    folderId: string | null;
    /** Files already chosen (dropped on the page, or picked with the toolbar's Upload). */
    initialFiles?: File[];
    /** Opens on Link (the phone's "Add a link"). */
    initialKind?: 'file' | 'link';
    /** Files go to the page's queue and this closes; a link is saved here. */
    onFiles: (items: UploadAdd[], parentId: string | null) => void;
    onLink: (name: string, url: string, parentId: string | null) => Promise<string | null>;
    onClose: () => void;
};

/**
 * Upload to <folder>: a file (or several) or a link. Several files are named after themselves and go straight to the
 * upload list; one file can be named here. Form template, size S.
 */
export default function UploadDialog({ folders, allowTop, folderId, initialFiles = [], initialKind = 'file', onFiles, onLink, onClose }: Props) {
    const [kind, setKind] = useState<'file' | 'link'>(initialKind);
    const [files, setFiles] = useState<File[]>(initialFiles);
    const [name, setName] = useState(initialFiles.length === 1 ? nameFromFile(initialFiles[0].name) : '');
    const [url, setUrl] = useState('');
    const choices = folderChoices(folders, 'All files', allowTop);
    const [where, setWhere] = useState(folderId ?? (allowTop ? TOP : choices[0]?.value ?? TOP));
    const [touched, setTouched] = useState(false);
    const input = useRef<HTMLInputElement>(null);
    const parentId = where === TOP ? null : where;

    const single = files.length === 1;
    const problem = kind === 'link'
        ? checkUpload({ kind: 'link', name, url })
        : files.length === 0 ? 'Choose a file.'
            : single ? checkUpload({ kind: 'file', name, hasFile: true, fileSize: files[0].size }) : null;
    const { saving, error, submit } = useAsyncSubmit(() => onLink(name, url, parentId), onClose);

    const pick = (list: FileList | null) => {
        const chosen = Array.from(list || []);
        if (!chosen.length) return;
        setFiles(chosen);
        setName(chosen.length === 1 ? nameFromFile(chosen[0].name) : '');
    };

    const send = () => {
        setTouched(true);
        if (problem) return;
        if (kind === 'link') { void submit(); return; }
        onFiles(single ? [{ file: files[0], name }] : files.map((file) => ({ file })), parentId);
        onClose();
    };

    return (
        <FormModal
            title="Upload"
            size="s"
            submitLabel={kind === 'link' ? 'Save link' : files.length > 1 ? `Upload ${files.length} files` : 'Upload'}
            savingLabel="Saving…"
            saving={saving}
            dirtyCount={files.length || url || name ? 1 : 0}
            errors={{ file: touched && kind === 'file' ? problem : '', name: touched && kind === 'link' ? problem : '' }}
            showErrors={touched}
            fieldLabels={{ file: 'File', name: 'Link' }}
            onClose={onClose}
            onSubmit={send}
        >
            {error ? <p role="alert" className="tf-dialog-error">{error}</p> : null}
            <div className="tf-dialog-seg">
                <SegmentedToggle label="What to add" value={kind} onChange={(v) => { setKind(v); setTouched(false); }} options={[{ value: 'file', label: 'File' }, { value: 'link', label: 'Link' }]} />
            </div>

            {kind === 'file' ? (
                <FormField name="file" id="tf-file" label={files.length > 1 ? 'Files' : 'File'} required error={touched ? problem || '' : ''}>
                    <button type="button" id="tf-file" className="tf-pick" onClick={() => input.current?.click()} disabled={saving}>
                        <FileUp size={18} aria-hidden="true" />
                        <span className="tf-pick-text">
                            {files.length === 0 ? <b>Choose files</b> : single ? <><b>{files[0].name}</b><small>{formatSize(files[0].size)} · Change</small></> : <><b>{files.length} files</b><small>Each is named after itself · Change</small></>}
                        </span>
                    </button>
                    <input ref={input} type="file" multiple hidden onChange={(e) => pick(e.target.files)} />
                </FormField>
            ) : (
                <FormField name="name" id="tf-link-url" label="Link" required error={touched ? problem || '' : ''}>
                    <div className="tf-link-field">
                        <Link2 size={16} aria-hidden="true" />
                        <input id="tf-link-url" className="fm-input no-capitalize" type="url" inputMode="url" placeholder="https://" value={url} disabled={saving} onChange={(e) => setUrl(e.target.value)} />
                    </div>
                </FormField>
            )}

            {(kind === 'link' || single) && (
                <FormField name="item-name" id="tf-item-name" label="Name" required>
                    <input id="tf-item-name" className="fm-input" value={name} maxLength={200} disabled={saving} onChange={(e) => setName(e.target.value)} />
                </FormField>
            )}

            <FormField id="tf-where" label="Folder">
                {/* Type to find a folder: there can be a folder per location. Not `keepInForm`: in this short dialog the list has
                    little room, so it opens as the form's own bottom sheet like every other form's (a list is never drawn outside its form). */}
                <FormSearchPicker
                    id="tf-where"
                    value={where || TOP_KEY}
                    onChange={(v) => setWhere(v === TOP_KEY ? TOP : v)}
                    options={choices.map((c) => ({ value: c.value || TOP_KEY, label: c.label }))}
                    searchPlaceholder="Find a folder"
                    sheetTitle="Folder"
                    disabled={saving}
                />
            </FormField>
        </FormModal>
    );
}
