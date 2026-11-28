// @vitest-environment jsdom
// Team Files' page and its parts: the folder list and tree, opening a folder, search across every folder, what View and
// Manage each show, the new-folder / delete / move dialogs against the server's answers, and the upload queue.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen, waitFor, within } from '@testing-library/react';
import TeamFilesPage from './TeamFilesPage';
import { useTeamFileUploads } from './useTeamFileUploads';
import { folderChoices, trailText } from './folderOptions';
import { entryActions, type EntryHandlers } from './rowActions';
import type { TeamEntry } from './teamFilesApi';

const request = vi.hoisted(() => vi.fn<typeof fetch>());
const sendFile = vi.hoisted(() => vi.fn());
vi.mock('../../api/authFetch', () => ({ authFetch: request }));
vi.mock('./teamFilesApi', async (original) => ({ ...(await original<typeof import('./teamFilesApi')>()), sendFile }));

const PRICE = 'a'.repeat(24);
const BROCH = 'b'.repeat(24);
const PDF = 'c'.repeat(24);
const top: TeamEntry[] = [
    { _id: PRICE, name: 'Price lists', isFolder: true, type: 'folder', files: 3, createdAt: '2026-10-01T09:00:00.000', uploadedByName: 'Krish' },
    { _id: BROCH, name: 'Brochures', isFolder: true, type: 'folder', files: 0, createdAt: '2026-10-02T09:00:00.000' },
    { _id: PDF, name: 'Fabricator price list', type: 'file', contentType: 'application/pdf', size: 900_000, parentId: null, createdAt: '2026-10-21T09:00:00.000', uploadedByName: 'Dana' }
];
const tree = { folders: [{ _id: PRICE, name: 'Price lists', parentId: null, files: 3 }, { _id: BROCH, name: 'Brochures', parentId: null, files: 0 }], topFiles: 1 };

let calls: { url: string; method: string; body?: unknown }[] = [];
function serve(overrides: Record<string, () => Response> = {}) {
    request.mockImplementation(async (input, init) => {
        const url = String(input);
        const method = (init?.method || 'GET').toUpperCase();
        calls.push({ url, method, body: typeof init?.body === 'string' ? JSON.parse(init.body) : init?.body });
        const key = `${method} ${url.replace(/^.*\/api\/team-files/, '')}`;
        if (overrides[key]) return overrides[key]();
        if (url.includes('/search?q=')) return Response.json({ total: 1, items: [{ ...top[2], path: [{ id: PRICE, name: 'Price lists' }] }] });
        if (url.endsWith('/tree')) return Response.json(tree);
        if (url.endsWith('/pinned')) return Response.json({ items: [] });
        if (url.endsWith('/recent')) return Response.json({ items: [top[2]] });
        if (url.includes(`?folder=${PRICE}`)) return Response.json({ folder: { _id: PRICE, name: 'Price lists' }, path: [{ id: PRICE, name: 'Price lists' }], items: [] });
        if (url.endsWith('/api/team-files')) return Response.json({ folder: null, path: [], items: top });
        if (method === 'POST' && url.endsWith('/folders')) return Response.json({ _id: 'n'.repeat(24), name: 'New' }, { status: 201 });
        return Response.json({ message: 'unmocked' }, { status: 404 });
    });
}
// Logins: Manage (every folder), View only, and a Seattle person who can change only Seattle's folder.
const MANAGER = { permissions: ['view_team_files', 'manage_team_files'], assignedLocations: ['*'] };
const VIEWER = { permissions: ['view_team_files'], assignedLocations: ['Seattle'] };
const SEATTLE = { permissions: ['view_team_files', 'manage_local_team_files'], assignedLocations: ['Seattle'], location: 'Seattle' };
const page = (user: unknown) => render(<TeamFilesPage active currentUser={user as never} refreshTrigger={0} sidebarToggle={<button>Menu</button>} />);
const gets = (part: string) => calls.filter((c) => c.method === 'GET' && c.url.includes(part));

