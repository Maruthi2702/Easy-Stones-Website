/**
 * Test fixtures only. Who counts as a sales rep is the Sales rep switch on a role (src/utils/salesReps.ts), and the start-up
 * seed gave it to the roles sales_rep, manager, director and admin. Fixtures written with those role labels use these to say
 * so the way the real lists do — a flag on the person (what /api/salesreps sends) or the role's switches (what the server's
 * own staff lists carry). Production code never reads a role's name; this is the seed, restated for tests.
 */
import { SALES_REP } from '../utils/salesReps.ts';

export const SEEDED_REP_ROLES = ['sales_rep', 'manager', 'director', 'admin'];
const seeded = (role: unknown) => SEEDED_REP_ROLES.includes(String(role ?? '').toLowerCase());

/** The person as /api/salesreps sends them: a flag. */
export const withRepFlag = <T extends { role?: unknown }>(person: T): T & { isSalesRep: boolean } => ({ ...person, isSalesRep: seeded(person.role) });

/** The person as the server's staff lists carry them: their role's switches. */
export const withRepSwitch = <T extends { role?: unknown; permissions?: string[] }>(person: T): T & { permissions: string[] } => ({
  ...person,
  permissions: [...(person.permissions ?? []), ...(seeded(person.role) ? [SALES_REP] : [])]
});

/** The role records a test database needs for the same thing: a role's switches by name. */
export const seededRepRoleSwitches = (): Record<string, string[]> => Object.fromEntries(SEEDED_REP_ROLES.map((r) => [r, [SALES_REP]]));
