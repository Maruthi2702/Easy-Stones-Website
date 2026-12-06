/**
 * Stories for the write audit (Wave 0 of the Lambda move): flows that need more than one call, or someone other than the
 * audit admin, so the single-call sweep only reaches their guard (401, "Nothing to undo", "Sign in again").
 *
 * A story is a list of steps. Each step names the status it expects; a step that answers anything else, or reaches for Mongo,
 * is reported with its answer, and the rest of that story is not run (its later steps depend on it). Nothing here is real:
 * the people, the supplier and the files are made up, and the database is the audit's scratch one.
 *
 *   sign-in         a staff member's first password, sign-in, own settings, change of password, sign-out
 *   website customer register → sign in → own record → sign out
 *   supplier portal an invite link → password → a PO's block, bundles, a photo, send, delete
 *   sps import      the new five-step import: file → plan → start → (runs in the background) → undo
 *   leads           import → undo, then the same file again
 *   statements      Amex and Encore files, then a card set up from the upload
 *   packing list    a PDF sent as multipart/form-data, the way a browser sends it
 */
import type { AuditServer, Answer, CallOptions } from './auditServer.ts';
import type { World } from './auditWorld.ts';
import { TINY_PNG } from './auditWorld.ts';
import { encoreSheet, multipart, packingListPdf, spsConnectSheet, XLSX_TYPE } from './auditFiles.ts';

export type StoryStep = { story: string; step: string; method: string; route: string; status: number; expected: number[]; ok: boolean; mongo: boolean; mongoOps: string[]; note: string };
export type StoryReport = { steps: StoryStep[]; broken: Array<{ story: string; step: string }> };

const DAY = (n: number) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const json = (a: Answer): any => { try { return JSON.parse(a.text); } catch { return {}; } };
const cookieHeader = (jar: Map<string, string>) => [...jar].map(([k, v]) => `${k}=${v}`).join('; ');

