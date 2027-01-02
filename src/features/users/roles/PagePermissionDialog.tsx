import React from 'react';
import { Check } from 'lucide-react';
import FormModal from '../../../components/shared/form/FormModal';
import { FormField, FormSection } from '../../../components/shared/form/FormControls';
import { groupBySection, fullAccessOn, listedActions, setAllIn } from './permissionGroups';
import { AutoRemindersSwitch } from '../../cardReceipts';
import { givesAccountingApproval, holdsPrivateReceipts } from '../../../utils/receiptApproval';
import { CARD_RECEIPTS } from '../../../utils/cardReceipts';
import { LEVEL_KEYS, featuresOnCard } from '../../../utils/accessLevels';
import { LevelRow } from './AccessLevels';
import type { PageDef } from '../types';

export type PagePermissionDialogProps = {
    page: PageDef;
    roleName?: string;
    editedPermissions: string[];
    /** Edit roles: without it the switches are read-only. */
    canEdit: boolean;
    onToggle: (key: string) => void;
    onChange: (change: (prev: string[]) => string[]) => void;
    onClose: () => void;
    /** Credit Card Receipts: the role's second-approval limit in whole dollars, as typed, and what's wrong with it ('' = fine). */
    limitText?: string;
    limitProblem?: string;
    onLimitChange?: (text: string) => void;
};

/** Roles & Permissions → a page card: its switches by section, "Turn all on / off". */
export default function PagePermissionDialog({ page, roleName, editedPermissions, canEdit, onToggle, onChange, onClose, limitText = '', limitProblem = '', onLimitChange }: PagePermissionDialogProps) {
    // Group the card's switches by section. A switch implied by another
    // that is on (Full access) isn't listed: one note instead.
    // A level key (whose work: own / my people / my locations / everyone) is set by its picker, not a switch.
    const switches = page.actions.filter(a => !LEVEL_KEYS.has(a.key));
    const groups = groupBySection(switches);
    const fullOn = fullAccessOn(switches, editedPermissions);
    const levelFeatures = featuresOnCard(page.id);
    return (
        <FormModal
            title={<>{page.page} <span className="fm-title-sub">· {roleName}</span></>}
            size="m"
            onClose={onClose}
            onSubmit={onClose}
            submitLabel="Done"
        >
            {levelFeatures.length > 0 && (
                <FormSection title="Whose work">
                    <div className="perm-form-levels">
                        {levelFeatures.map(f => <LevelRow key={f.id} feature={f} permissions={editedPermissions} canEdit={canEdit} onChange={onChange} />)}
                    </div>
                </FormSection>
            )}
            {groups.map(group => {
                const listed = listedActions(group, fullOn);
                if (listed.length === 0) return null;
                const onCount = listed.filter(x => editedPermissions.includes(x.key)).length;
                const setAll = (on: boolean) => onChange(prev => setAllIn(prev, listed, on));
                return (
                    <FormSection key={group.section || 'main'} title={group.section}>
                        {group.section && listed.length > 1 && (
                            <div className="perm-form-tools">
                                <span>{onCount} of {listed.length} on</span>
                                {canEdit && (
                                    <button type="button" onClick={() => setAll(onCount !== listed.length)}>
                                        {onCount === listed.length ? 'Turn all off' : 'Turn all on'}
                                    </button>
                                )}
                            </div>
                        )}
                        <div className="perm-form-list">
                            {listed.map(action => {
                                const isEnabled = editedPermissions.includes(action.key);
                                return (
                                    <button
                                        key={action.key}
                                        type="button"
                                        role="checkbox"
                                        aria-checked={isEnabled}
                                        disabled={!canEdit}
                                        className="perm-form-row"
                                        onClick={() => onToggle(action.key)}
                                    >
                                        <span className="fm-check"><Check size={12} strokeWidth={3.2} aria-hidden="true" /></span>
                                        <span className="perm-form-text">
                                            <span className="perm-form-label">{action.label}</span>
                                            <span className="perm-form-desc">{action.desc}</span>
                                        </span>
                                    </button>
                                );
                            })}
                        </div>
                        {group.section === 'Everything' && fullOn && (
                            <div className="fm-note-box">
                                Full access includes every Users, Roles & Permissions, Locations and Side nav action, now and any added later. Turn it off to pick actions one by one.
                            </div>
                        )}
                    </FormSection>
                );
            })}
            {/* Credit Card Receipts: the cardholder's second-approval limit (src/utils/secondApprovalLimit.ts, 2026-12-26). Shown to a
                role that holds a card (My receipts) whose receipts aren't private — a private role's receipts never need a second
                approval. Saved with Save Permissions, like the switches. */}
            {page.id === 'accounting_card_receipts' && onLimitChange && editedPermissions.includes(CARD_RECEIPTS.USE)
                && !holdsPrivateReceipts({ permissions: editedPermissions }) && (
                <FormSection title="Second approval limit">
                    <FormField name="secondApprovalLimit" id="perm-second-limit" label="A receipt from this amount up needs a second approval" error={limitProblem}>
                        <div className="perm-limit">
                            <span className="perm-limit-sign" aria-hidden="true">$</span>
                            <input
                                id="perm-second-limit"
                                className="fm-input"
                                inputMode="numeric"
                                value={limitText}
                                disabled={!canEdit}
                                onChange={(e) => onLimitChange(e.target.value)}
                                aria-invalid={limitProblem ? 'true' : undefined}
                                aria-describedby={limitProblem ? 'perm-second-limit-msg' : undefined}
                                autoComplete="off"
                            />
                        </div>
                    </FormField>
                </FormSection>
            )}
            {/* Credit Card Receipts only: the one setting that isn't a per-role switch (owner, 2026-11-25), and only on
                the Accounting and Admin roles — nobody else sees or changes it (owner, 2026-11-25). */}
            {page.id === 'accounting_card_receipts' && givesAccountingApproval({ permissions: editedPermissions }) && (
                <FormSection title="Reminders">
                    <div className="perm-form-list"><AutoRemindersSwitch /></div>
                </FormSection>
            )}
        </FormModal>
    );
}
