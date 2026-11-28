import { describe, it, expect } from 'vitest';
import {
  NATION_WIDE, parsePlace, locationScope, isPlaceRoot, viewerOf, rootFolderOf, canReadIn, canWriteIn, canChangeAnything,
  readableFolderIds, writableFolders, orderRoots, missingRoots, isMine, placeLabel
} from './teamFilesScope.ts';

// Nation Wide, Seattle (with 2026 inside it), Spokane, and an old general folder with a subfolder.
const F = [
  { _id: 'nw', name: 'Nation Wide', parentId: null, scope: NATION_WIDE },
  { _id: 'sea', name: 'Seattle', parentId: null, scope: locationScope('Seattle') },
  { _id: 'sea26', name: '2026', parentId: 'sea', scope: '' },
  { _id: 'spo', name: 'Spokane', parentId: null, scope: locationScope('Spokane') },
  { _id: 'old', name: 'Moda Quartz', parentId: null, scope: '' },
  { _id: 'oldsub', name: 'Care', parentId: 'old' }
];
const V = ['view_team_files'];
const seattleStaff = { permissions: [...V, 'manage_local_team_files'], assignedLocations: ['Seattle'], location: 'Seattle' };
const seattleViewer = { permissions: V, assignedLocations: ['Seattle'] };
const manager = { permissions: [...V, 'manage_team_files', 'manage_local_team_files'], assignedLocations: ['Seattle'] };
const allLoc = { permissions: [...V, 'manage_local_team_files'], assignedLocations: ['*'] };
const nobody = { permissions: [] as string[], assignedLocations: ['Seattle'] };

describe('places', () => {
  it('reads a place from a folder’s scope; anything else is general', () => {
    expect(parsePlace(NATION_WIDE)).toEqual({ kind: 'nationwide' });
    expect(parsePlace('location:Seattle')).toEqual({ kind: 'location', location: 'Seattle' });
    expect(parsePlace('location:')).toEqual({ kind: 'general' });
    expect(parsePlace('')).toEqual({ kind: 'general' });
    expect(parsePlace(undefined)).toEqual({ kind: 'general' });
    expect(isPlaceRoot(F[0])).toBe(true);
    expect(isPlaceRoot(F[4])).toBe(false);
  });

  it('finds the top-level folder an item sits under, at any depth', () => {
    expect(rootFolderOf('sea26', F)?._id).toBe('sea');
    expect(rootFolderOf('oldsub', F)?._id).toBe('old');
    expect(rootFolderOf('nw', F)?._id).toBe('nw');
    expect(rootFolderOf(null, F)).toBeNull();
    expect(rootFolderOf('gone', F)).toBeNull();
  });

  it('knows an all-locations login, and a home location counts as theirs', () => {
    expect(viewerOf(allLoc).all).toBe(true);
    expect(viewerOf({ assignedLocations: ['Seattle'], location: 'Kent' }).locations).toEqual(new Set(['seattle', 'kent']));
    expect(isMine(locationScope('seattle'), viewerOf(seattleStaff))).toBe(true);
    expect(isMine(locationScope('Spokane'), viewerOf(seattleStaff))).toBe(false);
  });
});

describe('who reads what', () => {
  it('shows a location its own folder, Nation Wide and the general folders, and hides other locations', () => {
    for (const id of ['nw', 'sea', 'sea26', 'old', 'oldsub', null]) expect(canReadIn(seattleViewer, id, F)).toBe(true);
    expect(canReadIn(seattleViewer, 'spo', F)).toBe(false);
  });
  it('lets an all-locations login read every folder', () => {
    expect(canReadIn(allLoc, 'spo', F)).toBe(true);
  });
  it('needs View, and a folder that exists', () => {
    expect(canReadIn(nobody, 'nw', F)).toBe(false);
    expect(canReadIn(seattleViewer, 'gone', F)).toBe(false);
  });
  it('lists the folder ids a login may read, for the queries (null = all)', () => {
    expect(readableFolderIds(seattleViewer, F)?.sort()).toEqual(['nw', 'old', 'oldsub', 'sea', 'sea26']);
    expect(readableFolderIds(allLoc, F)).toBeNull();
    expect(readableFolderIds({ permissions: V }, F)?.sort()).toEqual(['nw', 'old', 'oldsub']);
  });
});

