/**
 * The data seeds and one-time migrations that ran at every Render start-up (they used to sit inside server.ts's
 * `startServer`): the standard roles, the permissions new features give existing roles, the type lists, the colour
 * catalog, Seattle's report recipients, the voice words, delivery stop numbers, and — only while MongoDB is
 * connected — its indexes, default locations and the marketing-email copy.
 *
 * Every step is safe to run again and does nothing when it has nothing to do (a role is never overwritten, a grant
 * reaches a role once and is remembered in `seededPermissions`, a list is seeded only while empty), so Render's start-up
 * and the Lambda `startup-seeds` job (src/jobs/registry.ts; `node scripts/lambda-seeds.ts`) run the same code and may
 * overlap. A step that fails is logged and counted; the rest still run.
 */
import mongoose from 'mongoose';
import Location from '../models/Location.ts';
import Customer from '../models/Customer.ts';
import * as staffData from '../db/staff/index.ts';
import * as small from '../db/small/index.ts';
import { INDEXED_MODELS } from '../config/indexedModels.ts';
import { EASY_STONES_COLORS } from '../data/easyStonesColors.ts';
import { seedTypeLists } from './seedTypeLists.ts';
import { seedVoiceWords } from '../db/voiceAssistant/index.ts';
import { STARTING_VOICE_WORDS } from '../utils/voiceWordsSeed.ts';
import { seedSeattleRecipients } from '../utils/dailyReportSubmissionEmail.ts';
import { renumberAllRuns } from '../routes/deliveries.ts';
import { TEAM_FILES_MIGRATION } from '../utils/teamFilesAccess.ts';
import { PAYMENTS_MIGRATION } from '../utils/paymentsReceived.ts';
import { RECEIPT_REMINDER_MIGRATION } from '../utils/receiptReminders.ts';
import { CHECKIN_MIGRATION, CHECKIN_PERMISSIONS } from '../utils/checkInAccess.ts';
import { CUSTOMER_MIGRATION, CUSTOMER_ADMIN_GRANTS } from '../utils/customerAccess.ts';
import { ALL_PROJECT_LEAD_PERMISSIONS } from '../utils/projectLeadAccess.ts';
import { ALL_SUPPLIER_PERMISSIONS, DIRECTOR_SUPPLIER_GRANTS } from '../utils/supplierAccess.ts';
import { CARD_RECEIPTS, VIEW_CARDS_MIGRATION } from '../utils/cardReceipts.ts';
import { ALL_ACCOUNTING_PERMISSIONS } from '../accounting/permissions.ts';
import { ALL_HOLD_PERMISSIONS } from '../holds/permissions.ts';
import { ALL_PERMIT_PERMISSIONS } from '../permits/permissions.ts';
import { USE_VOICE_ASSISTANT, MANAGE_VOICE_WORDS } from '../utils/assistantContract.ts';
import { SALES_REP } from '../utils/salesReps.ts';

type Log = { log: (...args: unknown[]) => void; error: (...args: unknown[]) => void };

export type SeedReport = {
  /** Lines the run wrote that say something changed (a role seeded, a grant given, a list started). */
  changes: string[];
  /** Steps that failed; the others still ran. */
  problems: string[];
};

/**
 * Runs every seed and migration. `mongoReady` says whether the MongoDB-only steps may run; it defaults to
 * "mongoose is connected", which is true on Render and false on a Postgres-only Lambda.
 */