beforeEach(() => { calls = []; request.mockReset(); sendFile.mockReset(); window.history.replaceState({}, '', '/sales?tab=team_files'); vi.spyOn(console, 'error').mockImplementation(() => {}); });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('the page', () => {
    it('lists the top of All files with folders first, and the tree with counts', async () => {
        serve(); page(MANAGER);
        const table = await screen.findByRole('table');
        expect(within(table).getAllByRole('row').slice(1).map((r) => r.querySelector('.tf-name-main')?.textContent)).toEqual(['Brochures', 'Price lists', 'Fabricator price list']); // folders first, each newest change first
        const tr = screen.getByRole('navigation', { name: 'Folders' });
        expect(within(tr).getByText('Price lists').closest('button')!.textContent).toContain('3');
        expect(within(tr).getByText('All files').closest('button')!.textContent).toContain('4'); // 3 + 1 at the top
        expect(screen.getByRole('button', { name: 'Menu' })).toBeTruthy();
    });

    it('opens a folder by clicking it, asks for it by id, and puts it in the address', async () => {
        serve(); page(MANAGER);
        fireEvent.click((await screen.findByText('Price lists', { selector: '.tf-name-main' })));
        await waitFor(() => expect(gets(`?folder=${PRICE}`)).toHaveLength(1));
        expect(window.location.search).toContain(`folder=${PRICE}`);
        expect(window.location.search).toContain('tab=team_files');
        expect(await screen.findByText('Nothing in Price lists yet')).toBeTruthy();
    });

    it('starts in the folder the address names, and says so when it has been deleted', async () => {
        window.history.replaceState({}, '', `/sales?tab=team_files&folder=${'d'.repeat(24)}`);
        serve({ [`GET ?folder=${'d'.repeat(24)}`]: () => Response.json({ message: 'That folder was deleted or moved.', folderGone: true }, { status: 404 }) });
        page(MANAGER);
        expect(await screen.findByText(/That folder was deleted or moved\./)).toBeTruthy();
        expect(window.location.search).not.toContain('folder=');
        await screen.findByRole('table');
    });

    it('searches every folder after a pause and shows where each hit is', async () => {
        serve(); page(MANAGER);
        await screen.findByRole('table');
        fireEvent.change(screen.getByLabelText('Search all files'), { target: { value: 'price' } });
        expect(await screen.findByText('1 file matches “price”')).toBeTruthy();
        expect(gets('/search?q=price')).toHaveLength(1);
        expect(screen.getByText('All files › Price lists')).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'Clear search' }));
        expect(await screen.findByText('Brochures', { selector: '.tf-name-main' })).toBeTruthy();
    });

    it('shows Recent when asked', async () => {
        serve(); page(MANAGER);
        fireEvent.click(await screen.findByRole('button', { name: /Recent/ }));
        expect(await screen.findByText('Recently changed')).toBeTruthy();
        expect(gets('/recent').length).toBeGreaterThan(0);
    });
});

const NW = 'e'.repeat(24);
const SEA = 'f'.repeat(24);
const MODA = '9'.repeat(24);
/** The top of All files as a Seattle login is sent it: Nation Wide, Seattle, and an older general folder. */
function serveScoped() {
    const roots: TeamEntry[] = [
        { _id: MODA, name: 'Moda Quartz', isFolder: true, type: 'folder', scope: '', files: 2, createdAt: '2026-10-01T09:00:00.000' },
        { _id: SEA, name: 'Seattle', isFolder: true, type: 'folder', scope: 'location:Seattle', files: 0, createdAt: '2026-11-28T09:00:00.000' },
        { _id: NW, name: 'Nation Wide', isFolder: true, type: 'folder', scope: 'nationwide', files: 0, createdAt: '2026-11-28T09:00:00.000' }
    ];
    serve({
        'GET ': () => Response.json({ folder: null, path: [], items: roots }),
        'GET /tree': () => Response.json({ folders: roots.map((r) => ({ _id: r._id, name: r.name, parentId: null, files: r.files, scope: r.scope })), topFiles: 0 }),
        [`GET ?folder=${NW}`]: () => Response.json({ folder: { _id: NW, name: 'Nation Wide' }, path: [{ id: NW, name: 'Nation Wide' }], items: [] }),
        [`GET ?folder=${SEA}`]: () => Response.json({ folder: { _id: SEA, name: 'Seattle' }, path: [{ id: SEA, name: 'Seattle' }], items: [] })
    });
}
const rowNames = (t: HTMLElement) => within(t).getAllByRole('row').slice(1).map((r) => r.querySelector('.tf-name-main')?.textContent);

