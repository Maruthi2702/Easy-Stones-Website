import React, { useMemo, useState } from 'react';
import { Plus, Trash2, Save, Copy, Search, Check, AlertCircle, MoreHorizontal, SlidersHorizontal } from 'lucide-react';
import HeaderMenu from '../components/HeaderMenu';
import { FilterDropdown } from '../../customers/list/parts';
import { TEAM_PERMISSION } from '../../../utils/teamAccess';
import { FULL_ACCESS } from '../../../utils/usersAccess';
import PagePermissionDialog from './PagePermissionDialog';
import { PAGE_PERMISSIONS } from './pagePermissions';
import { AccessLevelsPanel, levelPills } from './AccessLevels';
import { LEVEL_KEYS } from '../../../utils/accessLevels';
import type { UsersAllow } from '../usersAllow';
import { staffWithPermissions } from '../userList/peopleFlags';
import type { RoleRecord, UserRecord } from '../types';
import type { RoleEditor } from './useRoleEditor';

type RoleShow = 'all' | 'held' | 'empty' | 'builtin' | 'custom';
const ROLE_SHOWS: { value: RoleShow; label: string; test: (r: RoleRecord, people: number) => boolean }[] = [
    { value: 'all', label: 'All roles', test: () => true },
    { value: 'held', label: 'Has people', test: (_r, n) => n > 0 },
    { value: 'empty', label: 'No one yet', test: (_r, n) => n === 0 },
    { value: 'builtin', label: 'Built in', test: (r) => Boolean(r.isSystem) },
    { value: 'custom', label: 'Made here', test: (r) => !r.isSystem }
];

export type RolesSectionProps = {
    roles: RoleRecord[];
    editor: RoleEditor;
    allow: UsersAllow;
    /** Everyone, for each role's head count and the levels' "Try it on" (left out: neither shows). */
    users?: UserRecord[];
    /** The shell's menu button, shown at the start of the header row (as on Customers). */
    sidebarToggle?: React.ReactNode;
};

/**
 * Users & Roles → Roles & Permissions: the roles down the left, the selected
 * role's page cards, "People … can manage" for a role with team access, and
 * a card's switches in a dialog.
 */
