/**
 * Why is one person quiet on Team Location? Read-only: finds the person by name or username, then prints
 * their consent, the phone's last heartbeat, the last saved position and the points kept per day.
 * Everything runs inside a READ ONLY transaction, so it can't change anything.
 *
 *   npm run pg:location-check -- sree
 *   npm run pg:location-check -- sree --days=7 --zone=America/New_York
 *
 * Run it where the database is reachable (on Render: the service → Shell); from any other address the
 * connection times out, like pg-ping. Prints times in --zone (default America/New_York, Atlanta).
 * The point list gives counts and times, never a trail; the last position is printed once.
 */
import pg from 'pg';
import { iamPoolConfig, iamTargetFrom } from '../src/db/rdsConnection.ts';
import { CONSENT_VERSION } from '../src/utils/locationTracking.ts';

const args = process.argv.slice(2);
const flag = (name: string, fallback: string) => args.find(a => a.startsWith(`--${name}=`))?.slice(name.length + 3) || fallback;
const who = args.find(a => !a.startsWith('--'));
const days = Math.min(30, Math.max(1, Number(flag('days', '5')) || 5));
const zone = flag('zone', 'America/New_York');

if (!who) {
  console.error('Say who: npm run pg:location-check -- <name or username> [--days=5] [--zone=America/New_York]');
  process.exit(1);
}
const url = process.env.DATABASE_URL;
if (!url) {
  console.error('DATABASE_URL is not set (on Render: the service → Shell).');
  process.exit(1);
}

const target = iamTargetFrom(url, process.env.AWS_REGION);
const config = target ? await iamPoolConfig(target) : { connectionString: url, connectionTimeoutMillis: 10_000 };
const client = new pg.Client(config);

const at = (d: Date | string | null) => d ? new Date(d).toLocaleString('en-US', { timeZone: zone, dateStyle: 'medium', timeStyle: 'short' }) : '—';
const ago = (d: Date | string | null) => {
  if (!d) return '';
  const min = Math.round((Date.now() - new Date(d).getTime()) / 60000);
  return min < 90 ? ` (${min} min ago)` : min < 60 * 48 ? ` (${Math.round(min / 60)} h ago)` : ` (${Math.round(min / 1440)} days ago)`;
};

try {
  await client.connect();
  await client.query('BEGIN READ ONLY');

  const like = `%${who.replace(/[%_\\]/g, m => `\\${m}`)}%`;
  const found = await client.query(
    `SELECT id::text AS id, username, display_name, role, is_active
       FROM users WHERE username ILIKE $1 OR display_name ILIKE $1 ORDER BY display_name LIMIT 10`, [like]);
  if (found.rows.length === 0) { console.error(`Nobody matches "${who}".`); process.exitCode = 1; }
  else if (found.rows.length > 1) {
    console.error(`"${who}" matches ${found.rows.length} people — use a more exact name or the username:`);
    for (const r of found.rows) console.error(`  ${r.username}  (${r.display_name || '—'}, ${r.role}${r.is_active ? '' : ', deactivated'})`);
    process.exitCode = 1;
  } else {
    const p = found.rows[0];
    console.log(`${p.display_name || p.username} (${p.username}) · ${p.role}${p.is_active ? '' : ' · DEACTIVATED'} · times in ${zone}, now ${at(new Date())}\n`);

    const roleOn = await client.query(
      `SELECT 1 FROM roles WHERE name = $1 AND 'track_location' = ANY(permissions)`, [p.role]);
    console.log(`Role "${p.role}" tracked (track_location): ${roleOn.rows.length ? 'yes' : 'NO — the phone is refused'}`);

    const consents = await client.query(
      `SELECT version, consented_at, device FROM location_consents WHERE user_id = $1 ORDER BY version`, [p.id]);
    console.log(`\nConsent (current wording is version ${CONSENT_VERSION}):`);
    if (!consents.rows.length) console.log('  none — every point from this phone is refused (403 consent)');
    for (const c of consents.rows) console.log(`  v${c.version} agreed ${at(c.consented_at)}${c.version === CONSENT_VERSION ? '  ← current' : '  (older wording)'}  ${String(c.device).slice(0, 60)}`);
    if (consents.rows.length && !consents.rows.some(c => c.version === CONSENT_VERSION)) console.log('  ⚠ no row for the current wording — points are refused until they agree again');

    const h = (await client.query(
      `SELECT permission, low_power, battery_pct, charging, app_version, queued, reported_at, received_at
         FROM location_device_health WHERE user_id = $1`, [p.id])).rows[0];
    console.log('\nPhone\'s last heartbeat:');
    if (!h) console.log('  none — the app has never reported');
    else {
      console.log(`  reported ${at(h.reported_at)}${ago(h.reported_at)} · reached the server ${at(h.received_at)}`);
      console.log(`  permission ${h.permission} · Low Power ${h.low_power ? 'ON' : 'off'} · battery ${h.battery_pct ?? '?'}%${h.charging ? ' (charging)' : ''} · waiting to send ${h.queued} · app ${h.app_version || '?'}`);
    }

    const l = (await client.query(
      `SELECT recorded_at, lat, lng, accuracy_m, updated_at FROM location_latest WHERE user_id = $1`, [p.id])).rows[0];
    console.log('\nLast saved position:');
    if (!l) console.log('  none — no point has ever been kept');
    else console.log(`  recorded ${at(l.recorded_at)}${ago(l.recorded_at)} · ${Number(l.lat).toFixed(5)}, ${Number(l.lng).toFixed(5)} · accuracy ${l.accuracy_m != null ? Math.round(l.accuracy_m) + ' m' : '?'}`);

    const perDay = await client.query(
      `SELECT (recorded_at AT TIME ZONE $2)::date AS day, count(*)::int AS n,
              min(recorded_at) AS first, max(recorded_at) AS last, max(received_at - recorded_at) AS worst_delay
         FROM location_points WHERE user_id = $1 AND recorded_at > now() - ($3 || ' days')::interval
        GROUP BY 1 ORDER BY 1 DESC`, [p.id, zone, String(days)]);
    console.log(`\nPoints kept, last ${days} days (by day in ${zone}):`);
    if (!perDay.rows.length) console.log('  none');
    for (const r of perDay.rows) {
      const d = new Date(r.day).toLocaleDateString('en-US', { timeZone: 'UTC', weekday: 'short', month: 'short', day: 'numeric' });
      console.log(`  ${d}: ${r.n} points, ${at(r.first)} → ${at(r.last)}`);
    }

    console.log('\nHow to read it: a recent heartbeat with no points means the phone is alive but nothing was kept (outside 7 AM–6 PM, or the');
    console.log('collector isn\'t running); a heartbeat that stopped means the app isn\'t running; no current-wording consent row means points are refused.');
  }
  await client.query('ROLLBACK');
  await client.end();
} catch (err) {
  const e = err as Error & { code?: string };
  console.error(`Failed: ${e.code ? `${e.code} ` : ''}${e.message}`);
  if (/timeout|ETIMEDOUT/i.test(e.message)) console.error('A timeout usually means this address is not allowed to reach the database — run it on Render.');
  await client.end().catch(() => {});
  process.exit(1);
}
