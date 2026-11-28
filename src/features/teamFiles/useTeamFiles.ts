import { API_URL } from '../../config/api';
import { authFetch } from '../../api/authFetch';
import type { Loose } from '../../types/records';

/** The page's delete check (visits, resources and contacts ask it before deleting). */
export type DeleteRequest = { isOpen: boolean; isDeleting?: boolean; type: string; id: string | null; customerId?: string | null; message: string };

/**
 * What the rest of Sales still takes from Team Files: downloading an attachment. The visit and resource forms call
 * `handleDashboardDownload` with a record that already has its content; a Team Files item from a list doesn't, so its
 * content is read first from /api/team-files/:id. (The page itself is TeamFilesPage, with useTeamFilesData.)
 */
export function useTeamFiles() {
    const ensureResourceContent = async (resource: Loose): Promise<Loose> => {
        if (resource.isFolder || resource.type === 'link' || resource.content) return resource;
        try {
            const response = await authFetch(`${API_URL}/api/team-files/${resource._id}`);
            if (response.ok) return await response.json();
        } catch (error) {
            console.error('Error fetching full resource:', error);
        }
        return resource;
    };

    const handleDashboardDownload = async (resource: Loose) => {
        const fullResource = await ensureResourceContent(resource);
        if (fullResource.type === 'link') {
            window.open(fullResource.content, '_blank');
            return;
        }
        const link = document.createElement('a');
        link.href = fullResource.content.startsWith('data:')
            ? fullResource.content
            : (fullResource.content.startsWith('/') ? `${API_URL}${fullResource.content}` : fullResource.content);
        link.download = fullResource.name || 'download';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
    };

    return { handleDashboardDownload };
}

/** What the hook returns, for the shell to take as one prop. */
export type TeamFiles = ReturnType<typeof useTeamFiles>;