describe('who changes what', () => {
  it('lets Manage own location change its own location’s folder and nothing else', () => {
    expect(canWriteIn(seattleStaff, 'sea', F)).toBe(true);
    expect(canWriteIn(seattleStaff, 'sea26', F)).toBe(true);
    expect(canWriteIn(seattleStaff, 'spo', F)).toBe(false);
    expect(canWriteIn(seattleStaff, 'nw', F)).toBe(false);
    expect(canWriteIn(seattleStaff, 'old', F)).toBe(false);
    expect(canWriteIn(seattleStaff, null, F)).toBe(false);
  });
  it('gives an all-locations login with only Manage own location every location, but not Nation Wide or a general folder', () => {
    expect(canWriteIn(allLoc, 'sea', F)).toBe(true);
    expect(canWriteIn(allLoc, 'spo', F)).toBe(true);
    expect(canWriteIn(allLoc, 'nw', F)).toBe(false);
    expect(canWriteIn(allLoc, 'old', F)).toBe(false);
    expect(canWriteIn({ ...allLoc, permissions: [...V, 'manage_team_files'] }, 'nw', F)).toBe(true);
  });
  it('gives Manage every folder and the top', () => {
    for (const id of ['nw', 'sea', 'spo', 'old', 'oldsub', null]) expect(canWriteIn(manager, id, F)).toBe(true);
    expect(canWriteIn(manager, 'gone', F)).toBe(false);
  });
  it('gives View alone nothing', () => {
    expect(canWriteIn(seattleViewer, 'sea', F)).toBe(false);
    expect(canChangeAnything(seattleViewer)).toBe(false);
    expect(canChangeAnything(seattleStaff)).toBe(true);
  });
  it('offers the Upload chooser only the folders a login can change', () => {
    expect(writableFolders(seattleStaff, F).map((f) => f._id)).toEqual(['sea', 'sea26']);
    expect(writableFolders(manager, F)).toHaveLength(F.length);
  });
});

describe('the built-in folders', () => {
  it('orders the top: Nation Wide, the login’s own location, the general folders, then other locations', () => {
    const roots = F.filter((f) => !f.parentId);
    expect(orderRoots(roots, seattleStaff).map((r) => r.name)).toEqual(['Nation Wide', 'Seattle', 'Moda Quartz', 'Spokane']);
  });
  it('lists the ones still to make: Nation Wide and each location, matched by place not by name', () => {
    expect(missingRoots(['Seattle', 'Spokane', 'Kent'], F)).toEqual([{ name: 'Kent', scope: 'location:Kent' }]);
    expect(missingRoots(['Seattle'], [])).toEqual([{ name: 'Nation Wide', scope: NATION_WIDE }, { name: 'Seattle', scope: 'location:Seattle' }]);
    // A person's own general folder called "Seattle" doesn't count as the location's folder.
    expect(missingRoots(['Seattle'], [{ _id: 'x', name: 'Seattle', parentId: null, scope: '' }, F[0]])).toEqual([{ name: 'Seattle', scope: 'location:Seattle' }]);
    expect(missingRoots(['*', ' ', 'Seattle', 'Seattle'], [F[0]])).toEqual([{ name: 'Seattle', scope: 'location:Seattle' }]);
  });
});

describe('labels', () => {
  it('says who a built-in folder is for', () => {
    const v = viewerOf(seattleStaff);
    expect(placeLabel(NATION_WIDE, v)).toBe('Shared with everyone');
    expect(placeLabel('location:Seattle', v)).toBe('Your location · Seattle');
    expect(placeLabel('location:Spokane', v)).toBe('Spokane location');
    expect(placeLabel('', v)).toBe('');
  });
});
