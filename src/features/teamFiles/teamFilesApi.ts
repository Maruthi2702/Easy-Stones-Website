import { API_URL } from '../../config/api';
import { authFetch } from '../../api/authFetch';
import { stageFile } from '../../api/stagedUpload';
import type { Crumb, TeamItem } from '../../utils/teamFiles';

/** What /api/team-files sends for one item: the rules' shape plus who added / changed it and where it sits. */
export type TeamEntry = TeamItem & {
    uploadedByName?: string;
    updatedByName?: string;
    /** Folders: how many files sit directly inside. */
    files?: number;
    /** Search, Pinned and Recent: the folders it sits in, top first. */
    path?: Crumb[];
    pinned?: boolean;
    pinnedAt?: string;
    /** A top-level folder's place: '' general, 'nationwide', 'location:<name>' (src/utils/teamFilesScope.ts). */
    scope?: string;
    /** Only on GET /:id: a stored file's address, or a link's URL. */
    content?: string;
};

export type TreeFolder = { _id: string; name: string; parentId: string | null; files: number; scope?: string };
export type FolderListing = { folder: { _id: string; name: string } | null; path: Crumb[]; items: TeamEntry[]; canWrite?: boolean };

/** An answer that wasn't ok: the server's sentence, and whether it said the folder is gone. */
export class TeamFilesError extends Error {
    gone: boolean;
    status: number;
    constructor(message: string, status: number, gone = false) {
        super(message);
        this.gone = gone;
        this.status = status;
    }
}

const base = `${API_URL}/api/team-files`;

async function read<T>(response: Response, fallback: string): Promise<T> {
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new TeamFilesError(body.message || fallback, response.status, Boolean(body.folderGone));
    return body as T;
}

export async function listFolder(folderId: string | null): Promise<FolderListing> {
    const query = folderId ? `?folder=${encodeURIComponent(folderId)}` : '';
    return read(await authFetch(`${base}${query}`), 'Couldn’t load Team Files. Try again.');
}

export async function loadTree(): Promise<{ folders: TreeFolder[]; topFiles: number }> {
    return read(await authFetch(`${base}/tree`), 'Couldn’t load the folders. Try again.');
}

export async function searchFiles(q: string): Promise<{ items: TeamEntry[]; total: number }> {
    return read(await authFetch(`${base}/search?q=${encodeURIComponent(q)}`), 'Search failed. Try again.');
}

export async function loadPinned(): Promise<TeamEntry[]> {
    return (await read<{ items: TeamEntry[] }>(await authFetch(`${base}/pinned`), 'Couldn’t load pinned files.')).items;
}

export async function loadRecent(): Promise<TeamEntry[]> {
    return (await read<{ items: TeamEntry[] }>(await authFetch(`${base}/recent`), 'Couldn’t load recent files.')).items;
}

/** One item with its content (the preview and Download need it; lists never carry it). */
export async function getEntry(id: string): Promise<TeamEntry> {
    return read(await authFetch(`${base}/${id}`), 'Couldn’t open that file. Try again.');
}

export async function addFolder(name: string, parentId: string | null): Promise<TeamEntry> {
    return read(await authFetch(`${base}/folders`, { method: 'POST', body: JSON.stringify({ name, parentId }) }), 'The folder didn’t save. Try again.');
}

export async function addLink(name: string, url: string, parentId: string | null): Promise<TeamEntry> {
    const form = new FormData();
    form.append('name', name);
    form.append('kind', 'link');
    form.append('url', url);
    if (parentId) form.append('parentId', parentId);
    return read(await authFetch(base, { method: 'POST', body: form }), 'The link didn’t save. Try again.');
}

/** Rename, move (`parentId`, null = the top) or pin; only what is sent changes. */
export async function changeEntry(id: string, patch: { name?: string; parentId?: string | null; pinned?: boolean }): Promise<TeamEntry> {
    return read(await authFetch(`${base}/${id}`, { method: 'PATCH', body: JSON.stringify(patch) }), 'The change didn’t save. Try again.');
}

export async function replaceLink(id: string, url: string): Promise<TeamEntry> {
    return read(await authFetch(`${base}/${id}`, { method: 'PUT', body: JSON.stringify({ url }) }), 'The link didn’t save. Try again.');
}

