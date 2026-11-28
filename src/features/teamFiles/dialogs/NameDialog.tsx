import { useState } from 'react';
import FormModal from '../../../components/shared/form/FormModal';
import { FormField } from '../../../components/shared/form/FormControls';
import { checkFolderName, checkItemName, isWebLink } from '../../../utils/teamFiles';
import { useAsyncSubmit } from './useAsyncSubmit';

export type NameDialogProps = {
    /** New folder, Rename, or a link's address. */
    mode: 'new-folder' | 'rename-folder' | 'rename' | 'link';
    initialName?: string;
    initialUrl?: string;
    /** Where it will go, for the title ("New folder in Price lists"). */
    where?: string;
    onSave: (name: string, url: string) => Promise<string | null>;
    onClose: () => void;
};

const TITLES = { 'new-folder': 'New folder', 'rename-folder': 'Rename folder', rename: 'Rename', link: 'Change link' } as const;
const SAVE = { 'new-folder': 'Create folder', 'rename-folder': 'Save', rename: 'Save', link: 'Save link' } as const;

/** New folder, Rename (a file, link or folder) and Change link: one name field, plus the address for a link. Form template, size S. */
export default function NameDialog({ mode, initialName = '', initialUrl = '', where, onSave, onClose }: NameDialogProps) {
    const [name, setName] = useState(initialName);
    const [url, setUrl] = useState(initialUrl);
    const [touched, setTouched] = useState(false);
    const isFolder = mode === 'new-folder' || mode === 'rename-folder';
    const nameProblem = mode === 'link' ? '' : (isFolder ? checkFolderName(name) : checkItemName(name)) || '';
    const urlProblem = mode === 'link' && !isWebLink(url) ? 'The link must start with http:// or https://.' : '';
    const { saving, error, submit } = useAsyncSubmit(() => onSave(name, url), onClose);
    const changed = (mode === 'link' ? url !== initialUrl : name !== initialName) ? 1 : 0;

    return (
        <FormModal
            title={mode === 'new-folder' && where ? `New folder in ${where}` : TITLES[mode]}
            size="s"
            submitLabel={SAVE[mode]}
            savingLabel="Saving…"
            saving={saving}
            dirtyCount={changed}
            submitDisabled={mode !== 'new-folder' && !changed}
            errors={{ name: touched ? nameProblem : '', url: touched ? urlProblem : '' }}
            showErrors={touched}
            fieldLabels={{ name: isFolder ? 'Folder name' : 'Name', url: 'Link' }}
            onClose={onClose}
            onSubmit={() => { setTouched(true); if (!nameProblem && !urlProblem) void submit(); }}
        >
            {error ? <p role="alert" className="tf-dialog-error">{error}</p> : null}
            {mode !== 'link' && (
                <FormField name="name" id="tf-name" label={isFolder ? 'Folder name' : 'Name'} required error={touched ? nameProblem : ''}>
                    <input id="tf-name" className="fm-input" value={name} maxLength={200} disabled={saving} autoFocus onChange={(e) => setName(e.target.value)} />
                </FormField>
            )}
            {mode === 'link' && (
                <FormField name="url" id="tf-url" label="Link" required error={touched ? urlProblem : ''}>
                    <input id="tf-url" className="fm-input no-capitalize" type="url" inputMode="url" value={url} disabled={saving} autoFocus onChange={(e) => setUrl(e.target.value)} />
                </FormField>
            )}
        </FormModal>
    );
}