export async function runStories(app: AuditServer, world: World, want: (name: string) => boolean = () => true): Promise<StoryReport> {
  const steps: StoryStep[] = [];
  const broken: StoryReport['broken'] = [];

  /** One story: `s.call(...)` asks, `s.expect(...)` checks. After the first miss the story stops (the later steps need it). */
  const story = async (name: string, body: (s: ReturnType<typeof makeStory>) => Promise<void>) => {
    if (!want(name)) return;
    const s = makeStory(name);
    try { await body(s); } catch (err) {
      if (!(err instanceof StoryStop)) {
        const note = String((err as Error)?.stack ?? err).split('\n').slice(0, 3).join(' | ').slice(0, 240);
        steps.push({ story: name, step: 'the story itself', method: '', route: '', status: 0, expected: [], ok: false, mongo: false, mongoOps: [], note });
        broken.push({ story: name, step: 'the story itself' });
      }
    }
  };

  class StoryStop extends Error {}
  // Each story is its own person at its own address: the app's request limit (500 per 5 minutes) counts per address, and the sweep before the stories has spent the audit's.
  let nextAddress = 10;
  function makeStory(name: string) {
    const jar = new Map<string, string>();
    const address = `198.51.100.${nextAddress++}`;
    return {
      jar,
      /** Ask, as the audit admin (default) or anonymously with this story's cookies (`as: 'cookies'`). */
      async step(step: string, method: string, route: string, expected: number | number[], body?: unknown, opts: CallOptions & { as?: 'admin' | 'cookies' | 'nobody' } = {}): Promise<Answer> {
        const { as = 'admin', ...rest } = opts;
        const options: CallOptions = { ...rest, headers: { 'x-forwarded-for': `${address}, 10.0.0.9`, ...(rest.headers ?? {}) } };
        if (as !== 'admin') options.anonymous = true;
        if (as === 'cookies') options.headers = { ...options.headers, cookie: cookieHeader(jar) };
        const a = await app.call(method, route, body, options);
        for (const c of a.cookies) { const at = c.indexOf('='); jar.set(c.slice(0, at), c.slice(at + 1)); }
        const want = Array.isArray(expected) ? expected : [expected];
        const ok = want.includes(a.status) && !a.mongo;
        steps.push({ story: name, step, method, route, status: a.status, expected: want, ok, mongo: a.mongo, mongoOps: a.mongoOps, note: ok ? '' : a.text.replace(/\s+/g, ' ').slice(0, 160) });
        if (!ok) { broken.push({ story: name, step }); throw new StoryStop(); }
        return a;
      }
    };
  }

  // ── Staff sign-in ──────────────────────────────────────────────────────────
  await story('sign-in', async (s) => {
    const username = 'story.person';
    await s.step('an admin adds a person with a temporary password', 'POST', '/api/admin/users', 201, {
      displayName: 'Story Person', email: 'story.person@audit.test', username, role: 'admin', location: 'Seattle', assignedLocations: ['Seattle'],
      joiningDate: DAY(-30), signInMethod: 'password', password: 'Temp-Pass-12345'
    });
    await s.step('a wrong password is refused', 'POST', '/api/auth/login', 401, { username, password: 'not-the-password' }, { as: 'nobody' });
    const first = await s.step('the temporary password opens a setup session, not the app', 'POST', '/api/auth/login', 200, { username, password: 'Temp-Pass-12345' }, { as: 'nobody' });
    if (!first.cookies.length) throw new Error('the temporary sign-in set no cookie');
    await s.step('the setup session is not an ordinary session', 'GET', '/api/user/me', [401, 403], undefined, { as: 'cookies' });
    await s.step('setup knows who is choosing a password', 'GET', '/api/auth/setup', 200, undefined, { as: 'cookies' });
    await s.step('the new password is the same as the temporary one: refused', 'POST', '/api/auth/first-password', 400, { newPassword: 'Temp-Pass-12345' }, { as: 'cookies' });
    jar_clear(s.jar);
    await s.step('sign in again for a setup session', 'POST', '/api/auth/login', 200, { username, password: 'Temp-Pass-12345' }, { as: 'nobody' });
    await s.step('choosing a password signs them in', 'POST', '/api/auth/first-password', 200, { newPassword: 'Own-Pass-67890' }, { as: 'cookies' });
    await s.step('their own session reads their record', 'GET', '/api/user/me', 200, undefined, { as: 'cookies' });
    await s.step('they change their password', 'POST', '/api/auth/change-password', 200, { currentPassword: 'Own-Pass-67890', newPassword: 'Newer-Pass-24680' }, { as: 'cookies' });
    await s.step('the old password no longer works', 'POST', '/api/auth/login', 401, { username, password: 'Own-Pass-67890' }, { as: 'nobody' });
    await s.step('the new one does', 'POST', '/api/auth/login', 200, { username, password: 'Newer-Pass-24680' }, { as: 'nobody' });
    await s.step('they sign out', 'POST', '/api/auth/logout', 200, {}, { as: 'cookies' });
  });

  // ── A website customer ─────────────────────────────────────────────────────
  await story('website customer', async (s) => {
    const email = 'story.shopper@audit.test';
    await s.step('registers', 'POST', '/api/customer/register', [200, 201], { contactName: 'Story Shopper', email, password: 'Shopper-Pass-1234', phone: '2065550177', company: 'Story Shopper Co' }, { as: 'nobody' });
    await s.step('a wrong password is refused', 'POST', '/api/customer/login', 401, { email, password: 'wrong-password-1' }, { as: 'nobody' });
    await s.step('signs in', 'POST', '/api/customer/login', 200, { email, password: 'Shopper-Pass-1234' }, { as: 'nobody' });
    await s.step('reads their own record', 'GET', '/api/customer/me', 200, undefined, { as: 'cookies' });
    await s.step('their session is not a staff session', 'GET', '/api/admin/users', [401, 403], undefined, { as: 'cookies' });
    await s.step('signs out', 'POST', '/api/customer/logout', 200, {}, { as: 'cookies' });
  });

  // ── The supplier portal ────────────────────────────────────────────────────
  await story('supplier portal', async (s) => {
    const sup = json(await s.step('purchasing adds a supplier', 'POST', '/api/suppliers/suppliers', [200, 201], { name: 'Story Quarry', email: 'story.quarry@audit.test', language: 'en', country: 'US' }));
    const supplierId = String(sup.supplier?._id ?? sup.supplier?.id ?? sup._id ?? '');
    const login = json(await s.step('…and gives it a login', 'POST', `/api/suppliers/suppliers/${supplierId}/logins`, 201, { name: 'Story Contact', email: 'story.contact@audit.test', language: 'en' }));
    const link = String(login.link ?? '');
    const token = new URL(link, 'https://audit.test').searchParams.get('token') ?? link.split('/').pop() ?? '';
    if (token.length < 20) throw new Error(`the login answered no invite link (${JSON.stringify(login).slice(0, 120)})`);
    const poId = '6b0000000000000000000c91';
    const po = json(await s.step('…and a PO', 'POST', '/api/suppliers/pos', [200, 201], { id: poId, supplierId, poNumber: 'PO-STORY-1', shipTo: 'Seattle', lines: [{ material: 'Story Calacatta', slabs: 10 }] }));
    const lineId = String((po.po ?? po).lines?.[0]?._id ?? (po.po ?? po).lines?.[0]?.id ?? '');
    await s.step('a staff token is not a supplier session', 'GET', '/api/supplier-portal/me', 401, undefined, { as: 'admin' });
    await s.step('the link is good', 'GET', `/api/supplier-portal/link/${token}`, 200, undefined, { as: 'nobody' });
    await s.step('choosing a password signs the supplier in', 'POST', '/api/supplier-portal/link', 200, { token, password: 'Quarry-Pass-1234' }, { as: 'nobody' });
    await s.step('the link works once', 'GET', `/api/supplier-portal/link/${token}`, 410, undefined, { as: 'nobody' });
    await s.step('the supplier reads who they are', 'GET', '/api/supplier-portal/me', 200, undefined, { as: 'cookies' });
    await s.step('a staff route refuses the supplier', 'GET', '/api/suppliers/pos', [401, 403], undefined, { as: 'cookies' });
    await s.step('the supplier sees its POs', 'GET', '/api/supplier-portal/pos', 200, undefined, { as: 'cookies' });
    await s.step('…and this one', 'GET', `/api/supplier-portal/pos/${poId}`, 200, undefined, { as: 'cookies' });
    const blockId = '6b0000000000000000000c92';
    const made = json(await s.step('starts a block', 'POST', `/api/supplier-portal/pos/${poId}/blocks`, 201, { id: blockId, lineId }, { as: 'cookies' }));
    const bundleId = String(made.block?.bundles?.[0]?.id ?? made.block?.bundles?.[0]?._id ?? '');
    await s.step('says how many slabs a bundle has', 'PUT', `/api/supplier-portal/blocks/${blockId}/bundles/${bundleId}`, 200, { slabs: 6 }, { as: 'cookies' });
    await s.step('adds a bundle', 'POST', `/api/supplier-portal/blocks/${blockId}/bundles`, 200, { id: '6b0000000000000000000c93' }, { as: 'cookies' });
    await s.step('sends a photo (a data URL in JSON, like the phone does)', 'POST', `/api/supplier-portal/blocks/${blockId}/bundles/${bundleId}/photo`, 200, { data: `data:image/png;base64,${TINY_PNG.toString('base64')}` }, { as: 'cookies' });
    await s.step('removes the added bundle', 'DELETE', `/api/supplier-portal/blocks/${blockId}/bundles/6b0000000000000000000c93`, 200, undefined, { as: 'cookies' });
    await s.step('changes its own details', 'PATCH', '/api/supplier-portal/me', 200, { language: 'es' }, { as: 'cookies' });
    await s.step('staff see the block the supplier made', 'GET', `/api/suppliers/pos/${poId}`, 200);
    await s.step('deletes the draft block', 'DELETE', `/api/supplier-portal/blocks/${blockId}`, 200, undefined, { as: 'cookies' });
    await s.step('signs out', 'POST', '/api/supplier-portal/sign-out', 200, {}, { as: 'cookies' });
    await s.step('and is signed out', 'GET', '/api/supplier-portal/me', 401, undefined, { as: 'cookies' });
  });

  // ── The new SPS import ─────────────────────────────────────────────────────
  await story('sps import', async (s) => {
    const key = await app.stage('customer-import', 'audit-sps-import.xlsx', spsConnectSheet(), XLSX_TYPE);
    const made = json(await s.step('uploads the file: a draft run', 'POST', '/api/customers/sps-import/runs', 200, { stagedKey: key, filename: 'audit-sps-import.xlsx' }));
    const runId = String(made.run?.id ?? made.run?._id ?? '');
    if (!runId) throw new Error(`no run id in ${JSON.stringify(made).slice(0, 120)}`);
    await s.step('the draft is the current one', 'GET', '/api/customers/sps-import/runs/current', 200);
    const planned = json(await s.step('plans it', 'POST', `/api/customers/sps-import/runs/${runId}/plan`, 200, {}));
    // A plan with something to decide is a 422 at Start: that answer is the app's own rule, so either answer shows the route ran.
    const started = await s.step('starts it (a blocker answers 422, never a crash)', 'POST', `/api/customers/sps-import/runs/${runId}/start`, [200, 422], {});
    if (started.status === 200) {
      let state = '';
      for (let i = 0; i < 40 && state !== 'done' && state !== 'complete' && state !== 'failed'; i++) {
        await new Promise((r) => setTimeout(r, 250));
        state = String(json(await app.call('GET', `/api/customers/sps-import/runs/${runId}`)).run?.status ?? '');
      }
      steps.push({ story: 'sps import', step: `the run finishes in the background (ended as "${state}")`, method: 'GET', route: `/api/customers/sps-import/runs/${runId}`, status: 200, expected: [200], ok: /done|complete/.test(state), mongo: false, mongoOps: [], note: /done|complete/.test(state) ? '' : `ended as "${state}"` });
      if (!/done|complete/.test(state)) broken.push({ story: 'sps import', step: 'the run finishes in the background' });
      await s.step('its items', 'GET', `/api/customers/sps-import/runs/${runId}/items`, 200);
      await s.step('its report', 'GET', `/api/customers/sps-import/runs/${runId}/report.csv`, 200);
      await s.step('undoes it', 'POST', `/api/customers/sps-import/runs/${runId}/undo`, [200, 409], {});
    } else {
      steps.push({ story: 'sps import', step: `plan said: ${JSON.stringify(planned.blockers ?? []).slice(0, 100)}`, method: '', route: '', status: 422, expected: [422], ok: true, mongo: false, mongoOps: [], note: '' });
      await s.step('discards the draft', 'DELETE', `/api/customers/sps-import/runs/${runId}`, 200);
    }
  });

  // ── Multifamily Leads: import, then take it back ───────────────────────────
  await story('leads', async (s) => {
    const { leadsSheet } = await import('./auditFiles.ts');
    const key = await app.stage('lead-import', 'audit-leads.xlsx', leadsSheet(), XLSX_TYPE);
    const done = json(await s.step('imports a file', 'POST', '/api/project-leads/import', 200, { stagedKey: key, filename: 'audit-leads.xlsx' }));
    const importId = String(done.importId ?? done.import?.id ?? done.id ?? '');
    const list = json(await s.step('the projects are listed', 'GET', '/api/project-leads', 200));
    if (!(Number(list.total ?? list.items?.length ?? 0) >= 1)) throw new Error(`the import wrote nothing the list shows: ${JSON.stringify(list).slice(0, 120)}`);
    await s.step('the companies are listed', 'GET', '/api/project-leads/companies', 200);
    await s.step('undoes the import', 'POST', `/api/project-leads/import/${importId}/undo`, 200, {});
  });

  // ── Statements: Amex, then Encore, then a card set up ──────────────────────
  await story('statements', async (s) => {
    const { amexSheet } = await import('./auditFiles.ts');
    const month = DAY(-3).slice(0, 7);
    const a = await app.stage('statement', 'audit-amex.xlsx', amexSheet(), XLSX_TYPE);
    await s.step('Amex: the preview writes nothing', 'POST', '/api/card-receipts/statements/preview', 200, { stagedKey: a, filename: 'audit-amex.xlsx', issuer: 'amex' });
    const a2 = await app.stage('statement', 'audit-amex.xlsx', amexSheet(), XLSX_TYPE);
    await s.step('Amex: the upload', 'POST', '/api/card-receipts/statements/import', 200, { stagedKey: a2, filename: 'audit-amex.xlsx', issuer: 'amex' });
    const e = await app.stage('statement', 'audit-encore.xlsx', encoreSheet(), XLSX_TYPE);
    await s.step('Encore: the upload', 'POST', '/api/card-receipts/statements/import', 200, { stagedKey: e, filename: 'audit-encore.xlsx', issuer: 'encore' });
    const view = json(await s.step('the month shows the lines', 'GET', `/api/card-receipts/statements?month=${month}`, 200));
    if (!(view.lines?.length >= 1)) throw new Error(`no statement line in the month view: ${JSON.stringify(view).slice(0, 140)}`);
    // A person with no Encore card yet (the world's holder has one): add them, then set a card up for them from the upload.
    const person = json(await s.step('adds a person who has no card', 'POST', '/api/admin/users', 201, {
      displayName: 'Card Person', email: 'card.person@audit.test', username: 'card.person', role: 'admin', location: 'Seattle', assignedLocations: ['Seattle'], joiningDate: DAY(-30), signInMethod: 'password', password: 'Temp-Pass-12345'
    }));
    const userId = String(person.user?._id ?? person.user?.id ?? '');
    await s.step('sets up a card from the upload', 'POST', '/api/card-receipts/statements/cards', 200, { userId, issuer: 'encore', digits: '5555', cardMember: 'CARD PERSON' });
  });

  // ── A packing list, sent as multipart/form-data ────────────────────────────
  await story('packing list', async (s) => {
    const mp = multipart({ field: 'file', filename: 'audit-packing-list.pdf', bytes: await packingListPdf(), contentType: 'application/pdf' });
    const up = json(await s.step('uploads the PDF', 'POST', '/api/deliveries/upload-packing-list', 200, undefined, { raw: mp }));
    // The reading is best-effort (null when pdf.js can't read it in time), so a null here is the worker or pdf.js failing on Lambda.
    if (!up.packingList) throw new Error('the PDF was stored but its text was not read (packingList is null)');
    const notPdf = multipart({ field: 'file', filename: 'not-a.pdf', bytes: Buffer.from('plainly not a pdf'), contentType: 'application/pdf' });
    await s.step('a renamed text file is refused', 'POST', '/api/deliveries/upload-packing-list', 400, undefined, { raw: notPdf });
  });

  // ── Fuel Man's PDF reader (a worker thread running pdf.js) ──────────────────
  // A real Fuelman report is position-by-position and can't be drawn here, so this proves the other half: the worker starts,
  // pdf.js loads inside it and opens a real PDF, and the parser says "this is not a Fuelman report" — never a crash or a missing module.
  await story('fuelman pdf', async (s) => {
    const key = await app.stage('fuelman', 'not-fuelman.pdf', await packingListPdf(), 'application/pdf');
    const a = await s.step('a PDF that is not a Fuelman report is refused by the parser', 'POST', '/api/accounting/fuel-man/reports', 400, { stagedKey: key, filename: 'not-fuelman.pdf' });
    if (/cannot find|ERR_MODULE|ENOENT|worker|PDF reader stopped|too long/i.test(a.text)) throw new Error(`the worker did not run the parser: ${a.text.slice(0, 160)}`);
  });

  // ── The model is down ───────────────────────────────────────────────────────
  // Claude is set up but unreachable (a closed port). The voice assistant must answer "failed" so the Add visit form opens with the words,
  // and the receipt reader must answer an error the form can show; neither may crash, and the usage row goes to Postgres, never Mongo.
  await story('model unreachable', async (s) => {
    const turn = json(await s.step('a spoken visit is answered, not crashed', 'POST', '/api/assistant/turn', 200, { text: 'I visited Audit Co today and they liked the quartz', today: DAY(0) }, { timeoutMs: 40_000 }));
    if (turn.ok !== false) throw new Error(`expected a polite failure, got ${JSON.stringify(turn).slice(0, 120)}`);
    const used = json(await s.step('the usage page counts the failed turn', 'GET', `/api/assistant/usage?month=${DAY(0).slice(0, 7)}`, 200));
    if (!(used.turns >= 1 && used.failed >= 1)) throw new Error(`the failed turn was not counted: ${JSON.stringify(used).slice(0, 140)}`);
    const key = await app.stage('receipt', 'audit-receipt-2.png', TINY_PNG, 'image/png');
    const saved = json(await s.step('uploads a receipt photo', 'POST', '/api/card-receipts/attachments', [200, 201], { stagedKey: key, filename: 'audit-receipt-2.png' }));
    const url = String(saved.url ?? saved.receiptUrl ?? '');
    if (!url) throw new Error(`no receipt url in ${JSON.stringify(saved).slice(0, 120)}`);
    await s.step('reading it answers an error the form can show', 'POST', '/api/card-receipts/scan', [422, 502, 503, 504], { url }, { timeoutMs: 40_000 });
  });

  return { steps, broken };
}

function jar_clear(jar: Map<string, string>) { jar.clear(); }