export default function RolesSection({ roles, editor, allow, users = [], sidebarToggle }: RolesSectionProps) {
    const { selectedRole, editedPermissions, editedManageable, savingPermissions, pagePopup, dirty, saveNote } = editor;
    const [roleSearch, setRoleSearch] = useState('');
    const countByRole = useMemo(() => {
        const m = new Map<string, number>();
        for (const u of users) if (u.isActive !== false) m.set(u.role, (m.get(u.role) || 0) + 1);
        return m;
    }, [users]);
    const staff = useMemo(() => staffWithPermissions(users, roles), [users, roles]);
    const holders = useMemo(() => staff
        .filter((p) => p.role === selectedRole?.name && p.isActive !== false)
        .map((p) => ({ id: String(p.id), name: String(p.displayName || p.username), person: p }))
        .sort((a, b) => a.name.localeCompare(b.name)), [staff, selectedRole?.name]);
    const q = roleSearch.trim().toLowerCase();
    // The Show filter: everyone, roles people hold, empty roles, built-in or made here.
    const [roleShow, setRoleShow] = useState<RoleShow>('all');
    const roleCounts = useMemo(() => Object.fromEntries(ROLE_SHOWS.map((o) => [o.value, roles.filter((r) => o.test(r, countByRole.get(r.name) || 0)).length])) as Record<RoleShow, number>, [roles, countByRole]);
    const show = ROLE_SHOWS.find((o) => o.value === roleShow) || ROLE_SHOWS[0];
    const shownRoles = roles.filter((r) => show.test(r, countByRole.get(r.name) || 0) && (!q || `${r.displayName} ${r.name}`.toLowerCase().includes(q)));
    // Switching roles with unsaved changes asks first, in the page (Save and switch / Discard / Keep editing).
    const [leaving, setLeaving] = useState<RoleRecord | null>(null);
    const choose = (r: RoleRecord) => {
        if (r._id === selectedRole?._id) return;
        if (dirty) { setLeaving(r); return; }
        editor.selectRole(r);
    };
    const saveAndSwitch = async () => { const next = leaving; setLeaving(null); if (await editor.savePermissions() !== false && next) editor.selectRole(next); };
    return (
        <div className="cl roles-cl">
        {/* ── Header: title, count, search, Add role (the Customers list's header row) ── */}
        <div className="cl-hdr">
            {sidebarToggle}
            <h2>Roles &amp; Permissions</h2>
            <span className="cl-count" aria-label={`${roles.length} roles`}>{roles.length}</span>
            <span className="cl-grow" />
            <label className="cl-search roles-cl-search">
                <Search size={17} aria-hidden="true" />
                <input type="search" className="no-capitalize" placeholder="Find a role" aria-label="Find a role" value={roleSearch} onChange={(e) => setRoleSearch(e.target.value)} />
            </label>
            <HeaderMenu kind="dialog" label="Show" icon={<SlidersHorizontal size={17} aria-hidden="true" />} badge={roleShow === 'all' ? 0 : 1} active={roleShow !== 'all'} width={280}
                meta={`${shownRoles.length} of ${roles.length}`}
                footer={(close) => (
                    <>
                        <button type="button" className="cl-btn users-hm-reset" onClick={() => setRoleShow('all')}>Reset</button>
                        <button type="button" className="cl-btn gold users-hm-show" onClick={close}>Show {shownRoles.length} {shownRoles.length === 1 ? 'role' : 'roles'}</button>
                    </>
                )}>
                {() => (
                    <div className="users-hm-field">
                        <div className="users-hm-grp"><span>Roles</span></div>
                        <FilterDropdown label="Roles" allLabel="All roles"
                            options={ROLE_SHOWS.filter((o) => o.value !== 'all').map((o) => ({ value: o.value, label: o.label, n: roleCounts[o.value] }))}
                            selected={roleShow === 'all' ? [] : [roleShow]}
                            onChange={(next) => setRoleShow((next.filter((v) => v !== roleShow)[0] as RoleShow) || 'all')} />
                    </div>
                )}
            </HeaderMenu>
            <HeaderMenu kind="menu" label="More actions" icon={<MoreHorizontal size={18} aria-hidden="true" />} width={280}>
                {(close) => (
                    <>
                        {allow.addRole && (
                            <button type="button" role="menuitem" className="cl-opt users-hm-item" onClick={() => { close(); editor.openCreateRole(); }}>
                                <Plus size={18} aria-hidden="true" /><span>Add role</span>
                            </button>
                        )}
                        {allow.addRole && selectedRole && (
                            <button type="button" role="menuitem" className="cl-opt users-hm-item" onClick={() => { close(); editor.duplicateRole(selectedRole); }}>
                                <Copy size={18} aria-hidden="true" /><span>Duplicate {selectedRole.displayName}<small>A copy with the same switches</small></span>
                            </button>
                        )}
                        {allow.deleteRole && selectedRole && !selectedRole.isSystem && (
                            <button type="button" role="menuitem" className="cl-opt users-hm-item danger" onClick={() => { close(); editor.deleteRole(selectedRole); }}>
                                <Trash2 size={18} aria-hidden="true" /><span>Delete {selectedRole.displayName}</span>
                            </button>
                        )}
                        {!allow.addRole && !(allow.deleteRole && selectedRole && !selectedRole.isSystem) && <div className="cl-pop-empty">Nothing to do here with your access.</div>}
                    </>
                )}
            </HeaderMenu>
            {allow.addRole && (
                <button type="button" className="cl-btn gold cl-hide-phone" onClick={editor.openCreateRole}><Plus size={17} aria-hidden="true" />Add role</button>
            )}
        </div>
        <div className="roles-panel-layout">
            {/* Left Roles Sidebar list */}
            <div className="roles-sidebar-list">
                <div className="roles-scroll-container">
                    {shownRoles.length === 0 && <p className="role-search-empty">No role matches “{roleSearch}”.</p>}
                    {shownRoles.map(r => (
                        <div 
                            key={r._id} 
                            className={`role-list-item ${selectedRole?._id === r._id ? 'active' : ''}`}
                            onClick={() => choose(r)}
                        >
                            <div className="role-item-main">
                                <span className="role-display-name">{r.displayName}{selectedRole?._id === r._id && dirty && <span className="role-unsaved" title="Unsaved changes"> •</span>}</span>
                                {users.length
                                    ? <span className="role-count">{countByRole.get(r.name) || 0} {countByRole.get(r.name) === 1 ? 'person' : 'people'}</span>
                                    : <span className="role-system-name">({r.name})</span>}
                            </div>
                            {allow.addRole && (
                                <button
                                    className="delete-role-btn-icon duplicate-role-btn"
                                    onClick={(e) => { e.stopPropagation(); editor.duplicateRole(r); }}
                                    title={`Duplicate ${r.displayName}`}
                                    aria-label={`Duplicate ${r.displayName}`}
                                >
                                    <Copy size={14} />
                                </button>
                            )}
                            {!r.isSystem && allow.deleteRole && (
                                <button 
                                    className="delete-role-btn-icon" 
                                    onClick={(e) => { e.stopPropagation(); editor.deleteRole(r); }}
                                    title="Delete Custom Role"
                                >
                                    <Trash2 size={14} />
                                </button>
                            )}
                        </div>
                    ))}
                </div>
            </div>
            {/* ── RIGHT: Page-based permission cards grid ── */}
            {selectedRole && (
                <div className="permissions-config-panel">
                    <div className="permissions-panel-header">
                        <div>
                            <h3>{selectedRole.displayName} Access Permissions</h3>
                            <p className="subtitle">Pick whose work they see, then click a page card for what they can do there.</p>
                        </div>
                    </div>

                    <AccessLevelsPanel
                        roleName={selectedRole.displayName}
                        permissions={editedPermissions}
                        canEdit={allow.editRole}
                        onChange={editor.changePermissions}
                        holders={holders}
                        staff={staff}
                    />

                    <div className="page-permissions-grid">
                        {PAGE_PERMISSIONS.map(pageDef => {
                            const PageIcon = pageDef.icon;
                            // The level keys show as "See: My locations" pills (AccessLevels.tsx), not one by one.
                            const enabledActions = pageDef.actions.filter(a => !LEVEL_KEYS.has(a.key) && editedPermissions.includes(a.key));
                            const levels = levelPills(pageDef.id, editedPermissions);
                            const hasAny = enabledActions.length > 0 || levels.length > 0;

                            return (
                                <div
                                    key={pageDef.id}
                                    className={`page-perm-card ${hasAny ? 'has-access' : ''}`}
                                    onClick={() => editor.openPage(pageDef)}
                                    style={{ '--page-color': pageDef.color } as React.CSSProperties}
                                >
                                    <div className="page-perm-card-header">
                                        <div className="page-icon-wrap" style={{ background: hasAny ? pageDef.color + '22' : undefined }}>
                                            <PageIcon size={20} style={{ color: hasAny ? pageDef.color : undefined }} />
                                        </div>
                                        <div className="page-access-badge">
                                            {hasAny ? `${enabledActions.length + levels.length} action${enabledActions.length + levels.length > 1 ? 's' : ''}` : 'No access'}
                                        </div>
                                    </div>
                                    <div className="page-perm-card-title">{pageDef.page}</div>
                                    <div className="page-perm-card-desc">{pageDef.description}</div>
                                    {hasAny && (
                                        <div className="page-perm-action-pills">
                                            {levels.map(l => (
                                                <span key={l.key} className="action-pill level-pill" style={{ background: pageDef.color + '33', color: pageDef.color }}>
                                                    {l.label}
                                                </span>
                                            ))}
                                            {enabledActions.map(a => (
                                                <span key={a.key} className="action-pill" style={{ background: pageDef.color + '33', color: pageDef.color }}>
                                                    {a.label}
                                                </span>
                                            ))}
                                        </div>
                                    )}
                                    <div className="page-perm-edit-hint">Click to edit →</div>
                                </div>
                            );
                        })}
                    </div>

                    {editedPermissions.includes(TEAM_PERMISSION) && !editedPermissions.includes(FULL_ACCESS) && (
                        <div className="team-roles-panel">
                            <h4>People {selectedRole.displayName} can manage</h4>
                            <p className="subtitle">
                                They see these roles at their own locations, who is online, and can deactivate,
                                reactivate and unlock them. Nobody in a role you leave unticked is reachable.
                            </p>
                            <div className="team-roles-list">
                                {roles.filter(x => x._id !== selectedRole._id && !(x.permissions || []).includes(FULL_ACCESS)).map(x => (
                                    <label key={x._id} className="team-role-option">
                                        <input
                                            type="checkbox"
                                            checked={editedManageable.includes(x.name)}
                                            onChange={() => editor.toggleManageable(x.name)}
                                        />
                                        {x.displayName}
                                    </label>
                                ))}
                            </div>
                        </div>
                    )}

                    {allow.editRole && (dirty || saveNote) && (
                        <div className={`role-save-bar ${saveNote?.kind === 'error' ? 'error' : ''}`} role="status">
                            {saveNote?.kind === 'saved' && !dirty
                                ? <span className="role-save-msg"><Check size={16} /> {saveNote.text}</span>
                                : <span className="role-save-msg">{saveNote?.kind === 'error' ? <><AlertCircle size={16} /> {saveNote.text}</> : <>Unsaved changes to {selectedRole.displayName}{holders.length ? ` · affects ${holders.length} ${holders.length === 1 ? 'person' : 'people'}` : ''}</>}</span>}
                            {dirty && (
                                <span className="role-save-actions">
                                    <button type="button" className="role-discard-btn" onClick={editor.discardChanges} disabled={savingPermissions}>Discard</button>
                                    <button type="button" className="save-permissions-btn" onClick={editor.savePermissions} disabled={savingPermissions}>
                                        <Save size={16} /> {savingPermissions ? 'Saving…' : 'Save'}
                                    </button>
                                </span>
                            )}
                        </div>
                    )}
                </div>
            )}

            {leaving && selectedRole && (
                <div className="user-modal-overlay" onClick={() => setLeaving(null)}>
                    <div className="user-modal-card mini role-leave-card" role="alertdialog" aria-labelledby="role-leave-title" onClick={(e) => e.stopPropagation()}>
                        <div className="modal-header"><h3 id="role-leave-title">Save changes to {selectedRole.displayName}?</h3></div>
                        <p className="role-leave-text">You changed {selectedRole.displayName} and haven’t saved. Save before opening {leaving.displayName}?</p>
                        <div className="modal-footer">
                            <button type="button" className="btn-secondary" onClick={() => setLeaving(null)}>Keep editing</button>
                            <button type="button" className="btn-secondary" onClick={() => { const next = leaving; setLeaving(null); editor.selectRole(next); }}>Discard</button>
                            <button type="button" className="btn-primary" onClick={saveAndSwitch}>Save and switch</button>
                        </div>
                    </div>
                </div>
            )}

            {allow.addRole && <button type="button" className="cl-fab" aria-label="Add role" onClick={editor.openCreateRole}><Plus size={24} aria-hidden="true" /></button>}

            {/* ── PAGE PERMISSION POPUP ── */}
            {pagePopup && (
                <PagePermissionDialog
                    page={pagePopup}
                    roleName={selectedRole?.displayName}
                    editedPermissions={editedPermissions}
                    canEdit={allow.editRole}
                    onToggle={editor.togglePermission}
                    onChange={editor.changePermissions}
                    onClose={editor.closePage}
                    limitText={editor.editedLimit}
                    limitProblem={editor.limitProblem}
                    onLimitChange={editor.changeLimit}
                />
            )}
        </div>
        </div>
    );
}
