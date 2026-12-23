// @vitest-environment jsdom
// The delete check: the question, a reason when the last Delete was refused,
// and a Delete that can't be pressed while one is on its way.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import DeleteActivityDialog from './DeleteActivityDialog';

afterEach(cleanup);

const deleteButton = () => document.querySelector('.pl-danger-btn') as HTMLButtonElement;

describe('DeleteActivityDialog', () => {
    it('asks, with no reason shown until something was refused', () => {
        const onConfirm = vi.fn();
        render(<DeleteActivityDialog onClose={vi.fn()} onConfirm={onConfirm} />);
        expect(screen.getByText('Delete this scheduled activity?')).toBeTruthy();
        expect(screen.queryByRole('alert')).toBeNull();
        expect(deleteButton().textContent).toBe('Delete');
        fireEvent.click(deleteButton());
        expect(onConfirm).toHaveBeenCalledTimes(1);
    });

    it('shows why the last Delete was refused', () => {
        render(<DeleteActivityDialog onClose={vi.fn()} onConfirm={vi.fn()} error="This activity is no longer on your calendar." />);
        expect(screen.getByRole('alert').textContent).toBe('This activity is no longer on your calendar.');
    });

    it('while deleting, Delete reads Deleting… and does nothing', () => {
        const onConfirm = vi.fn();
        render(<DeleteActivityDialog onClose={vi.fn()} onConfirm={onConfirm} deleting />);
        expect(deleteButton().disabled).toBe(true);
        expect(deleteButton().getAttribute('aria-busy')).toBe('true');
        expect(deleteButton().textContent).toBe('Deleting…');
        fireEvent.click(deleteButton());
        expect(onConfirm).not.toHaveBeenCalled();
    });

    it('Cancel, the ✕ and a click outside close it; a click inside does not', () => {
        const onClose = vi.fn();
        render(<DeleteActivityDialog onClose={onClose} onConfirm={vi.fn()} />);
        fireEvent.click(screen.getByText('Cancel'));
        fireEvent.click(document.querySelector('.close-btn') as Element);
        fireEvent.click(document.querySelector('.modal-overlay') as Element);
        expect(onClose).toHaveBeenCalledTimes(3);
        fireEvent.click(screen.getByText('Delete this scheduled activity?'));
        expect(onClose).toHaveBeenCalledTimes(3);
    });
});