describe('Nation Wide and locations', () => {
    it('puts Nation Wide first, then your location marked as yours, then the rest, each saying who it is for', async () => {
        serveScoped(); page(SEATTLE);
        const table = await screen.findByRole('table');
        expect(rowNames(table)).toEqual(['Nation Wide', 'Seattle', 'Moda Quartz']);
        expect(within(table).getByText('Shared with everyone')).toBeTruthy();
        expect(within(table).getByText('Your location · Seattle')).toBeTruthy();
        const tree = screen.getByRole('navigation', { name: 'Folders' });
        expect(within(tree).getByText('Yours')).toBeTruthy();
    });

    it('lets a Seattle login upload (to their own folder) but marks Nation Wide as view only, with no Upload there', async () => {
        serveScoped(); page(SEATTLE);
        expect(await screen.findByRole('button', { name: /Upload/ })).toBeTruthy(); // at the top it goes to Seattle
        fireEvent.click(await screen.findByText('Nation Wide', { selector: '.tf-name-main' }));
        expect(await screen.findByText('View only here')).toBeTruthy();
        expect(await screen.findByText('Nothing has been added here yet.')).toBeTruthy();
        // Only the toolbar's Upload remains (it sends files to Seattle's folder); the empty state has none of its own.
        expect(screen.getAllByRole('button', { name: /Upload/ })).toHaveLength(1);
    });

    it('opens Upload on their own folder, and offers it Seattle only', async () => {
        serveScoped(); page(SEATTLE);
        fireEvent.click(await screen.findByRole('button', { name: /Upload/ }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByText('Seattle')).toBeTruthy();
        expect(within(dialog).queryByText('Nation Wide')).toBeNull();
        expect(within(dialog).queryByText('Moda Quartz')).toBeNull();
    });

    it('lets the Upload folder be found by typing, including the top', async () => {
        serveScoped(); page(MANAGER);
        fireEvent.click(await screen.findByRole('button', { name: /Upload/ }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByText('All files')); // the picker opens on the top for Manage
        const box = await within(dialog).findByPlaceholderText('Find a folder');
        fireEvent.change(box, { target: { value: 'seat' } });
        const options = within(dialog).getAllByRole('option').map((o) => o.textContent);
        expect(options).toEqual(['Seattle']);
        fireEvent.change(box, { target: { value: '' } });
        expect(within(dialog).getAllByRole('option').map((o) => o.textContent)).toEqual(expect.arrayContaining(['All files', 'Nation Wide', 'Seattle', 'Moda Quartz']));
    });

    it('makes a new folder in their own folder when they are standing where they cannot', async () => {
        serveScoped(); page(SEATTLE);
        fireEvent.click(await screen.findByRole('button', { name: /New folder/ }));
        const dialog = await screen.findByRole('dialog');
        expect(within(dialog).getByRole('heading', { name: 'New folder in Seattle' })).toBeTruthy();
        fireEvent.change(within(dialog).getByLabelText(/Folder name/), { target: { value: 'Installers' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Create folder' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: 'Installers', parentId: SEA }));
    });

    it('keeps the built-in folders from being renamed, moved or deleted, even by Manage', async () => {
        serveScoped(); page(MANAGER);
        fireEvent.click(await screen.findByRole('button', { name: 'More for Nation Wide' }));
        expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open folder']);
    });

    it('shows a folder it can change the full menu, and one it cannot only Open', async () => {
        serveScoped(); page(SEATTLE);
        fireEvent.click(await screen.findByRole('button', { name: 'More for Moda Quartz' }));
        expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open folder']);
    });
});

describe('opening a file', () => {
    it('shows a PDF in the app (not a new tab) when Open is picked, and closes back to the list', async () => {
        const open = vi.spyOn(window, 'open').mockImplementation(() => null);
        serve({ [`GET /${PDF}`]: () => Response.json({ ...top[2], content: '/uploads/resources/list.pdf' }) });
        page(MANAGER);
        fireEvent.doubleClick(await screen.findByText('Fabricator price list', { selector: '.tf-name-main' }));
        expect(await screen.findByRole('dialog', { name: 'Viewing Fabricator price list' }, { timeout: 4000 })).toBeTruthy();
        expect(open).not.toHaveBeenCalled();
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => expect(screen.queryByRole('dialog', { name: /Viewing/ })).toBeNull());
    });
});

describe('who sees what', () => {
    it('gives Manage the Upload and New folder buttons and the full menu', async () => {
        serve(); page(MANAGER);
        await screen.findByRole('table');
        expect(screen.getByRole('button', { name: /Upload/ })).toBeTruthy();
        expect(screen.getByRole('button', { name: /New folder/ })).toBeTruthy();
        fireEvent.click(screen.getByRole('button', { name: 'More for Fabricator price list' }));
        const labels = screen.getAllByRole('menuitem').map((m) => m.textContent);
        expect(labels).toEqual(expect.arrayContaining(['Open', 'Download', 'Copy link', 'Pin for the team', 'Rename', 'Move to…', 'Replace file', 'Delete…']));
    });

    it('gives View-only no buttons to change anything, and only Open / Download / Copy link in the menu', async () => {
        serve(); page(VIEWER);
        await screen.findByRole('table');
        expect(screen.queryByRole('button', { name: /Upload/ })).toBeNull();
        expect(screen.queryByRole('button', { name: /New folder/ })).toBeNull();
        fireEvent.click(screen.getByRole('button', { name: 'More for Fabricator price list' }));
        expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Open', 'Download', 'Copy link']);
    });

    it('says nothing has been added to a View-only login, with no Upload button, in an empty folder', async () => {
        serve(); page(VIEWER);
        fireEvent.click(await screen.findByText('Price lists', { selector: '.tf-name-main' }));
        expect(await screen.findByText('Nothing has been added here yet.')).toBeTruthy();
        expect(screen.queryByRole('button', { name: /Upload/ })).toBeNull();
    });
});

describe('dialogs', () => {
    it('makes a folder in the open folder and reloads', async () => {
        serve(); page(MANAGER);
        await screen.findByRole('table');
        fireEvent.click(screen.getByRole('button', { name: /New folder/ }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText(/Folder name/), { target: { value: '  Spec   sheets ' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Create folder' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'POST')?.body).toEqual({ name: '  Spec   sheets ', parentId: null }));
        await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    });

    it('shows the server’s refusal and stays open', async () => {
        serve({ 'POST /folders': () => Response.json({ message: 'Give the folder a name.' }, { status: 400 }) });
        page(MANAGER);
        await screen.findByRole('table');
        fireEvent.click(screen.getByRole('button', { name: /New folder/ }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.change(within(dialog).getByLabelText(/Folder name/), { target: { value: 'x' } });
        fireEvent.click(within(dialog).getByRole('button', { name: 'Create folder' }));
        expect((await screen.findByRole('alert')).textContent).toBe('Give the folder a name.');
        expect(screen.getByRole('dialog')).toBeTruthy();
    });

    it('counts what a folder delete takes from the server before it can be confirmed, then deletes', async () => {
        serve({
            [`GET /${PRICE}/delete-summary`]: () => Response.json({ folders: 2, files: 18 }),
            [`DELETE /${PRICE}`]: () => Response.json({ deleted: true, folders: 2, files: 18 })
        });
        page(MANAGER);
        fireEvent.click(await screen.findByRole('button', { name: 'More for Price lists' }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Delete…' }));
        const dialog = await screen.findByRole('dialog');
        const go = await within(dialog).findByRole('button', { name: 'Delete 18 files' });
        expect(within(dialog).getByText(/2 folders and 18 files/)).toBeTruthy();
        fireEvent.click(go);
        await waitFor(() => expect(calls.some((c) => c.method === 'DELETE' && c.url.endsWith(`/${PRICE}`))).toBe(true));
    });

    it('greys out where a folder cannot go in Move', async () => {
        serve(); page(MANAGER);
        fireEvent.click(await screen.findByRole('button', { name: 'More for Price lists' }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' }));
        const dialog = await screen.findByRole('dialog');
        expect((within(dialog).getByRole('button', { name: /Price lists/ }) as HTMLButtonElement).disabled).toBe(true); // itself
        expect((within(dialog).getByRole('button', { name: /All files/ }) as HTMLButtonElement).disabled).toBe(true); // here now
        fireEvent.click(within(dialog).getByRole('button', { name: /Brochures/ }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Move to Brochures' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ parentId: BROCH }));
    });
});

describe('moves can be undone', () => {
    it('offers Undo after a move and sends the item back where it was', async () => {
        serve({ [`PATCH /${PRICE}`]: () => Response.json({ _id: PRICE, name: 'Price lists' }) });
        page(MANAGER);
        fireEvent.click(await screen.findByRole('button', { name: 'More for Price lists' }));
        fireEvent.click(screen.getByRole('menuitem', { name: 'Move to…' }));
        const dialog = await screen.findByRole('dialog');
        fireEvent.click(within(dialog).getByRole('button', { name: /Brochures/ }));
        fireEvent.click(within(dialog).getByRole('button', { name: 'Move to Brochures' }));
        await waitFor(() => expect(calls.find((c) => c.method === 'PATCH')?.body).toEqual({ parentId: BROCH }));
        expect((await screen.findByRole('status')).textContent).toContain('Moved “Price lists” to Brochures');
        fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
        await waitFor(() => expect(calls.filter((c) => c.method === 'PATCH').at(-1)?.body).toEqual({ parentId: null }));
        expect(await screen.findByText(/Moved back to All files/)).toBeTruthy();
    });
});

describe('the upload queue', () => {
    const file = (name: string, size = 10) => new File([new Uint8Array(size)], name, { type: 'application/pdf' });

    it('sends files one at a time, each named after itself, and tells the page when one is done', async () => {
        const order: string[] = [];
        let release!: () => void;
        sendFile.mockImplementationOnce(async ({ name }) => { order.push(name); await new Promise<void>((r) => { release = r; }); return {}; });
        sendFile.mockImplementationOnce(async ({ name }) => { order.push(name); return {}; });
        const onUploaded = vi.fn();
        const { result } = renderHook(() => useTeamFileUploads({ onUploaded }));
        act(() => result.current.add([{ file: file('Quartz_spec sheet 2026.pdf') }, { file: file('Warranty letter.pdf') }], PRICE, 'Price lists'));
        await waitFor(() => expect(order).toEqual(['Quartz spec sheet 2026']));
        expect(result.current.jobs.find((j) => j.name === 'Warranty letter')!.status).toBe('waiting'); // not started yet
        await act(async () => { release(); });
        await waitFor(() => expect(order).toEqual(['Quartz spec sheet 2026', 'Warranty letter']));
        await waitFor(() => expect(result.current.busy).toBe(false));
        expect(onUploaded).toHaveBeenCalledTimes(2);
        expect(sendFile.mock.calls[0][0]).toMatchObject({ parentId: PRICE });
    });

    it('refuses a file over 200 MB before sending anything, and retries a failed one', async () => {
        sendFile.mockRejectedValueOnce(new Error('Didn’t upload. Check the connection and retry.')).mockResolvedValueOnce({});
        const { result } = renderHook(() => useTeamFileUploads({ onUploaded: vi.fn() }));
        const big = file('Install video.pdf');
        Object.defineProperty(big, 'size', { value: 480 * 1024 * 1024 });
        act(() => result.current.add([{ file: big }, { file: file('a.pdf') }], null, 'All files'));
        await waitFor(() => expect(result.current.jobs.find((j) => j.name === 'a')!.status).toBe('failed'));
        expect(result.current.jobs.find((j) => j.name === 'Install video')!.error).toMatch(/over 200 MB/);
        expect(sendFile).toHaveBeenCalledTimes(1);
        act(() => result.current.retry(result.current.jobs.find((j) => j.name === 'a')!.id));
        await waitFor(() => expect(result.current.jobs.find((j) => j.name === 'a')!.status).toBe('done'));
    });
});

describe('small rules', () => {
    const handlers = Object.fromEntries(['open', 'openFolderOf', 'download', 'copyLink', 'togglePin', 'rename', 'move', 'replace', 'remove'].map((k) => [k, vi.fn()])) as unknown as EntryHandlers;
    const labels = (e: TeamEntry, manage: boolean, where?: 'folder' | 'elsewhere') => entryActions(e, manage, handlers, where).map((i) => i.label);

    it('offers a link Open link and Change link, and no Download', () => {
        const link: TeamEntry = { _id: 'l', name: 'Price book', type: 'link' };
        expect(labels(link, true)).toEqual(['Open link', 'Copy link', 'Pin for the team', 'Rename', 'Move to…', 'Change link', 'Delete…']);
    });
    it('offers a folder only Open, Rename, Move and Delete (nothing to pin, copy or download)', () => {
        expect(labels({ _id: 'f', name: 'Forms', isFolder: true }, true)).toEqual(['Open folder', 'Rename', 'Move to…', 'Delete…']);
        expect(labels({ _id: 'f', name: 'Forms', isFolder: true }, false)).toEqual(['Open folder']);
    });
    it('adds Show in folder to a result that sits away from its own folder, and Unpin to a pinned file', () => {
        expect(labels({ _id: 'p', name: 'x.pdf', type: 'file', pinned: true }, true, 'elsewhere')).toEqual(['Open', 'Show in folder', 'Download', 'Copy link', 'Unpin for the team', 'Rename', 'Move to…', 'Replace file', 'Delete…']);
    });
    it('lists every folder by its whole trail, A–Z, All files first', () => {
        const folders = [{ _id: '2', name: '2026', parentId: '1' }, { _id: '1', name: 'Price lists', parentId: null }, { _id: '3', name: 'Brochures', parentId: null }];
        expect(folderChoices(folders)).toEqual([{ value: '', label: 'All files' }, { value: '3', label: 'Brochures' }, { value: '1', label: 'Price lists' }, { value: '2', label: 'Price lists › 2026' }]);
        expect(trailText([{ name: 'Price lists' }, { name: '2026' }])).toBe('All files › Price lists › 2026');
    });
});