export async function deleteSummaryOf(id: string): Promise<{ folders: number; files: number }> {
    return read(await authFetch(`${base}/${id}/delete-summary`), 'Couldn’t count what’s inside. Try again.');
}

export async function deleteEntry(id: string): Promise<{ deleted: boolean; folders: number; files: number }> {
    return read(await authFetch(`${base}/${id}`, { method: 'DELETE' }), 'The delete didn’t go through. Try again.');
}

/** A small preview picture for an image, sent with the upload (the list shows no thumbnails; the server stores it for later). */
async function thumbnailOf(file: File): Promise<string> {
    if (!file.type.startsWith('image/') || typeof document === 'undefined') return '';
    try {
        const url = URL.createObjectURL(file);
        const img = await new Promise<HTMLImageElement>((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = reject;
            el.src = url;
        });
        URL.revokeObjectURL(url);
        const canvas = document.createElement('canvas');
        canvas.width = 200;
        canvas.height = Math.max(1, Math.round((img.height * 200) / Math.max(img.width, 1)));
        canvas.getContext('2d')?.drawImage(img, 0, 0, canvas.width, canvas.height);
        return canvas.toDataURL('image/jpeg', 0.7);
    } catch {
        return '';
    }
}

/**
 * Upload (or replace, with `replaceId`) one file, reporting progress. It uses XMLHttpRequest because fetch can't say how much
 * of an upload has gone; it sends the same cookie and bearer token authFetch does. A 401 means the session is gone.
 */
export async function sendFile(
    { file, name, parentId, replaceId }: { file: File; name: string; parentId: string | null; replaceId?: string },
    onProgress: (fraction: number) => void,
    signal?: AbortSignal
): Promise<TeamEntry> {
    const thumbnail = await thumbnailOf(file);
    // A big file goes straight to S3 and only its key reaches the server (a Lambda takes 6 MB a request); anything the
    // browser or the bucket won't do falls back to the ordinary upload below.
    const staged = await stageFile(file, 'team-files', onProgress, signal);
    const form = new FormData();
    form.append('name', name);
    if (parentId && !replaceId) form.append('parentId', parentId);
    if (!staged) form.append('file', file);
    if (thumbnail) form.append('thumbnail', thumbnail);

    return new Promise<TeamEntry>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open(replaceId ? 'PUT' : 'POST', replaceId ? `${base}/${replaceId}` : base);
        xhr.withCredentials = true;
        xhr.upload.onprogress = (e) => { if (e.lengthComputable) onProgress(e.loaded / e.total); };
        xhr.onerror = () => reject(new TeamFilesError('Didn’t upload. Check the connection and retry.', 0));
        xhr.onabort = () => reject(new TeamFilesError('Cancelled.', 0));
        xhr.onload = () => {
            let body: { message?: string } = {};
            try { body = JSON.parse(xhr.responseText || '{}'); } catch { /* an HTML error page from a proxy */ }
            if (xhr.status >= 200 && xhr.status < 300) resolve(body as TeamEntry);
            else reject(new TeamFilesError(xhr.status === 401 ? 'You were signed out. Sign in again, then retry.' : body.message || 'Didn’t upload. Try again.', xhr.status));
        };
        signal?.addEventListener('abort', () => xhr.abort());
        if (staged) {
            xhr.setRequestHeader('Content-Type', 'application/json');
            xhr.send(JSON.stringify({ name, ...(parentId && !replaceId ? { parentId } : {}), ...(thumbnail ? { thumbnail } : {}), stagedKey: staged.stagedKey, filename: file.name, contentType: file.type }));
        } else xhr.send(form);
    });
}

/** Where a stored file can be fetched from (a link, a CDN address, or a path on this server). */
export const hrefOf = (content: string | undefined) =>
    !content ? '' : /^(https?:|data:)/i.test(content) ? content : `${API_URL}${content}`;

/** A page address that opens a folder (and selects a file) in Team Files, for "Copy link". */
export function shareUrl(folderId: string | null, fileId?: string): string {
    const url = new URL(window.location.href);
    url.search = '';
    url.searchParams.set('tab', 'team_files');
    if (folderId) url.searchParams.set('folder', folderId);
    if (fileId) url.searchParams.set('file', fileId);
    return url.toString();
}
