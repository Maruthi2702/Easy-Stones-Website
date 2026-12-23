import { useState, useEffect, useRef } from 'react';
import { refreshPlannerSchedule } from './plannerSchedule';
import type { PlannerItem } from './plannerSchedule';
import { saveActivity, deleteActivity } from './salesPlannerApi';
import type { ScheduleSave } from '../../components/shared/schedule/ScheduleActivityForm';
import { newScheduleId } from '../../utils/visitSlots';

export const DELETE_GONE = 'This activity is no longer on your calendar.';
export const DELETE_OFFLINE = "Couldn't reach the server. Check your connection and try again.";
export const DELETE_FAILED = "That didn't delete. Try again.";

/** What the delete check says when the server refuses: its own words where it gave some, else a plain line. */
export const deleteRefusal = (status: number, body: unknown): string => {
    if (status === 404) return DELETE_GONE;
    const b = (body && typeof body === 'object' ? body : {}) as { message?: unknown; error?: unknown };
    const said = typeof b.message === 'string' ? b.message : typeof b.error === 'string' ? b.error : '';
    return said.trim() || DELETE_FAILED;
};

/**
 * The add / edit form and the delete check: which one is open, and their
 * writes. The form (components/shared/schedule) holds its own fields and checks
 * its own unsaved changes; this saves what it hands back. A write that lands
 * refreshes the planner's own copy and tells the dashboard (`onScheduleChange`).
 */
export default function useActivityEditor(onScheduleChange?: () => void) {
    const [saving, setSaving] = useState(false);
    const [saveError, setSaveError] = useState<string | null>(null);
    const [showAddModal, setShowAddModal] = useState(false);
    const [editingItem, setEditingItem] = useState<PlannerItem | null>(null);
    const [addingForDay, setAddingForDay] = useState<Date | null>(null);
    // A customer to start a new entry on (Visits due → Plan visit); blank = the form asks.
    const [addingForCustomer, setAddingForCustomer] = useState('');
    const [showDeleteModal, setShowDeleteModal] = useState(false);
    const [itemToDelete, setItemToDelete] = useState<string | null>(null);
    const [deleting, setDeleting] = useState(false);
    // Read by the second of two quick presses, before a render has disabled the button.
    const deleteInFlight = useRef(false);
    // Why the last Delete didn't go through, shown in the check; null while there's nothing to say.
    const [deleteError, setDeleteError] = useState<string | null>(null);
    // A new entry's own id, set each time Add opens: a repeated send books once.
    const [newEntryId, setNewEntryId] = useState(newScheduleId);

    const openAdd = (day: Date | null, customerId: string = '') => {
        setEditingItem(null);
        setAddingForDay(day ? new Date(day) : null);
        setAddingForCustomer(typeof customerId === 'string' ? customerId : '');
        setSaveError(null);
        setNewEntryId(newScheduleId());
        setShowAddModal(true);
    };

    const openEdit = (item: PlannerItem) => {
        setEditingItem(item);
        setAddingForDay(null);
        setSaveError(null);
        setShowAddModal(true);
    };

    const closeModal = () => {
        setShowAddModal(false);
        setEditingItem(null);
        setAddingForDay(null);
        setAddingForCustomer('');
        setSaveError(null);
    };

    // The schedule form closes itself on Escape (asking first when there are
    // unsaved changes); only the delete check is closed here.
    useEffect(() => {
        if (!showDeleteModal) return undefined;
        const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setShowDeleteModal(false); };
        document.addEventListener('keydown', onKey);
        return () => document.removeEventListener('keydown', onKey);
    }, [showDeleteModal]);

    /** Save what the form hands back; true when it landed, false (with the server's reason shown) when not. */
    const handleSave = async (value: ScheduleSave): Promise<boolean> => {
        const { customerId, startTime, endTime, activityType, notes } = value;
        try {
            setSaving(true);
            setSaveError(null);
            const response = await saveActivity(editingItem ? editingItem._id : null, {
                customerId, startTime, endTime, activityType, notes,
                ...(editingItem ? {} : { _id: newEntryId })
            });

            if (response.ok) {
                // The server has already broadcast this write, but our own copy
                // should not wait on the round trip back to hear about it.
                refreshPlannerSchedule();
                if (onScheduleChange) onScheduleChange();
                closeModal();
                return true;
            }
            const errorData = await response.json().catch(() => ({}));
            console.error('[Planner] Save failed:', errorData);
            setSaveError(errorData.message || errorData.error || 'That did not save. Try again.');
            return false;
        } catch (error) {
            console.error('[Planner] Save error:', error);
            setSaveError(`Network error: ${(error as Error).message}`);
            return false;
        } finally {
            setSaving(false);
        }
    };

    const handleDelete = (id: string) => {
        setItemToDelete(id);
        setDeleteError(null);
        setShowDeleteModal(true);
    };

    const closeDelete = () => {
        setShowDeleteModal(false);
        setDeleteError(null);
    };

    /**
     * Delete the stop the check asked about. A refusal keeps the check open and
     * says why, rather than sitting there as if Delete had not been pressed.
     */
    const confirmDelete = async () => {
        if (!itemToDelete || deleteInFlight.current) return;
        deleteInFlight.current = true;
        setDeleting(true);
        setDeleteError(null);
        try {
            const response = await deleteActivity(itemToDelete);
            if (response.ok) {
                refreshPlannerSchedule();
                if (onScheduleChange) onScheduleChange();
                setShowDeleteModal(false);
                setItemToDelete(null);
                return;
            }
            const body = await response.json().catch(() => ({}));
            console.error('[Planner] Delete refused:', response.status, body);
            setDeleteError(deleteRefusal(response.status, body));
            // Gone already (another tab, the phone, a calendar sync): show the calendar as it is.
            if (response.status === 404) refreshPlannerSchedule();
        } catch (error) {
            console.error('[Planner] Delete error:', error);
            setDeleteError(DELETE_OFFLINE);
        } finally {
            deleteInFlight.current = false;
            setDeleting(false);
        }
    };

    return {
        saving, saveError, showAddModal, editingItem, addingForDay, addingForCustomer,
        showDeleteModal, deleting, deleteError, openAdd, openEdit, closeModal, handleSave,
        handleDelete, closeDelete, confirmDelete
    };
}

export type ActivityEditor = ReturnType<typeof useActivityEditor>;
