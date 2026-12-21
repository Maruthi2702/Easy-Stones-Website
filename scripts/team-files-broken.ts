/**
 * Team Files records whose file was kept on the server's disk (a relative `/uploads/…` address). Read-only.
 *
 *   DATABASE_URL=… node scripts/team-files-broken.ts
 *
 * Before 2026-12-20 a PDF (any non-image file) was written to Render's `public/uploads/resources` and saved as
 * `/uploads/resources/<name>`; that disk is wiped by every deploy and the address now lands on the site's S3 bucket
 * (NoSuchKey). Each row listed here needs re-uploading (Replace on the row keeps its place). Needs DATABASE_URL (Render shell).
 */
import { like, eq, and } from 'drizzle-orm';
import { openDb } from '../src/db/client.ts';
import { teamFiles, users } from '../src/db/schema/index.ts';

const url = process.env.DATABASE_URL;
if (!url) { console.error('Usage: DATABASE_URL=… node scripts/team-files-broken.ts'); process.exit(1); }

const { db, close } = await openDb(url);
try {
  const folders = await db.select({ id: teamFiles.id, name: teamFiles.name, parentId: teamFiles.parentId }).from(teamFiles).where(eq(teamFiles.isFolder, true));
  const byId = new Map(folders.map(f => [String(f.id), f]));
  const pathOf = (parentId: unknown) => {
    const names: string[] = [];
    for (let id = parentId ? String(parentId) : '', guard = 0; id && guard < 50; guard += 1) {
      const f = byId.get(id);
      if (!f) break;
      names.unshift(f.name);
      id = f.parentId ? String(f.parentId) : '';
    }
    return ['All files', ...names].join(' › ');
  };
  const people = new Map((await db.select({ id: users.id, name: users.displayName, username: users.username }).from(users)).map(u => [String(u.id), u.name || u.username]));

  const rows = await db.select({
    id: teamFiles.id, name: teamFiles.name, content: teamFiles.content, contentType: teamFiles.contentType, size: teamFiles.size,
    parentId: teamFiles.parentId, uploadedBy: teamFiles.uploadedBy, createdAt: teamFiles.createdAt
  }).from(teamFiles).where(and(eq(teamFiles.isFolder, false), like(teamFiles.content, '/uploads/%')));

  const all = await db.select({ id: teamFiles.id }).from(teamFiles).where(eq(teamFiles.isFolder, false));
  console.log(`${rows.length} of ${all.length} Team Files files have a disk address (/uploads/…) and are broken.\n`);
  const mb = (n: number | null) => (n == null ? '?' : `${(n / 1048576).toFixed(1)} MB`);
  rows.sort((a, b) => +new Date(a.createdAt) - +new Date(b.createdAt)).forEach(r => {
    console.log(`${new Date(r.createdAt).toISOString().slice(0, 10)}  ${r.name}  (${mb(r.size)}, ${r.contentType || 'unknown type'})`);
    console.log(`    ${pathOf(r.parentId)}  ·  added by ${r.uploadedBy ? (people.get(String(r.uploadedBy)) ?? 'unknown') : 'unknown'}  ·  id ${r.id}`);
    console.log(`    ${r.content}`);
  });
} finally {
  await close();
}
