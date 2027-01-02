import { useState } from 'react';
import type { Dispatch, FormEvent, SetStateAction } from 'react';
import { API_URL } from '../../../config/api';
import { authFetch } from '../../../api/authFetch';
import { clearDriversCache } from '../../../api/deliverySchedule';
import { TEAM_PERMISSION } from '../../../utils/teamAccess';
import { withCustomerViewRule } from '../../../utils/customerAccess';
import { withTeamFilesViewRule } from '../../../utils/teamFilesAccess';
import { limitCentsOf, limitDollarsText, parseLimitDollars } from '../../../utils/secondApprovalLimit';
import type { PageDef, RoleRecord } from '../types';

/**
 * Roles & Permissions: the role being edited, its switches and (team access)
 * the roles its people may manage, held until Save Permissions; the page-card
 * dialog; Create Custom Role; and deleting a custom role.
 */
export function useRoleEditor(roles: RoleRecord[], setRoles: Dispatch<SetStateAction<RoleRecord[]>>) {
    // Selected role for permissions editing
    const [selectedRole, setSelectedRole] = useState<RoleRecord | null>(null);
    const [editedPermissions, setEditedPermissions] = useState<string[]>([]);
    // Team access: the roles whose people this role may manage.
    const [editedManageable, setEditedManageable] = useState<string[]>([]);
    // Card receipts: the second-approval limit in whole dollars, as typed (src/utils/secondApprovalLimit.ts).
    const [editedLimit, setEditedLimit] = useState('150');
    const [savingPermissions, setSavingPermissions] = useState(false);
    // The save bar's last word: 'saved' for a moment after Save, or the reason a save failed.
    const [saveNote, setSaveNote] = useState<{ kind: 'saved' | 'error'; text: string } | null>(null);

    // Page permission popup state
    const [pagePopup, setPagePopup] = useState<PageDef | null>(null); // the PAGE_PERMISSIONS entry being edited

    const [showRoleModal, setShowRoleModal] = useState(false);
    // copyOf: Duplicate role — the new role starts with this one's switches, levels and "People … can manage".
    const [roleForm, setRoleForm] = useState<{ name: string; displayName: string; copyOf?: RoleRecord | null }>({
        name: '',
        displayName: '',
        copyOf: null
    });

    // Handle role selection change (also the first role shown once they load)
    const selectRole = (role: RoleRecord) => {
        setSelectedRole(role);
        setEditedPermissions(role.permissions || []);
        setEditedManageable(role.manageableRoles || []);
        setEditedLimit(limitDollarsText(role.secondApprovalCents));
        setSaveNote(null);
    };
    const limitCheck = parseLimitDollars(editedLimit);
    const changeLimit = (text: string) => { setEditedLimit(text); setSaveNote(null); };

    // Toggle permission checkbox
    // Every change on the card goes through the Customers and Team Files View
    // rules: their other switches need View (src/utils/customerAccess.ts,
    // src/utils/teamFilesAccess.ts).
    const changePermissions = (change: (prev: string[]) => string[]) => setEditedPermissions(prev => {
        const next = change(prev);
        return withTeamFilesViewRule(prev, withCustomerViewRule(prev, next));
    });

    const togglePermission = (permissionKey: string) => {
        changePermissions(prev => (prev.includes(permissionKey)
            ? prev.filter(p => p !== permissionKey)
            : [...prev, permissionKey]));
    };

    const toggleManageable = (roleName: string) =>
        setEditedManageable(prev => (prev.includes(roleName) ? prev.filter(n => n !== roleName) : [...prev, roleName]));

    // Save updated permissions for a role
    // Resolves true when it saved, false when it didn't.
    const savePermissions = async (): Promise<boolean> => {
        if (!selectedRole) return false;
        if (limitCheck.problem) {
            setSaveNote({ kind: 'error', text: `Second approval limit: ${limitCheck.problem}` });
            return false;
        }
        const secondApprovalCents = limitCheck.cents;
        setSavingPermissions(true);
        try {
            const res = await authFetch(`${API_URL}/api/admin/roles/${selectedRole._id}`, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    permissions: editedPermissions,
                    // Card receipts: who approves is the role's Approvals switches (src/utils/receiptApproval.ts), so the
                    // old "approves receipts of" list is no longer sent.
                    manageableRoles: editedPermissions.includes(TEAM_PERMISSION) ? editedManageable : [],
                    secondApprovalCents
                })
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.message || 'Failed to save permissions');
            }

            // Update local state
            const manageableRoles = editedPermissions.includes(TEAM_PERMISSION) ? editedManageable : [];
            setRoles(prev => prev.map(r => r._id === selectedRole._id ? { ...r, permissions: editedPermissions, manageableRoles, secondApprovalCents } : r));
            // Driver view decides who's a truck column on the delivery board.
            clearDriversCache();
            setSelectedRole(prev => ({ ...prev!, permissions: editedPermissions, manageableRoles, secondApprovalCents }));
            setEditedManageable(manageableRoles);
            setSaveNote({ kind: 'saved', text: `${selectedRole.displayName} saved` });
            setTimeout(() => setSaveNote((n) => (n?.kind === 'saved' ? null : n)), 2500);
            return true;
        } catch (err) {
            setSaveNote({ kind: 'error', text: (err as Error).message });
            return false;
        } finally {
            setSavingPermissions(false);
        }
    };

    // Create a new custom role
    const createRole = async (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        if (!roleForm.displayName) {
            alert('Display Name is required');
            return;
        }
        try {
            const res = await authFetch(`${API_URL}/api/admin/roles`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json'
                },
                body: JSON.stringify({
                    name: roleForm.displayName.toLowerCase().replace(/\s+/g, '_'),
                    displayName: roleForm.displayName,
                    ...(roleForm.copyOf ? {
                        permissions: roleForm.copyOf.permissions || [], manageableRoles: roleForm.copyOf.manageableRoles || [],
                        secondApprovalCents: limitCentsOf(roleForm.copyOf.secondApprovalCents)
                    } : {})
                })
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.message || 'Failed to create role');
            }

            const newRole = await res.json();
            const copied = Boolean(roleForm.copyOf);
            setRoles(prev => [...prev, newRole.role]);
            selectRole(newRole.role);
            setShowRoleModal(false);
            setRoleForm({ name: '', displayName: '', copyOf: null });
            alert(copied ? 'Role duplicated. Change what differs, then Save Permissions.' : 'Custom role created successfully!');
        } catch (err) {
            alert((err as Error).message);
        }
    };

    // Delete custom role
    const deleteRole = async (role: RoleRecord) => {
        if (role.isSystem) {
            alert('Cannot delete system roles');
            return;
        }
        if (!window.confirm(`Are you sure you want to delete the role "${role.displayName}"?`)) {
            return;
        }
        try {
            const res = await authFetch(`${API_URL}/api/admin/roles/${role._id}`, {
                method: 'DELETE'
            });

            if (!res.ok) {
                const errData = await res.json().catch(() => ({}));
                throw new Error(errData.message || 'Failed to delete role');
            }

            setRoles(prev => prev.filter(r => r._id !== role._id));
            if (selectedRole?._id === role._id) {
                setSelectedRole(roles[0]);
                setEditedPermissions(roles[0]?.permissions || []);
            }
            alert('Role deleted successfully!');
        } catch (err) {
            alert((err as Error).message);
        }
    };

    // What Save would change: the switches (in any order) and, with team access, the roles its people may manage.
    const sameList = (a: string[] = [], b: string[] = []) => a.length === b.length && [...a].sort().join('|') === [...b].sort().join('|');
    const dirty = Boolean(selectedRole) && (!sameList(editedPermissions, selectedRole?.permissions || [])
        || (editedPermissions.includes(TEAM_PERMISSION) && !sameList(editedManageable, selectedRole?.manageableRoles || []))
        || limitCheck.cents !== limitCentsOf(selectedRole?.secondApprovalCents));
    const discardChanges = () => { if (selectedRole) selectRole(selectedRole); };

    const openCreateRole = () => { setRoleForm({ name: '', displayName: '', copyOf: null }); setShowRoleModal(true); };
    const duplicateRole = (role: RoleRecord) => { setRoleForm({ name: '', displayName: `${role.displayName} copy`, copyOf: role }); setShowRoleModal(true); };
    const closeCreateRole = () => { setShowRoleModal(false); setRoleForm({ name: '', displayName: '', copyOf: null }); };
    const openPage = (page: PageDef) => setPagePopup(page);
    const closePage = () => setPagePopup(null);

    return {
        selectedRole, editedPermissions, editedManageable, editedLimit, limitProblem: limitCheck.problem ?? '', changeLimit, savingPermissions, saveNote, dirty, discardChanges, pagePopup, showRoleModal, roleForm, setRoleForm,
        selectRole, changePermissions, togglePermission, toggleManageable, savePermissions, createRole, deleteRole,
        openCreateRole, duplicateRole, closeCreateRole, openPage, closePage
    };
}

export type RoleEditor = ReturnType<typeof useRoleEditor>;
