/**
 * The access sign-off check (design: the claude.ai Doc **Who sees whom**). READ ONLY: every query runs inside a READ
 * ONLY transaction, so it can't change anything. It prints:
 *   1. who would see anyone different from before access levels arrived (phase 1 is signed off when this is empty),
 *   2. who the skip rule would hide from whom if it were turned on (src/utils/teamScope.ts SKIP_RULE_ON),
 *   3. who needs a Reports to and lacks one, whose manager is deactivated, and anyone on a Reports to loop.
 *
 *   node scripts/access-levels-check.ts            names only
 *   node scripts/access-levels-check.ts --json     the whole answer as JSON
 *
 * Run it where the database is reachable (on Render: the service → Shell), like the other pg check scripts.
 * It reads users, their locations and their role's switches; it never prints an email, phone or password.
 */
import pg from 'pg';
import { iamPoolConfig, iamTargetFrom } from '../src/db/rdsConnection.ts';
import { checkAccess } from '../src/utils/accessCheck.ts';

const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (on Render: the service → Shell).');
  process.exit(1);
}
const asJson = process.argv.includes('--json');
const target = iamTargetFrom(url, process.env.AWS_REGION);
const client = new pg.Client(target ? await iamPoolConfig(target) : { connectionString: url, connectionTimeoutMillis: 10_000 });

try {
  await client.connect();
  await client.query('BEGIN READ ONLY');
  const { rows } = await client.query(`
    SELECT u.id::text AS id, coalesce(nullif(u.display_name, ''), u.username) AS name, u.role, u.is_active,
           u.reports_to_id::text AS reports_to_id, h.name AS home,
           coalesce((SELECT array_agg(l.name) FROM user_locations ul JOIN locations l ON l.id = ul.location_id WHERE ul.user_id = u.id), '{}') AS assigned,
           coalesce(r.permissions, '{}') AS permissions
      FROM users u LEFT JOIN locations h ON h.id = u.home_location_id LEFT JOIN roles r ON r.name = u.role`);
  await client.query('ROLLBACK');
  const staff = rows.map((r) => ({
    _id: r.id, isActive: r.is_active !== false, reportsToId: r.reports_to_id, location: r.home || '',
    assignedLocations: r.assigned, permissions: r.permissions, role: r.role
  }));
  const result = checkAccess(staff);
  if (asJson) { console.log(JSON.stringify(result, null, 2)); process.exit(0); }
  const name = new Map(rows.map((r) => [r.id, `${r.name} (${r.role})`]));
  const names = (ids: string[]) => ids.map((id) => name.get(id) || id).join(', ');
  console.log(`${result.people} staff accounts read.\n`);
  console.log(result.changed.length ? `1. ${result.changed.length} changes in who sees whom:` : '1. Nobody sees anyone different from before. ✓');
  for (const c of result.changed) console.log(`   ${name.get(c.viewer)} · ${c.feature}${c.gained.length ? ` · now also sees ${names(c.gained)}` : ''}${c.lost.length ? ` · no longer sees ${names(c.lost)}` : ''}`);
  console.log(result.skipHidden.length ? `\n2. With the skip rule on, ${result.skipHidden.length} people would be hidden from their branch:` : '\n2. The skip rule would hide nobody today.');
  for (const s of result.skipHidden) console.log(`   ${name.get(s.person)} · hidden from ${names(s.hiddenFrom)}`);
  console.log('\n3. Reports to:');
  console.log(`   needs one and has none: ${names(result.flags.needsReportsTo) || 'nobody'}`);
  console.log(`   manager is deactivated: ${names(result.flags.managerInactive) || 'nobody'}`);
  console.log(`   on a loop: ${names(result.flags.onLoop) || 'nobody'}`);
} catch (err) {
  console.error('Access check failed:', (err as Error).message);
  process.exitCode = 1;
} finally {
  await client.end().catch(() => {});
}
