// @vitest-environment jsdom
import { describe, it, expect, vi, afterEach } from 'vitest';
import { scrollListTop } from './scrollListTop';

const rect = (top: number) => ({ top, bottom: top + 10, left: 0, right: 0, width: 0, height: 10, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

function setup({ listTop, boxTop = 0, scrollTop = 900, scrolls = true }: { listTop: number; boxTop?: number; scrollTop?: number; scrolls?: boolean }) {
    const box = document.createElement('div');
    box.style.overflowY = 'auto';
    const middle = document.createElement('div');
    const list = document.createElement('section');
    middle.appendChild(list); box.appendChild(middle); document.body.appendChild(box);
    Object.defineProperty(box, 'scrollHeight', { value: scrolls ? 4000 : 100 });
    Object.defineProperty(box, 'clientHeight', { value: 800 });
    box.scrollTop = scrollTop;
    box.scrollTo = vi.fn() as unknown as typeof box.scrollTo;
    box.getBoundingClientRect = () => rect(boxTop);
    list.getBoundingClientRect = () => rect(listTop);
    return { box, list };
}

afterEach(() => { document.body.innerHTML = ''; vi.restoreAllMocks(); });

describe('scrollListTop', () => {
    it('scrolls the dashboard box (not the window) so the list top is back in view', () => {
        const win = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
        const { box, list } = setup({ listTop: -700 });
        scrollListTop(list);
        expect(box.scrollTo).toHaveBeenCalledWith({ top: 900 - 700 - 16, behavior: 'smooth' });
        expect(win).not.toHaveBeenCalled();
    });
    it('leaves the box alone when the list top is already on screen', () => {
        const { box, list } = setup({ listTop: 200 });
        scrollListTop(list);
        expect(box.scrollTo).not.toHaveBeenCalled();
    });
    it('jumps without animation under Reduce Motion', () => {
        vi.stubGlobal('matchMedia', (q: string) => ({ matches: q.includes('reduce'), media: q }));
        const { box, list } = setup({ listTop: -50, scrollTop: 40 });
        scrollListTop(list);
        expect(box.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'auto' });
        vi.unstubAllGlobals();
    });
    it('falls back to the window when no ancestor scrolls', () => {
        const win = vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
        Object.defineProperty(window, 'scrollY', { value: 500, configurable: true });
        const { list } = setup({ listTop: -300, scrolls: false });
        scrollListTop(list);
        expect(win).toHaveBeenCalledWith({ top: 500 - 300 - 16, behavior: 'smooth' });
    });
    it('does nothing without an element', () => {
        expect(() => scrollListTop(null)).not.toThrow();
    });
});
