import React from 'react';
import type { FormEvent } from 'react';

export type CreateRoleDialogProps = {
    displayName: string;
    onDisplayName: (displayName: string) => void;
    onSubmit: (e: FormEvent<HTMLFormElement>) => void;
    onClose: () => void;
    /** Duplicate role: the role it copies (its name shows; the dialog says what comes with it). */
    copyOf?: string | null;
};

/** Roles & Permissions → + : Create Custom Role (the older modal style). */
export default function CreateRoleDialog({ displayName, onDisplayName, onSubmit, onClose, copyOf = null }: CreateRoleDialogProps) {
    return (
        <div className="user-modal-overlay">
            <div className="user-modal-card mini">
                <div className="modal-header">
                    <h3>{copyOf ? `Duplicate ${copyOf}` : 'Create Custom Role'}</h3>
                    <button className="modal-close-btn" onClick={onClose}>&times;</button>
                </div>
                <form onSubmit={onSubmit} className="modal-form">
                    <div className="form-group">
                        <label>Role Display Name</label>
                        <input 
                            type="text" 
                            value={displayName}
                            onChange={(e) => onDisplayName(e.target.value)}
                            placeholder="e.g. Lead Generator"
                            required
                            autoFocus
                        />
                        <span className="input-hint">
                            {copyOf
                                ? <>Starts with every switch and level {copyOf} has. Nobody is moved to it.</>
                                : <>The system name will be automatically formatted (e.g. <code>lead_generator</code>)</>}
                        </span>
                    </div>

                    <div className="modal-footer">
                        <button type="button" className="btn-secondary" onClick={onClose}>Cancel</button>
                        <button type="submit" className="btn-primary">{copyOf ? 'Duplicate Role' : 'Create Role'}</button>
                    </div>
                </form>
            </div>
        </div>
    );
}
