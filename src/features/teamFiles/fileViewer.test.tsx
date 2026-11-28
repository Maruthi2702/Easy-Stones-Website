// @vitest-environment jsdom
// The in-app viewer: a picture shows itself, a PDF is drawn page by page (and offers a new tab only when it can't be), the
// controls zoom and step through the folder, Esc closes, and the side panel shows a PDF's first page.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import FileViewer from './components/FileViewer';
import PreviewPanel from './components/PreviewPanel';
import type { TeamEntry } from './teamFilesApi';

const request = vi.hoisted(() => vi.fn<typeof fetch>());
const draw = vi.hoisted(() => vi.fn());
vi.mock('../../api/authFetch', () => ({ authFetch: request }));
vi.mock('../../components/shared/viewer/renderPdfPages', async (original) => ({ ...(await original<typeof import('../../components/shared/viewer/renderPdfPages')>()), renderPdfPages: draw }));

const pdf: TeamEntry = { _id: 'p1', name: 'Fabricator price list', type: 'file', contentType: 'application/pdf', content: '/uploads/resources/list.pdf', size: 900_000, createdAt: '2026-10-21T09:00:00.000' };
const photo: TeamEntry = { _id: 'i1', name: 'Moda card', type: 'file', contentType: 'image/webp', content: 'https://cdn.example.test/card.webp', createdAt: '2026-10-27T09:00:00.000' };
const sheet: TeamEntry = { _id: 'x1', name: 'Dealer pricing.xlsx', type: 'file', contentType: 'application/vnd.ms-excel', content: '/uploads/resources/d.xlsx', createdAt: '2026-10-14T09:00:00.000' };
const canvas = () => { const c = document.createElement('canvas'); c.className = 'tf-pdf-page'; return c; };

const show = (entry: TeamEntry, over: Partial<React.ComponentProps<typeof FileViewer>> = {}) => {
    const props = { entry, where: 'All files › Price lists', siblings: [pdf, photo], onStep: vi.fn(), onDownload: vi.fn(), onClose: vi.fn(), ...over };
    render(<FileViewer {...props} />);
    return props;
};

beforeEach(() => { request.mockReset(); draw.mockReset(); draw.mockResolvedValue([]); });
afterEach(() => cleanup());

describe('the viewer', () => {
    it('shows a picture in place, with its details', () => {
        show(photo);
        expect(screen.getByRole('dialog', { name: 'Viewing Moda card' })).toBeTruthy();
        expect((screen.getByAltText('Moda card') as HTMLImageElement).src).toBe('https://cdn.example.test/card.webp');
        expect(screen.getByText(/All files › Price lists/)).toBeTruthy();
    });

    it('draws a PDF here, page by page, with no link out while it works', async () => {
        draw.mockResolvedValue([canvas(), canvas()]);
        const { container } = { container: document.body };
        show(pdf);
        expect(screen.getByText('Opening the PDF…')).toBeTruthy();
        await waitFor(() => expect(container.querySelectorAll('.tf-pdf-page')).toHaveLength(2));
        expect(draw.mock.calls[0][0]).toMatch(/\/uploads\/resources\/list\.pdf$/);
        expect(screen.queryByText(/Open it in a new tab/)).toBeNull();
    });

    it('offers a new tab only when the PDF cannot be drawn', async () => {
        draw.mockRejectedValue(new Error('blocked'));
        show(pdf);
        const note = await screen.findByRole('alert');
        expect(note.textContent).toContain('This PDF can’t be shown here.');
        expect(screen.getByRole('link', { name: 'Open it in a new tab' }).getAttribute('target')).toBe('_blank');
    });

    it('zooms with the buttons and goes back to fit', () => {
        show(photo);
        expect(screen.getByRole('button', { name: /^Zoom 100%/ })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
        fireEvent.click(screen.getByRole('button', { name: 'Zoom in' }));
        expect(screen.getByRole('button', { name: /^Zoom 200%/ })).toBeTruthy();
        expect((screen.getByAltText('Moda card') as HTMLImageElement).style.width).toBe('200%');
        fireEvent.click(screen.getByRole('button', { name: /^Zoom 200%/ }));
        expect(screen.getByRole('button', { name: /^Zoom 100%/ })).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Zoom out' }) as HTMLButtonElement).disabled).toBe(true);
    });

    it('steps to the next and previous file, by button and by arrow key, and not past either end', () => {
        const p = show(pdf);
        expect(screen.getByText('1 of 2')).toBeTruthy();
        expect((screen.getByRole('button', { name: 'Previous file' }) as HTMLButtonElement).disabled).toBe(true);
        fireEvent.click(screen.getByRole('button', { name: 'Next file' }));
        expect(p.onStep).toHaveBeenLastCalledWith(photo);
        fireEvent.keyDown(document, { key: 'ArrowRight' });
        expect(p.onStep).toHaveBeenCalledTimes(2);
        fireEvent.keyDown(document, { key: 'ArrowLeft' });
        expect(p.onStep).toHaveBeenCalledTimes(2); // first file: nothing before it
    });

    it('closes with Esc and with ✕, and downloads', () => {
        const p = show(photo);
        fireEvent.keyDown(document, { key: 'Escape' });
        fireEvent.click(screen.getByRole('button', { name: 'Close' }));
        expect(p.onClose).toHaveBeenCalledTimes(2);
        fireEvent.click(screen.getByRole('button', { name: /Download/ }));
        expect(p.onDownload).toHaveBeenCalledWith(photo);
    });

    it('says a spreadsheet cannot be shown, with no zoom or stepping, and offers Download', () => {
        const p = show(sheet, { siblings: [pdf, photo] });
        expect(screen.getByText('This kind of file can’t be shown here.')).toBeTruthy();
        expect(screen.queryByRole('group', { name: 'Zoom' })).toBeNull();
        expect(screen.queryByRole('group', { name: 'Files in this folder' })).toBeNull(); // it isn't one of the viewable files
        fireEvent.click(screen.getByRole('button', { name: /Download to open it/ }));
        expect(p.onDownload).toHaveBeenCalledWith(sheet);
    });
});

describe('the side panel', () => {
    const panel = (entry: TeamEntry) => render(<PreviewPanel entry={entry} canManage={false} where="All files" onOpen={vi.fn()} onDownload={vi.fn()} onCopyLink={vi.fn()} onTogglePin={vi.fn()} />);

    it('shows a PDF’s first page instead of just an icon', async () => {
        request.mockResolvedValue(Response.json(pdf));
        draw.mockResolvedValue([canvas()]);
        const { container } = panel({ ...pdf, content: undefined });
        await waitFor(() => expect(container.querySelector('.tf-pv-pdf .tf-pdf-page')).toBeTruthy());
        expect(draw.mock.calls[0][2]).toMatchObject({ maxPages: 1 }); // one small page, not the whole document
        expect(container.querySelector('.tf-ext')).toBeNull();
    });

    it('keeps the icon when the PDF cannot be read', async () => {
        request.mockResolvedValue(Response.json(pdf));
        draw.mockRejectedValue(new Error('blocked'));
        const { container } = panel({ ...pdf, content: undefined });
        await waitFor(() => expect(draw).toHaveBeenCalled());
        expect(container.querySelector('.tf-ext')).toBeTruthy();
    });
});
