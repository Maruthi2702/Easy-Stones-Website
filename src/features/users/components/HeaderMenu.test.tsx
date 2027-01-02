// @vitest-environment jsdom
// The header menu (filters, ⋯): a panel under its icon on desktop and tablet, the Customers bottom sheet on a phone.
import { describe, it, expect, afterEach } from 'vitest';
import { render, screen, cleanup, fireEvent } from '@testing-library/react';
import HeaderMenu from './HeaderMenu';

const setPhone = (phone: boolean) => {
    window.matchMedia = ((q: string) => ({ matches: phone && q.includes('max-width'), media: q, addEventListener: () => {}, removeEventListener: () => {}, addListener: () => {}, removeListener: () => {} })) as unknown as typeof window.matchMedia;
};
const draw = (badge = 0) => render(
    <HeaderMenu kind="dialog" label="Filters" icon={<span>i</span>} badge={badge} active={badge > 0} meta="3 of 9"
        footer={(close) => <button type="button" onClick={close}>Done</button>}>
        {(close) => <button type="button" onClick={close}>Pick</button>}
    </HeaderMenu>
);
afterEach(() => cleanup());

describe('HeaderMenu', () => {
    it('desktop: opens a panel under the icon, with its title, line and footer; the footer closes it', () => {
        setPhone(false);
        draw();
        fireEvent.click(screen.getByLabelText('Filters'));
        const panel = document.querySelector('.users-hm-pop') as Element;
        expect(panel.getAttribute('role')).toBe('dialog');
        expect(panel.textContent).toContain('3 of 9');
        expect(document.querySelector('.cl-sheet')).toBeNull();
        fireEvent.click(screen.getByText('Done'));
        expect(document.querySelector('.users-hm-pop')).toBeNull();
    });
    it('desktop: Escape and a click outside close it', () => {
        setPhone(false);
        draw();
        fireEvent.click(screen.getByLabelText('Filters'));
        fireEvent.keyDown(document.querySelector('.users-hm-pop') as Element, { key: 'Escape' });
        expect(document.querySelector('.users-hm-pop')).toBeNull();
        fireEvent.click(screen.getByLabelText('Filters'));
        fireEvent.mouseDown(document.body);
        fireEvent.pointerDown(document.body);
        expect(document.querySelector('.users-hm-pop')).toBeNull();
    });
    it('phone: opens the full-width bottom sheet with a handle and scrim; the scrim and ✕ close it', () => {
        setPhone(true);
        draw();
        fireEvent.click(screen.getByLabelText('Filters'));
        expect(document.querySelector('.cl-sheet .cl-sheet-handle')).toBeTruthy();
        expect(document.querySelector('.cl-sheet-ft')?.textContent).toContain('Done');
        fireEvent.click(document.querySelector('.cl-scrim') as Element);
        expect(document.querySelector('.cl-sheet')).toBeNull();
        fireEvent.click(screen.getByLabelText('Filters'));
        fireEvent.click(screen.getByLabelText('Close filters'));
        expect(document.querySelector('.cl-sheet')).toBeNull();
    });
    it('shows how many filters are on, and an item can close the menu', () => {
        setPhone(false);
        draw(2);
        expect(screen.getByLabelText('Filters, 2 on').className).toContain('set');
        fireEvent.click(screen.getByLabelText('Filters, 2 on'));
        fireEvent.click(screen.getByText('Pick'));
        expect(document.querySelector('.users-hm-pop')).toBeNull();
    });
});
