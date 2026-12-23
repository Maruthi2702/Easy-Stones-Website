/**
 * After a page change, bring the top of a list back into view (ISS-UX-02).
 *
 * The dashboard scrolls inside its own box (`.sales-dashboard-v2`, overflow-y: auto), not the window, so
 * `window.scrollTo` did nothing and people landed at the bottom of the new page. This scrolls the nearest
 * ancestor that actually scrolls, and only that one — `scrollIntoView` would also scroll `body`, which is a
 * scroll box in this app and jumps the page (see CLAUDE.md → Locations). Smooth unless Reduce Motion is on.
 */
export function scrollListTop(el: HTMLElement | null, gap = 16): void {
    if (!el || typeof window === 'undefined') return;
    let box: HTMLElement | null = el.parentElement;
    while (box && box !== document.body && box !== document.documentElement) {
        const { overflowY } = window.getComputedStyle(box);
        if ((overflowY === 'auto' || overflowY === 'scroll') && box.scrollHeight > box.clientHeight) break;
        box = box.parentElement;
    }
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    const behavior: ScrollBehavior = reduce ? 'auto' : 'smooth';
    if (!box || box === document.body || box === document.documentElement) {
        const top = el.getBoundingClientRect().top + window.scrollY - gap;
        if (top < window.scrollY) window.scrollTo({ top: Math.max(0, top), behavior });
        return;
    }
    const offset = el.getBoundingClientRect().top - box.getBoundingClientRect().top;
    // Only upwards: a list whose top is already on screen stays where it is.
    if (offset < gap) box.scrollTo({ top: Math.max(0, box.scrollTop + offset - gap), behavior });
}
