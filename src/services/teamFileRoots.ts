import * as teamFiles from '../db/teamFiles/index.ts';
import { missingRoots } from '../utils/teamFilesScope.ts';

/**
 * Makes the built-in top-level folders of Team Files (src/utils/teamFilesScope.ts): "Nation Wide" and one folder per
 * location, matched by place so a person's own folder with the same name is never mistaken for one. Safe to run any
 * time: it only adds what is missing. Answers the names it made. The router runs it when someone opens Team Files (the
 * first time after a start, then at most every ten minutes), so a location added later gets its folder without a deploy.
 */
export async function ensureTeamFileRoots(locations: readonly string[], createdAt: string): Promise<string[]> {
  const made: string[] = [];
  for (const root of missingRoots(locations, await teamFiles.folders())) {
    await teamFiles.createResource({
      name: root.name, type: 'folder', content: '', contentType: 'application/vnd.google-apps.folder',
      isFolder: true, parentId: null, scope: root.scope, thumbnail: '', createdAt
    });
    made.push(root.name);
  }
  return made;
}

const EVERY_MS = 10 * 60 * 1000;

/** One shared, throttled run for a router: concurrent callers wait on the same one, and a failure never reaches the page. */
export function throttledRoots(locationNames: (() => Promise<string[]>) | undefined, now: () => string, every = EVERY_MS) {
  let last = 0;
  let running: Promise<void> | null = null;
  return (): Promise<void> => {
    if (!locationNames || Date.now() - last < every) return Promise.resolve();
    running ??= (async () => {
      try {
        await ensureTeamFileRoots(await locationNames(), now());
        last = Date.now();
      } catch (error) {
        console.error('Team Files: couldn’t make the location folders:', error);
      } finally {
        running = null;
      }
    })();
    return running;
  };
}