export async function runStartupSeeds({ log: out = console, mongoReady = mongoose.connection.readyState === 1 }: { log?: Log; mongoReady?: boolean } = {}): Promise<SeedReport> {
  const report: SeedReport = { changes: [], problems: [] };
  const line = (args: unknown[]) => args.map((a) => (typeof a === 'string' ? a : a instanceof Error ? a.message : JSON.stringify(a))).join(' ');
  const log: Log = {
    log: (...args) => { out.log(...args); const text = line(args); if (!/^(ℹ️|📡|✅ Connected|Connection Ready)/.test(text)) report.changes.push(text); },
    error: (...args) => { out.error(...args); report.problems.push(line(args).slice(0, 300)); }
  };

  if (mongoReady) {
    // Ensure all database indexes are created/synced for performance scalability.
    // autoIndex is disabled on the connection, so a model missing from
    // INDEXED_MODELS silently runs with no indexes at all — see the comment on
    // that list (src/config/indexedModels.ts) for the incident history and why
    // it is the one place this gets maintained now, instead of here and in
    // ensure-indexes.ts separately.
    // Settled individually so one model's failure (e.g. a pre-existing index with
    // conflicting options) can't mask or abort the rest.
    log.log('🔨 Syncing database indexes for scalability...');
    const indexResults = await Promise.allSettled(
      INDEXED_MODELS.map(([, model]) => model.createIndexes())
    );
    indexResults.forEach((result, i) => {
      if (result.status === 'rejected') {
        log.error(`⚠️ Index sync failed for ${INDEXED_MODELS[i][0]}: ${result.reason?.message || result.reason}`);
      }
    });
    if (indexResults.every(r => r.status === 'fulfilled')) {
      log.log('✅ Database indexes synchronized successfully');
    } else {
      log.log(`✅ Index sync complete (${indexResults.filter(r => r.status === 'fulfilled').length}/${INDEXED_MODELS.length} models OK)`);
    }
  } else {
    log.log('ℹ️ MongoDB is not connected: no index sync');
  }

  // Database migration: Initialize assignedLocations for existing users & upgrade admins to global
  try {
    // (A person is found, then updated one at a time: the same on MongoDB and Postgres.)
    const noLocations = await staffData.findUsers({ assignedLocations: { $exists: false } }, { select: '_id' });
    for (const u of noLocations) await staffData.updateUserById(u._id, { $set: { assignedLocations: ['Seattle'] } });
    if (noLocations.length > 0) {
      log.log(`🔄 Initialized assignedLocations for ${noLocations.length} users`);
    }
    const admins = await staffData.findUsers({ role: 'admin', assignedLocations: { $ne: '*' } }, { select: '_id' });
    for (const u of admins) await staffData.updateUserById(u._id, { $set: { assignedLocations: ['*'] } });
    if (admins.length > 0) {
      log.log(`🔄 Upgraded ${admins.length} administrators to global location access`);
    }
  } catch (migError) {
    log.error('Error running user locations migration:', migError);
  }

  // Fill the visit / resource type lists on their first start (they live in the
  // database from then on; src/services/seedTypeLists.ts).
  try {
    await seedTypeLists();
  } catch (seedError) {
    log.error('Error seeding the visit / resource type lists:', seedError);
  }

  // The voice assistant's word list starts with what the app already knows (src/utils/voiceWordsSeed.ts); an empty list
  // only, once — after that the admins' list is the only source. Postgres only, so not without a database.
  if (process.env.DATABASE_URL) {
    try {
      const added = await seedVoiceWords(STARTING_VOICE_WORDS);
      if (added) log.log(`🎙️ Voice words: started the list with ${added} words`);
    } catch (seedError) {
      log.error('Error seeding the voice words:', seedError);
    }
  }

  // Database migration (once): Seattle's Daily Report email list was typed
  // into the code until 2026-10-15; copy it onto Seattle's location. It reads the MongoDB collection itself
  // (the locations on Postgres were copied after it ran), so it is MongoDB-only.
  if (mongoReady) {
    try {
      const seeded = await seedSeattleRecipients();
      if (seeded) {
        log.log(`🔄 Seattle daily report list: ${seeded.userIds.length} users, ${seeded.extraEmails.length} typed addresses`);
      }
    } catch (migError) {
      log.error('Error copying Seattle\'s daily report list:', migError);
    }
  }

  // Close up stop numbers saved with gaps (1, 3) before every write started
  // doing it — see renumberRuns in src/routes/deliveries.ts. Finds nothing
  // once they're closed.
  try {
    const renumbered = await renumberAllRuns();
    if (renumbered > 0) log.log(`🔄 Closed up stop numbers on ${renumbered} deliveries`);
  } catch (migError) {
    log.error('Error closing up delivery stop numbers:', migError);
  }

  // Database seeding: Default Locations (the MongoDB collection; on Postgres the locations were copied, never seeded)
  if (mongoReady) {
    try {
      const locationCount = await Location.countDocuments();
      if (locationCount === 0) {
        const defaultLocs = [
          { name: 'Seattle' },
          { name: 'Spokane' },
          { name: 'Salt Lake City' }
        ];
        await Location.insertMany(defaultLocs);
        log.log('✅ Default locations seeded successfully');
      }
    } catch (locError) {
      log.error('Error seeding default locations:', locError);
    }
  }

  // Database seeding: Easy Stones color catalog (one-time migration off the
  // hardcoded EASY_STONES_COLORS array — see src/data/easyStonesColors.ts).
  // Only runs while the collection is empty, so it can't clobber colors an
  // admin has since added, renamed, or removed via the Crossover Sheet's
  // manage-colors UI.
  try {
    if (await small.seedColorsIfEmpty([...EASY_STONES_COLORS])) {
      log.log('✅ Easy Stones color catalog seeded successfully');
    }
  } catch (colorError) {
    log.error('Error seeding Easy Stones color catalog:', colorError);
  }
  // Kiosk users are managed dynamically by the administrator via the dashboard, no auto-seeding required.
  // Seed standard Roles & Permissions
  try {
    const defaultRoles = [
      {
        name: 'admin',
        displayName: 'Administrator',
        permissions: [
          'view_dashboard', 'view_customers', 'manage_customers', 'delete_customers',
          'manage_customer_accounts',
          'create_checkins', 'view_checkins', 'manage_checkins', 'edit_selection_sheets', 'delete_checkins', 'send_checkin_email', 'view_checkin_qr',
          'view_pricelist', 'manage_pricelist', 'manage_users', 'view_product_prices',
          'view_lost_sales', 'edit_lost_sales', 'delete_lost_sales',
          'view_daily_report', 'edit_daily_report', 'submit_daily_report', 'reopen_daily_report',
          'view_crossover_sheet', 'add_crossover_sheet', 'edit_crossover_sheet', 'delete_crossover_sheet',
          'manage_easy_stones_colors',
          'view_inventory_analysis', 'import_inventory_analysis', 'view_inventory_prices',
          'view_delivery_schedule', 'edit_delivery_schedule', 'delete_delivery_schedule', 'clear_pod_signatures',
          'arrange_delivery_columns',
          'add_visits', 'edit_own_visits', 'delete_own_visits',
          'view_all_visits', 'edit_all_visits', 'delete_all_visits',
          ...ALL_ACCOUNTING_PERMISSIONS,
          ...ALL_HOLD_PERMISSIONS,
          ...ALL_PERMIT_PERMISSIONS,
          ...ALL_SUPPLIER_PERMISSIONS,
          ...ALL_PROJECT_LEAD_PERMISSIONS
        ],
        isSystem: true
      },
      {
        name: 'director',
        displayName: 'Director',
        permissions: [
          'view_dashboard', 'view_customers', 'manage_customers', 'delete_customers',
          'manage_customer_accounts',
          'create_checkins', 'view_checkins', 'manage_checkins', 'edit_selection_sheets', 'delete_checkins', 'send_checkin_email', 'view_checkin_qr',
          'view_pricelist', 'manage_pricelist', 'manage_users', 'view_product_prices',
          'view_lost_sales', 'edit_lost_sales', 'delete_lost_sales',
          'view_daily_report', 'edit_daily_report', 'submit_daily_report', 'reopen_daily_report',
          'view_crossover_sheet', 'add_crossover_sheet', 'edit_crossover_sheet', 'delete_crossover_sheet',
          'manage_easy_stones_colors',
          'view_inventory_analysis', 'import_inventory_analysis', 'view_inventory_prices',
          'view_delivery_schedule', 'edit_delivery_schedule', 'delete_delivery_schedule', 'clear_pod_signatures',
          'add_visits', 'edit_own_visits', 'delete_own_visits',
          'view_all_visits', 'edit_all_visits', 'delete_all_visits'
        ],
        isSystem: true
      },
      {
        name: 'manager',
        displayName: 'Manager',
        permissions: [
          'view_dashboard', 'view_customers', 'manage_customers',
          'create_checkins', 'view_checkins', 'manage_checkins', 'edit_selection_sheets', 'send_checkin_email', 'delete_checkins',
          'view_pricelist', 'manage_users', 'view_product_prices',
          'view_lost_sales', 'edit_lost_sales', 'delete_lost_sales',
          'view_daily_report', 'edit_daily_report', 'submit_daily_report',
          'view_crossover_sheet', 'add_crossover_sheet', 'edit_crossover_sheet', 'delete_crossover_sheet',
          'view_inventory_analysis', 'import_inventory_analysis',
          'view_delivery_schedule', 'edit_delivery_schedule', 'delete_delivery_schedule', 'clear_pod_signatures',
          'add_visits', 'edit_own_visits', 'delete_own_visits',
          'view_branch_visits', 'edit_branch_visits', 'delete_branch_visits', 'view_team_calendar', 'see_visit_locations'
        ],
        isSystem: true
      },
      {
        name: 'sales_rep',
        displayName: 'Sales Representative',
        permissions: [
          'view_dashboard', 'view_customers', 'manage_customers',
          'create_checkins', 'view_checkins', 'manage_checkins', 'edit_selection_sheets', 'send_checkin_email',
          'view_pricelist', 'manage_users', 'view_product_prices',
          'view_lost_sales', 'edit_lost_sales',
          'view_crossover_sheet', 'add_crossover_sheet', 'edit_crossover_sheet',
          'view_inventory_analysis',
          'view_delivery_schedule', 'edit_delivery_schedule',
          'add_visits', 'edit_own_visits', 'delete_own_visits'
        ],
        isSystem: true
      },
      {
        name: 'csr',
        displayName: 'CSR',
        permissions: [
          'create_checkins', 'view_checkins', 'manage_checkins', 'edit_selection_sheets', 'send_checkin_email', 'view_pricelist',
          'view_lost_sales', 'view_crossover_sheet', 'view_inventory_analysis',
          'view_delivery_schedule', 'edit_delivery_schedule'
        ],
        isSystem: true
      },
      {
        name: 'driver',
        displayName: 'Driver / Logistics',
        permissions: [
          'view_delivery_schedule', 'delivery_driver_view'
        ],
        isSystem: true
      },
      {
        // A front-desk tablet's login (2026-10-14): checks visitors in and
        // nothing else. With no Sales page, /sales sends it straight to
        // /checkin (navPins.js isCheckInOnly). Not a system role, so it can
        // be edited or deleted under Users & Roles like any custom one.
        name: 'kiosk',
        displayName: 'Kiosk',
        permissions: ['create_checkins'],
        isSystem: false
      }
    ];

    for (const roleDef of defaultRoles) {
      // Only seed/create the role if it doesn't already exist.
      const existing = await staffData.roleExists({ name: roleDef.name });
      if (!existing) {
        const created = await staffData.newRoleDoc(roleDef);
        await created.save();
        log.log(`🌱 Seeded standard role: ${created.name} → [${created.permissions.join(', ')}]`);
      } else {
        log.log(`ℹ️ System role '${roleDef.name}' already exists, skipping seed override to preserve custom permissions`);
      }
    }

    // New feature permissions reach existing installations here. The seed above
    // deliberately never overwrites a role, so a permission added after a role
    // was created would otherwise exist for nobody — including administrators,
    // who hold every other permission by definition. Only admin and director
    // are topped up; the rest are for you to assign under Users & Roles.
    const NEW_PERMISSION_GRANTS = [
      { roles: ['admin', 'director'], permissions: ['view_daily_report', 'edit_daily_report', 'submit_daily_report', 'reopen_daily_report'] },
      // Route planner: administrators only, deliberately. It reads every
      // account's location and writes days into a calendar, so who gets it is
      // a decision to make deliberately under Users & Roles rather than one
      // that arrives switched on for a whole role.
      { roles: ['admin'], permissions: ['view_route_planner', 'create_route_plan', 'edit_route_plan', 'delete_route_plan'] },
      { roles: ['admin', 'director', 'manager'], permissions: ['view_crossover_sheet', 'add_crossover_sheet', 'edit_crossover_sheet', 'delete_crossover_sheet'] },
      { roles: ['sales_rep'], permissions: ['view_crossover_sheet', 'add_crossover_sheet', 'edit_crossover_sheet'] },
      { roles: ['csr'], permissions: ['view_crossover_sheet'] },
      // Was hardcoded to role === 'admin' || 'director' in the route
      // handlers; moved to a real permission so it can be granted to
      // other roles (e.g. manager) under Users & Roles without making
      // them a full admin/director. Defaults preserve today's behavior.
      { roles: ['admin', 'director'], permissions: ['manage_easy_stones_colors'] },
      { roles: ['admin', 'director', 'manager'], permissions: ['view_inventory_analysis', 'import_inventory_analysis'] },
      { roles: ['admin', 'director'], permissions: ['view_purchasing', 'manage_purchasing', 'approve_purchasing'] },
      { roles: ['sales_rep', 'csr'], permissions: ['view_inventory_analysis'] },
      // Slab/lot cost and asset-value figures are a separate, narrower grant
      // from seeing the Inventory Analysis page itself — default to admin
      // and director only; assign it to other roles under Users & Roles.
      { roles: ['admin', 'director'], permissions: ['view_inventory_prices'] },
      // Delivery Schedule permissions were seeded backwards on existing
      // installs — admin/director/manager/sales_rep/csr had none of them
      // while driver held them — see src/features/delivery/README.md's
      // "Permission model" section for the intended split this corrects.
      { roles: ['admin', 'director', 'manager', 'sales_rep', 'csr'], permissions: ['view_delivery_schedule', 'edit_delivery_schedule'] },
      { roles: ['admin', 'director', 'manager'], permissions: ['delete_delivery_schedule', 'clear_pod_signatures'] },
      // Arrange columns (the board's driver order per branch, 2026-10-15):
      // admin only to start; an admin gives it to directors / managers.
      { roles: ['admin'], permissions: ['arrange_delivery_columns'] },
      // PUT /api/checkin/:id used to accept view_checkins OR manage_checkins,
      // so "View" silently granted edit too. Now that it requires
      // manage_checkins outright, csr (which only had view_checkins) needs
      // it granted explicitly to keep editing selection sheets as before.
      { roles: ['csr'], permissions: ['manage_checkins'] },
      // Account & Security actions (password reset, activate/deactivate)
      // moved from the Admin panel's Customers tab into the Sales CRM's
      // customer info panel. Narrower than manage_customers on purpose —
      // every sales rep can already edit CRM fields, but only admin/director
      // get to touch login/lockout state or force a password reset.
      { roles: ['admin', 'director'], permissions: ['manage_customer_accounts'] },
      // Who sees and changes other people's visits was hardcoded by role name
      // (admin/director: all, manager: their branches). Now it's four Users &
      // Roles toggles — see src/utils/visitAccess.ts. Defaults preserve that.
      { roles: ['admin', 'director'], permissions: ['view_all_visits', 'edit_all_visits'] },
      { roles: ['manager'], permissions: ['view_branch_visits', 'edit_branch_visits'] },
      // Delete split out from edit, so a role can correct visits without
      // being able to remove them. Defaults match what edit allowed before.
      { roles: ['admin', 'director'], permissions: ['delete_all_visits'] },
      { roles: ['manager'], permissions: ['delete_branch_visits'] },
      // Which Delivery Schedule screen someone gets was decided by role name
      // (driver/logistics → driver screen, admin/manager → office board).
      // It's now permissions only (src/utils/deliveryAccess.ts), with Driver
      // view as its own switch; this keeps today's drivers on their screen.
      { roles: ['driver', 'logistics'], permissions: ['delivery_driver_view'] },
      // The Check-In Log's QR / NFC self check-in codes were a button anyone
      // with the log could see; now they're in its More menu behind their own
      // permission (2026-10-08), given to admin and director to start with.
      // Who else sees them is decided under Users & Roles.
      { roles: ['admin', 'director'], permissions: ['view_checkin_qr'] },
      // Accounting (src/accounting/permissions.ts): admin only to start with.
      // Every action is its own switch; an admin hands each one to the roles
      // that need it under Users & Roles.
      { roles: ['admin'], permissions: [...ALL_ACCOUNTING_PERMISSIONS] },
      // Cart & Holds (src/holds/permissions.ts, 2026-10-10): admin only to
      // start with; other roles get each switch under Users & Roles.
      { roles: ['admin'], permissions: [...ALL_HOLD_PERMISSIONS] },
      // Permits (src/permits/permissions.ts, 2026-10-11): admin only to start
      // with; an admin decides under Users & Roles who else sees them.
      { roles: ['admin'], permissions: [...ALL_PERMIT_PERMISSIONS] },
      // Customers (src/utils/customerAccess.ts, 2026-10-17): the full profile
      // and Export start with Admin alone (owner's call) while the profile is
      // finished; every other role gets them under Users & Roles later.
      { roles: ['admin'], permissions: [...CUSTOMER_ADMIN_GRANTS] },
      // Supplier POs (src/utils/supplierAccess.ts, 2026-11-07): admin holds
      // every switch; directors start with both approval steps (the owner
      // named them for both). Managers and the purchasing team are ticked
      // by an admin under Users & Roles.
      { roles: ['admin'], permissions: [...ALL_SUPPLIER_PERMISSIONS] },
      // Multifamily Leads (src/utils/projectLeadAccess.ts, 2026-11-20): admin only to start;
      // an admin ticks the rest under Users & Roles.
      { roles: ['admin'], permissions: [...ALL_PROJECT_LEAD_PERMISSIONS] },
      // Sales goals (2026-11-25, src/utils/salesGoals.ts): admin and director see their team's goals and set them
      // (the owner asked for directors). View goals (a person's own only) goes to the roles that saw their own before
      // the switch existed — managers and sales reps too — so nobody loses it; any other role is ticked by an admin.
      { roles: ['admin', 'director'], permissions: ['view_team_goals', 'set_sales_goals'] },
      { roles: ['admin', 'director', 'manager', 'sales_rep'], permissions: ['view_goals'] },
      // Card receipt approvals (2026-11-23, src/utils/receiptApproval.ts): Accounting approves every receipt and a
      // branch manager / director gives the second approval at $150+, so all three need Approve (the reminders switch
      // follows from it, in ACTION_MIGRATIONS). Given once; an admin can switch it off under Users & Roles.
      { roles: ['accounting', 'manager', 'director'], permissions: [CARD_RECEIPTS.APPROVE] },
      // Who gives which receipt approval is four switches, not role names (owner, 2026-12-18). This is the one place a role name
      // appears: it hands the switches, ONCE, to the roles that did it by name until now (recorded in seededPermissions, so an
      // admin's change under Users & Roles stays). Nothing reads a role name to decide an approval any more.
      { roles: ['admin'], permissions: [CARD_RECEIPTS.APPROVE_ACCOUNTING, CARD_RECEIPTS.APPROVE_SECOND_ANY, CARD_RECEIPTS.OWN_RECEIPTS_PRIVATE] },
      { roles: ['accounting'], permissions: [CARD_RECEIPTS.APPROVE_ACCOUNTING] },
      { roles: ['manager', 'director'], permissions: [CARD_RECEIPTS.APPROVE_SECOND_BRANCH] },
      // Directors see every cardholder's receipts (owner, 2026-11-25): View branch only showed people at the director's
      // own assigned branches, so branch managers elsewhere were hidden. Given once; an admin can switch it off under
      // Users & Roles. Ship only with the rule that keeps an Admin's own receipts from directors (mayViewHolderReceipts).
      { roles: ['director'], permissions: [CARD_RECEIPTS.VIEW_ALL] },
      { roles: ['director'], permissions: [...DIRECTOR_SUPPLIER_GRANTS] },
      // Voice assistant (2026-11-28, src/utils/assistantContract.ts): admin holds both switches; directors and managers are
      // given the assistant itself once. An admin ticks it for anyone else under Users & Roles → Voice assistant.
      { roles: ['admin'], permissions: [USE_VOICE_ASSISTANT, MANAGE_VOICE_WORDS] },
      { roles: ['director', 'manager'], permissions: [USE_VOICE_ASSISTANT] },
      // Role names no longer decide access (owner, 2026-12-18). The screens and routes below used to let the roles called
      // admin / director / manager through by NAME; they now read these switches only, so the same roles are handed them here,
      // ONCE (recorded in seededPermissions: an admin's change under Users & Roles stays). Nothing reads those names any more.
      //   Lost Sales: admin saw the page; admin and director edited and deleted.  Product prices: admin, director, manager.
      //   Crossover Sheet and its colours: admin and director.  The four side-nav pages admin always saw.  Voice words and the
      //   Check-In QR address: admin.
      { roles: ['admin'], permissions: [
        'view_lost_sales', 'edit_lost_sales', 'delete_lost_sales', 'view_product_prices',
        'view_crossover_sheet', 'add_crossover_sheet', 'edit_crossover_sheet', 'delete_crossover_sheet', 'manage_easy_stones_colors',
        'view_delivery_schedule', 'view_daily_report', 'view_inventory_analysis',
        MANAGE_VOICE_WORDS, CHECKIN_PERMISSIONS.QR_DOMAIN
      ] },
      { roles: ['director'], permissions: [
        'edit_lost_sales', 'delete_lost_sales', 'view_product_prices',
        'add_crossover_sheet', 'edit_crossover_sheet', 'delete_crossover_sheet', 'manage_easy_stones_colors'
      ] },
      { roles: ['manager'], permissions: ['view_product_prices'] },
      // Who counts as a sales rep was a list of four role names (src/utils/salesReps.ts); it is the Sales rep switch now, handed
      // once to those same four roles so every manager, director and admin who sells keeps counting. Nothing reads the names.
      { roles: ['sales_rep', 'manager', 'director', 'admin'], permissions: [SALES_REP] }
    ];

    // Each grant reaches a role once. Its permissions are recorded in
    // role.seededPermissions, and a permission already recorded there is never
    // granted again — so one switched off under Users & Roles stays off.
    // (This used to re-grant anything missing on every boot, silently undoing
    // those changes at the next restart.) On the first boot with this, every
    // grant is checked once more, exactly as before, and recorded.
    const grantsByRole = new Map<string, string[]>();
    for (const grant of NEW_PERMISSION_GRANTS) {
      for (const roleName of grant.roles) {
        grantsByRole.set(roleName, [...(grantsByRole.get(roleName) || []), ...grant.permissions]);
      }
    }
    for (const [roleName, granted] of grantsByRole) {
      const role = await staffData.roleDocFor({ name: roleName });
      if (!role) continue;
      const seeded = new Set(role.seededPermissions || []);
      const pending = [...new Set(granted)].filter(p => !seeded.has(p));
      if (pending.length === 0) continue;
      const missing = pending.filter(p => !role.permissions.includes(p));
      role.permissions.push(...missing);
      role.seededPermissions = [...seeded, ...pending];
      await role.save();
      if (missing.length) log.log(`🔑 Granted ${roleName}: ${missing.join(', ')}`);
    }

    // Adding, editing and deleting your own visits moved from Customers
    // (manage_customers / delete_customers) to their own Visits permissions.
    // Every role — custom ones too — gets whatever its Customers permissions
    // already allowed, once (recorded in seededPermissions like the grants
    // above), so nobody loses access on the day it ships and switching one off
    // afterwards sticks.
    // Check In (2026-10-14) split the same way: saving a check-in and editing
    // a Selection Sheet both rode on manage_checkins, so every role holding
    // it gets "Check in" and "Edit sheets" once (CHECKIN_MIGRATION) — kiosk
    // accounts' custom roles included.
    const ACTION_MIGRATIONS = [
      { from: 'manage_customers', grant: ['add_visits', 'edit_own_visits', 'delete_own_visits'] },
      { from: 'delete_customers', grant: ['delete_own_visits'] },
      // Team calendar (2026-10-31, src/utils/teamScope.ts): every role that
      // sees others' visits gets to see their calendars too, once.
      { from: 'view_branch_visits', grant: ['view_team_calendar'] },
      { from: 'view_all_visits', grant: ['view_team_calendar'] },
      // Where visits were logged (2026-11-19, src/utils/visitLocation.ts): given once to every
      // role that sees others' visits; the team rule still limits whose.
      { from: 'view_branch_visits', grant: ['see_visit_locations'] },
      { from: 'view_all_visits', grant: ['see_visit_locations'] },
      // Comments on a visit (2026-12-16, src/utils/visitComments.ts): they replace the Manager / Headquarters boxes, which
      // anyone who could edit a visit could fill in, so every role that edits visits gets to comment, once.
      { from: 'edit_own_visits', grant: ['comment_on_visits'] },
      { from: 'edit_branch_visits', grant: ['comment_on_visits'] },
      { from: 'edit_all_visits', grant: ['comment_on_visits'] },
      ...CHECKIN_MIGRATION,
      // Customers (2026-10-17): add and import split from manage_customers.
      ...CUSTOMER_MIGRATION,
      // Payments (2026-11-02, src/utils/paymentsReceived.ts): whoever could
      // edit the Daily Report's payments can add / edit / void them on the
      // new page; whoever could view the report can view it.
      ...PAYMENTS_MIGRATION,
      // Team Files (2026-11-28, src/utils/teamFilesAccess.ts): its own page with View and Manage. Every role that
      // held the Dashboard (where anyone could upload and delete) gets both, once.
      ...TEAM_FILES_MIGRATION,
      // Card receipt reminders (2026-11-23, src/utils/receiptReminders.ts):
      // every role that approves receipts can send reminders, once.
      ...RECEIPT_REMINDER_MIGRATION,
      // Cards tab (2026-12-12): its own switch; every role that manages cards keeps seeing it. View all no longer opens it.
      ...VIEW_CARDS_MIGRATION
    ];
    const migratedPerms = [...new Set(ACTION_MIGRATIONS.flatMap(m => m.grant))];
    for (const role of await staffData.roleDocsFor({})) {
      const seeded = new Set(role.seededPermissions || []);
      const pending = migratedPerms.filter(p => !seeded.has(p));
      if (pending.length === 0) continue;
      const sources = ACTION_MIGRATIONS.filter(m => role.permissions.includes(m.from));
      const earned = new Set(sources.flatMap(m => m.grant));
      const missing = pending.filter(p => earned.has(p) && !role.permissions.includes(p));
      role.permissions.push(...missing);
      role.seededPermissions = [...seeded, ...pending];
      await role.save();
      if (missing.length) {
        const from = [...new Set(sources.filter(m => m.grant.some(p => missing.includes(p))).map(m => m.from))];
        log.log(`🔑 Granted ${role.name}: ${missing.join(', ')} (from ${from.join(', ')})`);
      }
    }

    // manage_delivery_schedule was an orphaned permission: seeded onto the
    // driver role, checked by two frontend files, but never exposed as a
    // toggle in Users & Roles and never checked by any backend route.
    // Superseded entirely by view_delivery_schedule/edit_delivery_schedule —
    // strip it from any role (existing installs) that still has it.
    const rolesWithStalePerm = await staffData.roleDocsFor({ permissions: 'manage_delivery_schedule' });
    for (const role of rolesWithStalePerm) {
      role.permissions = role.permissions.filter((p: string) => p !== 'manage_delivery_schedule');
      await role.save();
      log.log(`🧹 Removed orphaned permission 'manage_delivery_schedule' from role '${role.name}'`);
    }

    // Driver accounts used to be re-created here on every start-up when
    // missing — username "driver" and "sergio" with passwords written in this
    // file. Anyone who read the source could sign in as them, and deleting
    // either account brought it straight back. Staff accounts are created in
    // Users & Roles, with their own passwords, like every other user.
  } catch (seedRoleErr) {
    log.error('Error seeding roles:', seedRoleErr);
  }

  // Database migration: legacy email → marketingEmail (the MongoDB customers; the Postgres ones were copied with the field)
  if (mongoReady) {
    try {
      const unmigrated = await Customer.find({ marketingEmail: { $exists: false } });
      if (unmigrated.length > 0) {
        log.log(`🔄 Migrating ${unmigrated.length} customers to initialize marketingEmail and receiveMarketing...`);
        let count = 0;
        for (const doc of unmigrated) {
          doc.marketingEmail = doc.email;
          doc.receiveMarketing = true;
          // Use save() bypass validation for fast execution since they are existing records
          await Customer.updateOne(
            { _id: doc._id },
            { $set: { marketingEmail: doc.email, receiveMarketing: true } }
          );
          count++;
        }
        log.log(`✅ Successfully initialized marketing fields for ${count} customers.`);
      }
    } catch (migError) {
      log.error('Error running marketing email migration:', migError);
    }
  }

  return report;
}
