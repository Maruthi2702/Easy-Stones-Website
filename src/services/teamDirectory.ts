import type { Request } from 'express';
/**
 * The server's side of teamScope.js: reads the staff list (who works where)
 * and answers, for one request, whose work the person sees on the dashboard
 * and who is on their team for Edit/Delete. Read fresh each time on Render; a
 * Lambda keeps it until Users & Roles changes (useStaffDirectoryCache below).
 */
import * as staffData from '../db/staff/index.ts';
import mongoose from 'mongoose';
import { teammatesOf, visiblePeople, narrowPeople, parseRepsParam, calendarPeople, reachOf, scopeOf } from '../utils/teamScope.ts';
import { displayNameOf } from '../utils/salesReps.ts';
import { attachPermissions } from './rolePermissions.ts';

// Each person carries their role's switches (rolePermissions.ts): the Route Planner's scope asks who is a sales rep.
// reportsToId and isActive feed the org chart (My people, and who skips their branch: src/utils/orgChart.ts).
const loadStaffDirectory = async () => attachPermissions(await staffData.findUsers({}, { select: '_id role location assignedLocations displayName username reportsToId isActive' }));

type DirectoryCache = (load: typeof loadStaffDirectory) => ReturnType<typeof loadStaffDirectory>;
let directoryCache: DirectoryCache | null = null;
/**
 * On a Lambda, server.ts keeps the list in its versioned cache (src/services/versionedCache.ts: dropped as soon
 * as Users & Roles changes, and at most a minute old). Unset (Render, tests): read fresh each time.
 */
export const useStaffDirectoryCache = (cache: DirectoryCache | null) => { directoryCache = cache; };

/** Everyone's role, branches and name; also what the Route Planner's scope rule reads (src/routes/customerMap.ts). */
export const staffDirectory = () => (directoryCache ? directoryCache(loadStaffDirectory) : loadStaffDirectory());

/** The signed-in staff member as teamScope.js reads them. */
export const viewerOf = (req: Request) => ({
  id: String(req.userId || ''),
  permissions: req.user?.permissions,
  assignedLocations: req.user?.assignedLocations,
  location: req.user?.location
});

/** Who is on this person's team (ALL_PEOPLE or a Set of ids) — for canModifyVisit / canDeleteVisit. */
export const teamOfRequest = async (req: Request) => teammatesOf(viewerOf(req), await staffDirectory());

/** Everything this person reaches (teamScope.ts reachOf) — for canModifyVisit / canDeleteVisit / canReleaseLead at any level. */
export const reachOfRequest = async (req: Request) => reachOf(viewerOf(req), await staffDirectory());

/** Whose work this person reaches on one people feature (accessLevels.ts FEATURES): ALL_PEOPLE or a Set of ids. */
export const scopeOfRequest = async (req: Request, featureId: string) => scopeOf(viewerOf(req), featureId, await staffDirectory());

/** The unfiltered read scope, also used for customer history and single details. */
export const visiblePeopleOfRequest = async (req: Request) => visiblePeople(viewerOf(req), await staffDirectory());

/** Whose entries the dashboard shows, narrowed by ?reps= (People filter) and ?location=. */
export const dashboardPeopleOf = async (req: Request) => {
  const viewer = viewerOf(req);
  const staff = await staffDirectory();
  return narrowPeople(
    visiblePeople(viewer, staff),
    { reps: parseRepsParam(req.query?.reps, viewer.id), location: req.query?.location },
    staff
  );
};

/**
 * Whose calendar entries GET /api/schedule?scope=team sends (teamScope.js's
 * calendarPeople), narrowed by ?reps= and ?location=, and each person's name
 * by id for labelling the entries.
 */
export const calendarPeopleOf = async (req: Request) => {
  const viewer = viewerOf(req);
  const staff = await staffDirectory();
  const people = narrowPeople(
    calendarPeople(viewer, staff),
    { reps: parseRepsParam(req.query?.reps, viewer.id), location: req.query?.location },
    staff
  );
  const nameOf = new Map(staff.map((u) => [String(u._id), displayNameOf(u)]));
  return { people, nameOf };
};

/** An id in every form it may be stored in on a visit or resource. */
export const idVariants = (id: string) =>
  (mongoose.Types.ObjectId.isValid(id) && String(new mongoose.Types.ObjectId(id)) === id
    ? [id, new mongoose.Types.ObjectId(id)]
    : [id]);
