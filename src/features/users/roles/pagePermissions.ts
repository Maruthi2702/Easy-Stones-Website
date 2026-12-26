// Users & Roles' per-page permission definitions, shared with the Add/Edit
// user forms (role summaries) and the /admin screen.
import { summarizeRole } from '../../../utils/userForm';
import { FUEL_MAN } from '../../../fuelman/permissions';
import { FREIGHT, CARRIERS } from '../../../accounting/permissions';
import { CART, HOLDS } from '../../../holds/permissions';
import { PERMITS } from '../../../permits/permissions';
import { PROJECT_LEADS } from '../../../utils/projectLeadAccess';
import { CHECKIN_PERMISSIONS, CHECKIN_SECTIONS } from '../../../utils/checkInAccess';
import { TEAM_FILES_PERMISSIONS as TEAM_FILES } from '../../../utils/teamFilesAccess';
import {
    MessageSquare, ArrowLeftRight, Boxes, CalendarCheck, CalendarDays, CheckCheck, Download, FolderOpen, Building2, HardHat, RefreshCw, ClipboardList, Clock, DollarSign, Edit2, Eraser, Eye, FileCog, LayoutDashboard, Mail as MailIcon, Map, MapPin, Lock, Palette, Pencil, Plus, Printer, QrCode, Receipt, Repeat, ShoppingCart, Timer, RotateCcw, Route, ShieldCheck, Tag, Trash2, TrendingDown, Truck, Upload, User, UserCheck, UserX, Users, Key, ArrowUpDown, ShieldAlert, Wallet, CreditCard, Camera, Ban, PackageCheck, Ship, Unlock, Factory, Bell, Target, Mic, MailCheck
} from 'lucide-react';
import { CUSTOMER_PERMISSIONS, CUSTOMER_SECTIONS } from '../../../utils/customerAccess';
import { TEAM_PERMISSION } from '../../../utils/teamAccess';
import { PAYMENTS } from '../../../utils/paymentsReceived';
import { TRACKING } from '../../../utils/locationTracking';
import { LOCATE } from '../../../utils/locationRequests';
import { SEND_NOTIFICATIONS } from '../../../utils/pushSend';
import { VIEW_EMAIL_LOG } from '../../../utils/emailLog';
import { WEEKLY_REPORT } from '../../../utils/weeklyReport';
import { USE_VOICE_ASSISTANT, MANAGE_VOICE_WORDS } from '../../../utils/assistantContract';
import { CARD_RECEIPTS } from '../../../utils/cardReceipts';
import { SALES_REP } from '../../../utils/salesReps';
import { SUPPLIER_POS } from '../../../utils/supplierAccess';
import { FULL_ACCESS, USERS, ROLES, LOCATIONS, VISIT_TYPES, RESOURCE_TYPES, TYPE_LISTS_ALL, NAV_ORDER, USERS_ROLES_SECTIONS } from '../../../utils/usersAccess';
import type { PageDef, RoleRecord } from '../types';

// The Check In card's switches, by key. Which section each sits in, and the
// order, is CHECKIN_SECTIONS'.
const C = CHECKIN_PERMISSIONS;
const CHECKIN_ACTIONS = {
    [C.CHECK_IN]:     { label: 'Check in',     icon: Plus,     desc: 'Check visitors in: the Check-In button and the staff check-in page' },
    [C.QR]:           { label: 'QR / NFC',     icon: QrCode,   desc: 'See the QR / NFC self check-in codes (in the log’s More menu)' },
    [C.QR_DOMAIN]:    { label: 'QR address',   icon: Pencil,   desc: 'Change the web address the QR / NFC codes point at (the QR window’s Target Domain URL)' },
    [C.VIEW_LOG]:     { label: 'View',         icon: Eye,      desc: 'View and export check-in log records, and open selection sheets read-only' },
    [C.EDIT_DETAILS]: { label: 'Edit details', icon: Pencil,   desc: 'Edit a check-in’s visitor details and branch' },
    [C.DELETE]:       { label: 'Delete',       icon: Trash2,   desc: 'Delete check-in records' },
    [C.EDIT_SHEET]:   { label: 'Edit sheets',  icon: FileCog,  desc: 'Edit selection sheets: materials, prices, notes and sales rep' },
    [C.EMAIL_SHEET]:  { label: 'Email sheets', icon: MailIcon, desc: 'Email selection sheets to customers, and send the sales rep their copy' }
};

// The Customers card's switches, by key. Which section each sits in, and the
// order, is CUSTOMER_SECTIONS'.
const CU = CUSTOMER_PERMISSIONS;
const CUSTOMER_ACTIONS = {
    [CU.VIEW]:    { label: 'View',         icon: Eye,      desc: 'View the customer list and each customer’s basic card (name, contact, address, rep, branch, status)' },
    [CU.PROFILE]: { label: 'Full profile', icon: UserCheck, desc: 'Open a customer’s full profile: visits, resources, contacts, network and details' },
    [CU.EXPORT]:  { label: 'Export',       icon: Download, desc: 'Download the customer list to Excel' },
    [CU.ADD]:     { label: 'Add',          icon: Plus,     desc: 'Add a customer (at the user’s own locations)' },
    [CU.IMPORT]:  { label: 'Import',       icon: Upload,   desc: 'Import customers from Excel: adds new ones and updates the ones it matches' },
    [CU.EDIT]:    { label: 'Edit',         icon: Pencil,   desc: 'Edit customers and contacts (visits are under Visits)' },
    [CU.DELETE]:  { label: 'Delete',       icon: Trash2,   desc: 'Delete customer records (visits are under Visits)' },
    [CU.VISIT_SCHEDULE]: { label: 'Set visit schedule', icon: CalendarDays, desc: "Set how often each Level is visited and when reps are reminded, at the user's assigned locations, and override one customer's visit rhythm" }
};

// Granular per-page permission definitions.
// Each page has a set of "actions" that map to backend permission keys.
const USERS_ROLES_ICONS = {
    [USERS.VIEW]: Eye, [USERS.ADD]: Plus, [USERS.EDIT]: Pencil, [USERS.RESET_SIGN_IN]: Key,
    [USERS.DEACTIVATE]: UserX, [USERS.UNLOCK]: Lock, [USERS.DELETE]: Trash2,
    [ROLES.VIEW]: Eye, [ROLES.EDIT]: ShieldAlert, [ROLES.ADD]: Plus, [ROLES.DELETE]: Trash2,
    [LOCATIONS.VIEW]: Eye, [LOCATIONS.ADD]: Plus, [LOCATIONS.EDIT]: Pencil, [LOCATIONS.DELETE]: Trash2,
    [TYPE_LISTS_ALL]: ShieldCheck,
    [VISIT_TYPES.ADD]: Plus, [VISIT_TYPES.EDIT]: Pencil, [VISIT_TYPES.REORDER]: ArrowUpDown, [VISIT_TYPES.DELETE]: Trash2,
    [RESOURCE_TYPES.ADD]: Plus, [RESOURCE_TYPES.EDIT]: Pencil, [RESOURCE_TYPES.REORDER]: ArrowUpDown, [RESOURCE_TYPES.DELETE]: Trash2,
    [NAV_ORDER]: ArrowUpDown
};

export const PAGE_PERMISSIONS: PageDef[] = [
    {
        id: 'dashboard',
        page: 'Dashboard',
        icon: LayoutDashboard,
        description: 'CRM overview: charts, stats, calendar',
        color: '#6c8ebf',
        actions: [
            { key: 'view_dashboard', label: 'View', icon: Eye, desc: 'View dashboard charts and sales statistics' }
        ]
    },
    {
        id: 'customers',
        page: 'Customers',
        icon: User,
        description: 'Customer database and contacts',
        color: '#82b366',
        actions: CUSTOMER_SECTIONS.flatMap((section) => section.keys.map((key) => ({ key, section: section.title, ...CUSTOMER_ACTIONS[key] })))
    },
    {
        // Checked by src/utils/visitAccess.ts, on the server and for which
        // buttons the screens offer. Resources follow the same switches.
        // "Assigned branches" are the user's Locations.
        id: 'visits',
        page: 'Visits',
        icon: UserCheck,
        description: 'Logging, viewing, editing and deleting visits and resources',
        color: '#5b9aa0',
        actions: [
            { key: 'add_visits',           label: 'Add',           icon: Plus,   desc: 'Log visits and add resources' },
            { key: 'view_branch_visits',   label: 'View branch',   icon: MapPin, desc: "See the visits and resources of everyone working at the user's assigned locations (everyone sees their own)" },
            { key: 'view_all_visits',      label: 'View all',      icon: Eye,    desc: "See every branch's visits and resources on the dashboard" },
            { key: 'view_team_calendar',   label: 'Team calendar', icon: CalendarDays, desc: "See the calendars of everyone working at the user's assigned locations, read only (everyone sees their own)" },
            { key: 'see_visit_locations',  label: 'Where logged', icon: MapPin, desc: "See where visits and resources were logged (On site, Nearby, how far away) for everyone working at the user's assigned locations (everyone sees their own)" },
            { key: 'comment_on_visits',    label: 'Comment',       icon: MessageSquare, desc: "Write comments on the visits they can see (their own, their team's or everyone's, as set above). Everyone who sees a visit reads its comments; people edit or delete their own" },
            { key: 'view_goals',           label: 'View goals',    icon: Target, desc: "See their own monthly sales goals and sales against them — only their own, never a teammate's" },
            { key: 'view_team_goals',      label: 'Team goals',    icon: Target, desc: "See the monthly sales goals, and sales against them, of everyone working at the user's assigned locations (includes View goals)" },
            { key: 'set_sales_goals',      label: 'Set goals',     icon: Target, desc: "Set the monthly sales goals of everyone working at the user's assigned locations (includes View goals and Team goals)" },
            { key: 'edit_own_visits',      label: 'Edit own',      icon: Pencil, desc: 'Edit visits and resources the user logged themselves' },
            { key: 'edit_branch_visits',   label: 'Edit branch',   icon: Edit2,  desc: "Edit visits and resources logged by anyone working at the user's assigned locations" },
            { key: 'edit_all_visits',      label: 'Edit all',      icon: FileCog, desc: "Edit anyone's visits and resources" },
            { key: 'delete_own_visits',    label: 'Delete own',    icon: Eraser, desc: 'Delete visits and resources the user logged themselves' },
            { key: 'delete_branch_visits', label: 'Delete branch', icon: Trash2, desc: "Delete visits and resources logged by anyone working at the user's assigned locations" },
            { key: 'delete_all_visits',    label: 'Delete all',    icon: Trash2, desc: "Delete anyone's visits and resources" }
        ]
    },
    {
        // Check In, the Check-In Log and Selection Sheets share this one card
        // (2026-10-14): its sections and keys come from src/utils/checkInAccess.ts,
        // and a new permission for any of those screens goes there.
        id: 'checkins',
        page: 'Check In',
        icon: Clock,
        description: 'Checking visitors in, the Check-In Log and selection sheets',
        color: '#d79b00',
        actions: CHECKIN_SECTIONS.flatMap((section) => section.keys.map((key) => ({ key, section: section.title, ...CHECKIN_ACTIONS[key] })))
    },
    {
        id: 'pricelist',
        page: 'Price List',
        icon: Tag,
        description: 'Price levels, margins, Excel download',
        color: '#9673a6',
        actions: [
            { key: 'view_pricelist',   label: 'View',            icon: Eye,    desc: 'View price lists and margins' },
            { key: 'manage_pricelist', label: 'Edit / Download', icon: FileCog, desc: 'Edit margin levels and download Excel' },
            { key: 'view_product_prices', label: 'View Product Prices', icon: Eye, desc: 'Allow viewing prices on product detail pages' }
        ]
    },
    {
        id: 'lost_sales',
        page: 'Lost Sales',
        icon: TrendingDown,
        description: 'Track lost revenue, competitor pricing & stock friction',
        color: '#ef4444',
        actions: [
            { key: 'view_lost_sales', label: 'View', icon: Eye, desc: 'View lost sales records and metrics' },
            { key: 'edit_lost_sales', label: 'Edit', icon: Pencil, desc: 'Record new lost sales and edit existing records' },
            { key: 'delete_lost_sales', label: 'Delete', icon: Trash2, desc: 'Delete lost sale records' }
        ]
    },
    {
        id: 'daily_report',
        page: 'Daily Report',
        icon: ClipboardList,
        description: 'The daily work report for a branch',
        color: '#0ea5a4',
        actions: [
            { key: 'view_daily_report',   label: 'View',    icon: Eye,       desc: 'Open the daily report and the month view' },
            { key: 'edit_daily_report',   label: 'Edit',    icon: Pencil,    desc: "Fill in and save the day's figures" },
            // Submit is separate from Edit: signing a day off is a statement,
            // not just another save.
            { key: 'submit_daily_report', label: 'Submit',  icon: CheckCheck, desc: 'Sign off a day and lock it' },
            { key: 'reopen_daily_report', label: 'Reopen',  icon: RotateCcw, desc: 'Unlock a submitted day to correct it' }
        ]
    },
    {
        // Operations → Payments (src/utils/paymentsReceived.ts). A submitted
        // Daily Report day is locked here whatever the switches say.
        id: 'payments',
        page: 'Payments',
        icon: Wallet,
        description: 'Payments taken at a branch, one entry each',
        color: '#16a34a',
        actions: [
            { key: PAYMENTS.VIEW, label: 'View', icon: Eye,    desc: "See a branch's payments for a day and their totals" },
            { key: PAYMENTS.ADD,  label: 'Add',  icon: Plus,   desc: 'Enter a payment or a return' },
            { key: PAYMENTS.EDIT, label: 'Edit', icon: Pencil, desc: 'Change a payment (every change is kept in its history)' },
            { key: PAYMENTS.VOID, label: 'Void', icon: Eraser, desc: 'Void a payment with a reason; it stays in the list, struck through' }
        ]
    },
    {
        // The iOS app (src/utils/locationTracking.ts). Nobody holds either until an admin ticks it.
        id: 'location_tracking',
        page: 'Location Tracking',
        icon: MapPin,
        description: 'Where reps and drivers are during the work day (the iOS app, 7 AM – 6 PM on workdays)',
        color: '#0ea5e9',
        actions: [
            { key: TRACKING.TRACKED,   label: 'Share location',  icon: MapPin, desc: "The people in this role share their phone's location from the app, 7 AM – 6 PM on their branch's clock, Monday – Friday plus a weekend day with a delivery or stop scheduled, never on a Personal Time Off day" },
            { key: LOCATE.ASK,         label: 'Locate on request', icon: MapPin, desc: "Ask one tracked person's phone for its location once, outside work hours too, with a reason that is kept. The person is told when it is asked." },
            { key: TRACKING.SKIP_ALWAYS, label: 'Can skip the Always prompt', icon: MapPin, desc: "The people in this role can close the app's \"Set location to Always\" card (✕ and Later). Without this switch the card stays on screen until location is set to Always; Open Settings is the only button. For roles that don't need background tracking." },
            { key: TRACKING.VIEW_AUDIT, label: 'Access log', icon: Eye, desc: 'Read who looked at whose location, and when (every look at a map or a trail, and every Locate now). The people looked at are not shown it.' },
            { key: TRACKING.VIEW_TEAM, label: 'See team',        icon: Eye,    desc: "See where the tracked people on the user's team are today and where they went (the team is everyone working at the user's assigned locations)" }
        ]
    },
    {
        // The iOS app's push notifications (src/utils/pushSend.ts). Nobody holds it until an admin ticks it.
        id: 'notifications',
        page: 'Notifications',
        icon: Bell,
        description: "Send a short message to people's iPhones (the iOS app)",
        color: '#f59e0b',
        actions: [
            { key: SEND_NOTIFICATIONS, label: 'Send notifications', icon: Bell, desc: "Send a message of up to 120 characters to the phones of people on the user's team (everyone working at the user's assigned locations). Only people signed in to the iOS app with notifications allowed receive it." }
        ]
    },
    {
        // The Weekly Report (src/utils/weeklyReport.ts, docs/WEEKLY_REPORT_RULES.md). Nobody holds any of the three until an admin ticks it,
        // and no role's name is read: a role is made to write reports, to read a team's, or both.
        id: 'weekly_report',
        page: 'Weekly Report',
        icon: CalendarCheck,
        description: "Write your own week's report for your manager, or read the reports of the people who report to you",
        color: '#d4a017',
        actions: [
            { key: WEEKLY_REPORT.WRITE, label: 'Write my own', icon: Edit2, desc: "Open the Weekly Report page, draft the week from the user's own log with the AI, edit it and email it to the person set under Reports to on their account." },
            { key: WEEKLY_REPORT.TEAM, label: "See my team's", icon: Eye, desc: "Read the sent reports of people on the user's branches and of anyone who reports to the user, and see who has sent, who is late and who hasn't. Drafts stay private to their writer." },
            { key: WEEKLY_REPORT.ALL, label: "See everyone's", icon: Eye, desc: 'Read every sent report and see every person’s standing, at every branch.' }
        ]
    },
    {
        // Every email the app has sent (src/utils/emailLog.ts). Nobody holds it until an admin ticks it.
        id: 'email_log',
        page: 'Email log',
        icon: MailCheck,
        description: 'See every email the app has sent: who got it, which feature sent it, which server sent it and whether it went through',
        color: '#14b8a6',
        actions: [
            { key: VIEW_EMAIL_LOG, label: 'View email log', icon: Eye, desc: "Read the list of emails the app has sent (the address, the subject, the feature, the result and the server). The message itself is never kept. Read-only: nobody can edit or delete a line." }
        ]
    },
    {
        // Log a visit by talking (src/utils/assistantContract.ts, docs/VOICE_ASSISTANT_PLAN.md). Admin holds both switches; directors
        // and managers are given Use once; an admin ticks it for anyone else.
        id: 'voice_assistant',
        page: 'Voice assistant',
        icon: Mic,
        description: 'Log a visit by talking: the iPhone app listens, the assistant fills in the visit, and the person checks it and saves',
        color: '#8b5cf6',
        actions: [
            { key: USE_VOICE_ASSISTANT, label: 'Use assistant', icon: Mic, desc: 'See the microphone in the iPhone app and log visits by voice. What is said goes to the assistant as text; nothing said is stored, and the person always checks the visit before it is saved' },
            { key: MANAGE_VOICE_WORDS, label: 'Voice words', icon: Pencil, desc: 'Edit the list of words the assistant gets wrong (stone names, brands, slang) and see how much it is used each month' }
        ]
    },
    {
        // Who counts as a sales rep (src/utils/salesReps.ts): not a role name any more.
        id: 'sales_rep',
        page: 'Sales rep',
        icon: UserCheck,
        description: 'Whether the people in this role count as sales reps',
        color: '#0ea5e9',
        actions: [
            { key: SALES_REP, label: 'Is a sales rep', icon: UserCheck, desc: 'Counts as a sales rep: can be named the owner of a customer, is offered in every rep dropdown and filter, has sales goals and a visit schedule, and gets a branch’s rep reminders. Turn it off for roles that don’t carry accounts (drivers, kiosks, CSRs)' }
        ]
    },
    {
        id: 'delivery_schedule',
        page: 'Delivery Schedule',
        icon: Truck,
        description: 'Schedule, track, and dispatch slab deliveries',
        color: '#3b82f6',
        actions: [
            { key: 'view_delivery_schedule', label: 'View', icon: Eye, desc: 'View delivery schedules and routes' },
            { key: 'edit_delivery_schedule', label: 'Edit', icon: Pencil, desc: 'Schedule and edit delivery jobs — opens the full dispatch board (without it, the board is read-only)' },
            // Decides the screen, not just a button: src/utils/deliveryAccess.ts.
            { key: 'delivery_driver_view', label: 'Driver view', icon: Truck, desc: 'Show only this user’s own stops, on the driver screen (no order search). Overrides Edit' },
            { key: 'delete_delivery_schedule', label: 'Delete', icon: Trash2, desc: 'Permanently delete delivery jobs (no undo)' },
            // Separate from Delete on purpose: voiding a proof the wrong customer
            // signed is a different level of trust from removing the job itself.
            { key: 'clear_pod_signatures', label: 'Clear POD', icon: Eraser, desc: 'Delete the signed packing list and reset signatures for re-signing' },
            // src/utils/deliveryAccess.ts ARRANGE_COLUMNS; admin only to start.
            { key: 'arrange_delivery_columns', label: 'Arrange Driver Columns', icon: ArrowLeftRight, desc: 'Set the order of the driver columns for their locations' }
        ]
    },
    {
        id: 'route_planner',
        page: 'Map',
        icon: Map,
        description: 'Plan a day of visits by area from the customer map',
        color: '#c33a3a',
        actions: [
            // View is the heavy one: the map shows every account's location and
            // how long since anyone called on it, which is the shape of the whole
            // territory in a single screen.
            { key: 'view_route_planner', label: 'View', icon: Eye, desc: 'Open the map and see accounts, locations and how overdue each visit is' },
            { key: 'create_route_plan', label: 'Plan', icon: Route, desc: 'Put a planned run of stops onto the calendar' },
            // Separate from Plan on purpose: overwriting a day someone already
            // planned is a different act from adding one.
            { key: 'edit_route_plan', label: 'Replace', icon: Pencil, desc: 'Replace a day that was already planned with a new run' },
            { key: 'delete_route_plan', label: 'Clear', icon: Trash2, desc: 'Clear the planned stops from a day (hand-added entries are left alone)' }
        ]
    },
    {
        id: 'crossover_sheet',
        page: 'Crossover Sheet',
        icon: ArrowLeftRight,
        description: "Distributor color names mapped to their Easy Stones equivalent",
        color: '#f59e0b',
        actions: [
            { key: 'view_crossover_sheet', label: 'View', icon: Eye, desc: 'View the crossover sheet' },
            { key: 'add_crossover_sheet', label: 'Add', icon: Plus, desc: 'Add new crossover entries' },
            { key: 'edit_crossover_sheet', label: 'Edit', icon: Pencil, desc: 'Edit existing crossover entries' },
            { key: 'delete_crossover_sheet', label: 'Delete', icon: Trash2, desc: 'Delete crossover entries' },
            { key: 'manage_easy_stones_colors', label: 'Manage Colors', icon: Palette, desc: 'Add, rename, or delete Easy Stones catalog colors (the master list every crossover maps against)' }
        ]
    },
    {
        id: 'inventory_analysis',
        page: 'Inventory Analysis',
        icon: Boxes,
        description: 'Stock levels, aging, and reorder analysis from SPS exports',
        color: '#0891b2',
        actions: [
            { key: 'view_inventory_analysis', label: 'View', icon: Eye, desc: 'View stock levels, aging, and reorder analysis' },
            { key: 'view_purchasing', label: 'Purchasing', icon: ShoppingCart, desc: 'Open purchasing workbench (also needs Inventory View)' },
            { key: 'manage_purchasing', label: 'Manage purchasing', icon: Pencil, desc: 'Configure planning scopes, import SPS inbound and create container drafts' },
            { key: 'approve_purchasing', label: 'Approve purchasing', icon: CheckCheck, desc: 'Approve, cancel and link container drafts to imported SPS purchase orders' },
            { key: 'import_inventory_analysis', label: 'Import', icon: Upload, desc: 'Import new SPS inventory/sales exports (replaces current stock data)' },
            // Separate from View on purpose: seeing stock levels and seeing what
            // that stock cost/is worth are different levels of trust.
            { key: 'view_inventory_prices', label: 'View Prices', icon: DollarSign, desc: 'See dollar value/cost figures on lots and slabs' }
        ]
    },
    // Purchasing → Supplier POs (src/utils/supplierAccess.ts, 2026-11-07).
    // Two approval steps, each its own switch (owner: managers with purchasing
    // access approve, the purchasing team / directors give final approval).
    {
        id: 'supplier_pos', page: 'Purchasing · Supplier POs', icon: PackageCheck,
        description: 'POs assigned to suppliers, the blocks they offer with a photo per bundle, and the two approval steps', color: '#b45309',
        actions: [
            { key: SUPPLIER_POS.VIEW, section: 'Purchase orders', label: 'View', icon: Eye, desc: 'See supplier POs, the blocks offered, their photos and history, and the suppliers list' },
            { key: SUPPLIER_POS.MANAGE_POS, section: 'Purchase orders', label: 'Add & edit POs', icon: Pencil, desc: 'Add POs (typed or filled from the SPS import), assign them to a supplier, edit, close and cancel them' },
            { key: SUPPLIER_POS.REVIEW, section: 'Approvals', label: 'Approve (step 1)', icon: CheckCheck, desc: 'Approve, reject or ask for a new photo of the bundles a supplier offers' },
            { key: SUPPLIER_POS.FINAL, section: 'Approvals', label: 'Final approval (step 2)', icon: ShieldCheck, desc: 'Give final approval so the supplier may load — never for a bundle they approved in step 1' },
            { key: SUPPLIER_POS.UNLOCK, section: 'Approvals', label: 'Unlock bundles', icon: Unlock, desc: 'Unlock an approved bundle, with a reason, so the supplier can change it (it goes through both steps again)' },
            { key: SUPPLIER_POS.MANAGE_SUPPLIERS, section: 'Suppliers', label: 'Manage suppliers', icon: Factory, desc: 'Add and edit suppliers, and their portal logins: invite, send a new link, turn off, unlock' },
            { key: SUPPLIER_POS.INCOMING, section: 'Sales', label: 'Incoming material', icon: Ship, desc: 'Products → Incoming Material: approved bundles on their way, with photos and sizes — no prices, supplier or PO' }
        ]
    },
    // Cart & Holds (src/holds/permissions.ts, 2026-10-10). Every action is its
    // own switch; the server checks each one, and which holds someone sees is
    // the three View switches (own / branch / all).
    {
        id: 'cart',
        page: 'Cart',
        icon: ShoppingCart,
        description: 'Each person’s own slab cart, on the side rail',
        color: '#b8961f',
        actions: [
            { key: CART.USE, label: 'Use cart', icon: ShoppingCart, desc: 'Tick or scan slabs into their own cart' }
        ]
    },
    {
        id: 'holds',
        page: 'Holds',
        icon: Lock,
        description: 'Numbered holds that reserve slabs for a customer (7 days by default)',
        color: '#a16207',
        actions: [
            { key: HOLDS.VIEW_OWN,    label: 'View own',      icon: Eye,        desc: 'See the holds they created' },
            { key: HOLDS.VIEW_BRANCH, label: 'View branch',   icon: MapPin,     desc: 'See every hold in their assigned branches' },
            { key: HOLDS.VIEW_ALL,    label: 'View all',      icon: Eye,        desc: 'See every branch’s holds' },
            { key: HOLDS.CREATE,      label: 'Create',        icon: Plus,       desc: 'Turn cart slabs into a hold' },
            { key: HOLDS.EDIT,        label: 'Edit details',  icon: Pencil,     desc: 'Change customer, job and notes on a hold' },
            { key: HOLDS.SLABS,       label: 'Change slabs',  icon: Repeat,     desc: 'Add, remove or swap slabs on a hold' },
            { key: HOLDS.PRICES,      label: 'Change prices', icon: DollarSign, desc: 'Set price per SF on a hold’s slabs' },
            { key: HOLDS.EXTEND,      label: 'Extend',        icon: Timer,      desc: 'Hold longer than 7 days, or move the expiry later' },
            { key: HOLDS.RELEASE,     label: 'Release',       icon: Eraser,     desc: 'Free a hold’s slabs early' },
            { key: HOLDS.PRINT,       label: 'Print',         icon: Printer,    desc: 'Print or download the hold PDF' },
            { key: HOLDS.HISTORY,     label: 'View history',  icon: Clock,      desc: 'See who changed what on a hold, and when' }
        ]
    },
    // Permits (src/permits/permissions.ts, 2026-10-11): admin only to start;
    // an admin decides here who else sees them.
    {
        id: 'permits',
        page: 'Permits',
        icon: HardHat,
        description: 'Building permits issued in Whatcom County and Bellingham, pulled each morning as sales leads',
        color: '#b45309',
        actions: [
            { key: PERMITS.VIEW,    label: 'View',        icon: Eye,       desc: 'See the permits with their contractor, owner and applicant contacts' },
            { key: PERMITS.EXPORT,  label: 'Export',      icon: Download,  desc: 'Download permits as Excel' },
            { key: PERMITS.REFRESH, label: 'Refresh now', icon: RefreshCw, desc: 'Run the morning pull on demand, and see each source’s run details' }
        ]
    },
    // Multifamily Leads (src/utils/projectLeadAccess.ts, 2026-11-20): admin only to start;
    // an admin decides here who else sees them.
    {
        id: 'project_leads',
        page: 'Multifamily Leads',
        icon: Building2,
        description: 'Construction projects from ConstructConnect, with the owners, architects and contractors on them, for sales to contact',
        color: '#0e7490',
        actions: [
            { key: PROJECT_LEADS.VIEW,   label: 'View',   icon: Eye,       desc: 'See the projects and the companies on them, with their phones and emails' },
            { key: PROJECT_LEADS.EDIT,   label: 'Edit',   icon: Pencil,    desc: 'Set a lead’s status (Contacted, Samples sent…), take it, and add notes' },
            { key: PROJECT_LEADS.IMPORT, label: 'Import', icon: Upload,    desc: 'Upload a ConstructConnect Excel file' },
            { key: PROJECT_LEADS.EXPORT, label: 'Export', icon: Download,  desc: 'Download the list as Excel' }
        ]
    },
    // Team Files (src/utils/teamFilesAccess.ts, 2026-10-30): its own Sales
    // page. Every role with the Dashboard got both once, since the Dashboard
    // used to let anyone upload and delete.
    {
        id: 'team_files',
        page: 'Team Files',
        icon: FolderOpen,
        description: 'Nation Wide and each location’s folders, files and links. Staff read their own location plus Nation Wide',
        color: '#d4af37',
        actions: [
            { key: TEAM_FILES.VIEW,   label: 'View',   icon: Eye,    desc: 'Open Team Files: browse, search, preview, download and copy links' },
            { key: TEAM_FILES.MANAGE_LOCAL, label: 'Manage own location', icon: Upload, desc: 'Upload, add folders, rename, move, replace, pin and delete in the folders of the locations they are assigned to' },
            { key: TEAM_FILES.MANAGE, label: 'Manage', icon: Upload, desc: 'The same in every folder, Nation Wide included (for everyone)' }
        ]
    },
    // Accounting (src/accounting/permissions.ts, 2026-10-09). Nothing in
    // Accounting opens by role name: every action is one of these switches,
    // and the server checks each one plus the person's branches.
    {
        id: 'accounting_freight',
        page: 'Accounting · 3rd-Party Freight',
        icon: Receipt,
        description: 'What we owe contract carriers for completed deliveries, and their invoices',
        color: '#0f766e',
        actions: [
            { key: FREIGHT.VIEW,    label: 'View',         icon: Eye,        desc: 'See freight charges, carrier invoices and their amounts (assigned branches only)' },
            { key: FREIGHT.ADD,     label: 'Add',          icon: Plus,       desc: 'Add a charge by hand and enter carrier invoices' },
            { key: FREIGHT.EDIT,    label: 'Edit',         icon: Pencil,     desc: 'Correct a charge or invoice while it waits for approval, and clear review flags' },
            { key: FREIGHT.APPROVE, label: 'Approve',      icon: CheckCheck, desc: 'Approve charges and invoices for payment (and send them back)' },
            { key: FREIGHT.PAY,     label: 'Mark paid',    icon: DollarSign, desc: 'Record payments: date, method, check or reference # — each gets a payment ID. With Approve too, a charge or invoice can be approved and paid in one step' },
            { key: FREIGHT.VOID,    label: 'Void',         icon: Trash2,     desc: 'Cancel a charge or invoice with a reason — nothing is ever deleted' },
            { key: FREIGHT.EXPORT,  label: 'Export',       icon: Upload,     desc: 'Download charges as Excel' },
            { key: FREIGHT.HISTORY, label: 'View history', icon: Clock,      desc: 'See who changed what, and when' }
        ]
    },
    {
        id: 'accounting_fuel_man', page: 'Accounting · Fuel Man', icon: Truck,
        description: 'Fuelman reports, driver identity review and approved location expenses', color: '#d4af37',
        actions: [
            { key: FUEL_MAN.VIEW, label: 'View', icon: Eye, desc: 'See published Fuel Man expenses at assigned locations' },
            { key: FUEL_MAN.IMPORT, label: 'Import', icon: Upload, desc: 'Read original company-wide Fuelman PDFs (all-location access required)' },
            { key: FUEL_MAN.RECONCILE, label: 'Reconcile', icon: Pencil, desc: 'Assign driver identities, locations, categories and missing-driver reasons' },
            { key: FUEL_MAN.APPROVE, label: 'Approve', icon: CheckCheck, desc: 'Publish reviewed location expenses to the Fuel Man P&L component' },
            { key: FUEL_MAN.REVERSE, label: 'Reverse / replace', icon: RotateCcw, desc: 'Reverse, replace or restore a published report revision with a reason' },
            { key: FUEL_MAN.CLOSE, label: 'Close periods', icon: Lock, desc: 'Close or reopen Fuel Man reporting periods with a reason' },
            { key: FUEL_MAN.EXPORT, label: 'Export', icon: Download, desc: 'Export approved P&L input for assigned locations' },
            { key: FUEL_MAN.HISTORY, label: 'History', icon: Clock, desc: 'Read report import, reconciliation and approval history' }
        ]
    },
    {
        // Sales → Credit Card Receipts (src/utils/cardReceipts.ts, 2026-11-05).
        // Who approves whom is by role (src/utils/receiptApproval.ts, 2026-11-23):
        // Accounting / Admins, plus a branch manager or Admin from $150.
        id: 'accounting_card_receipts', page: 'Credit Card Receipts', icon: CreditCard,
        description: 'Company-card receipts: uploaded when paid, approved by someone above, exported for accounting — and the category list staff pick from', color: '#d4af37',
        actions: [
            { key: CARD_RECEIPTS.USE, section: 'Receipts', label: 'My receipts', icon: Camera, desc: 'Upload receipts for their own company card and see their own expenses' },
            { key: CARD_RECEIPTS.VIEW_BRANCH, section: 'Receipts', label: 'View branch', icon: Eye, desc: 'See the expenses and receipts of everyone who works at their branches, by where the person works (like Visits → View branch)' },
            { key: CARD_RECEIPTS.VIEW_ALL, section: 'Receipts', label: 'View all', icon: Eye, desc: 'See every cardholder’s expenses and receipts' },
            { key: CARD_RECEIPTS.APPROVE, section: 'Receipts', label: 'Approve', icon: CheckCheck, desc: 'Needed to approve, ask, send back or answer a question about a receipt at all. Which approval a role gives is set under Approvals below. Never their own.' },
            { key: CARD_RECEIPTS.APPROVE_ACCOUNTING, section: 'Approvals', label: 'Accounting approval', icon: CheckCheck, desc: 'Gives the Accounting approval every receipt needs, and can ask a question, send a receipt back, reopen an approved one and fill in a receipt nobody uploaded. Sees the receipts of roles marked private. Needs Approve' },
            { key: CARD_RECEIPTS.APPROVE_SECOND_BRANCH, section: 'Approvals', label: 'Second approval · own branches', icon: CheckCheck, desc: 'Gives the second approval (a receipt at or over its cardholder's limit, $150 unless their role says otherwise) on a receipt from someone at one of their own branches (a branch manager / director). Needs Approve' },
            { key: CARD_RECEIPTS.APPROVE_SECOND_ANY, section: 'Approvals', label: 'Second approval · any receipt', icon: CheckCheck, desc: 'Gives the second approval (a receipt at or over its cardholder's limit) on any receipt from any branch, and is the only second approval for a manager’s, director’s or Accounting member’s receipt. Needs Approve' },
            { key: CARD_RECEIPTS.OWN_RECEIPTS_PRIVATE, section: 'Approvals', label: 'Own receipts are private', icon: Ban, desc: 'This role’s own receipts are seen only by the cardholder and people who give the Accounting approval, need no second approval and are never “Missing receipt” (an Admin’s receipts)' },
            { key: CARD_RECEIPTS.ADD_FOR_OTHERS, section: 'Receipts', label: 'Add receipts for others', icon: Plus, desc: 'Add a receipt on a cardholder’s behalf: it is saved to their card and belongs to them (they can edit it), and its history says who added it' },
            { key: CARD_RECEIPTS.ADD_SEVERAL, section: 'Receipts', label: 'Add several receipts', icon: Plus, desc: 'Add a pile of receipts at once for one cardholder and one card; each becomes its own receipt with its own category. Needs “Add receipts for others” too. For Accounting' },
            { key: CARD_RECEIPTS.EDIT_ANY, section: 'Receipts', label: 'Edit any receipt', icon: Pencil, desc: 'Change any cardholder’s receipt, approved ones too (it keeps its status and approvals; the history says who changed what). For Accounting' },
            { key: CARD_RECEIPTS.VOID_ANY, section: 'Receipts', label: 'Void any receipt', icon: Ban, desc: 'Void any cardholder’s receipt with a reason, approved ones too (a charge on a bank statement can’t be voided). It stays in the history, marked voided' },
            { key: CARD_RECEIPTS.MARK_NO_RECEIPT, section: 'Receipts', label: 'No receipt needed', icon: Receipt, desc: 'Mark a charge as needing no receipt (a recurring subscription, an auto-pay) with a reason from the list. It then goes to approval like any receipt. Nobody else sees the option. For Accounting' },
            { key: CARD_RECEIPTS.DELETE, section: 'Receipts', label: 'Delete receipts', icon: Trash2, desc: 'Delete a receipt for good, with a reason. A copy is kept with who deleted it and why. Admins only to start' },
            { key: CARD_RECEIPTS.REMIND, section: 'Receipts', label: 'Send reminders', icon: Bell, desc: 'Email and push a reminder about a receipt to its cardholder, their branch manager, Accounting or whoever still has to approve it — Accounting and Admins about anyone’s, managers about their team’s; once per receipt a day' },
            { key: CARD_RECEIPTS.EXPORT, section: 'Receipts', label: 'Export', icon: Download, desc: 'Download the list on screen (the month and filters, Amex or Encore) to Excel' },
            { key: CARD_RECEIPTS.EXPORT_ALL, section: 'Receipts', label: 'Export all', icon: Download, desc: 'Download every month at once, for Amex, Encore or both — only the expenses they can see' },
            { key: CARD_RECEIPTS.VIEW_CARDS, section: 'Cards & statements', label: 'Cards tab', icon: CreditCard, desc: 'See the Cards tab: every company card and who holds it. Whoever holds this switch sees the tab; an Admin’s own cards stay with Accounting and Admins' },
            { key: CARD_RECEIPTS.MANAGE_CARDS, section: 'Cards & statements', label: 'Manage cards', icon: CreditCard, desc: 'Add company cards, link each to its holder, deactivate them. Includes the Cards tab' },
            { key: CARD_RECEIPTS.STATEMENTS, section: 'Cards & statements', label: 'Statements tab (Amex check)', icon: Upload, desc: 'See the Statements tab: upload Amex’s and Encore’s exports, see every charge matched to a receipt, set up the cards they name. Whoever holds this switch sees the tab; an Admin’s own receipts show only as “Admin receipt” to anyone but Accounting and Admins' },
            { key: CARD_RECEIPTS.CATEGORY_ADD, section: 'Categories', label: 'Add', icon: Plus, desc: 'Add a receipt category' },
            { key: CARD_RECEIPTS.CATEGORY_EDIT, section: 'Categories', label: 'Edit', icon: Pencil, desc: 'Rename a category, choose what it asks for, hide or show it' },
            { key: CARD_RECEIPTS.CATEGORY_REORDER, section: 'Categories', label: 'Reorder', icon: ArrowUpDown, desc: 'Change the order everyone’s dropdown shows' },
            { key: CARD_RECEIPTS.CATEGORY_DELETE, section: 'Categories', label: 'Delete', icon: Trash2, desc: 'Delete a category; expenses that use it move to another one first' }
        ]
    },
    {
        id: 'accounting_carriers',
        page: 'Accounting · Carriers',
        icon: Truck,
        description: 'Contract carriers and how each is paid (per delivery or per invoice)',
        color: '#0e7490',
        actions: [
            { key: CARRIERS.VIEW,       label: 'View',       icon: Eye,    desc: 'See the carrier list' },
            { key: CARRIERS.ADD,        label: 'Add',        icon: Plus,   desc: 'Add carriers' },
            { key: CARRIERS.EDIT,       label: 'Edit',       icon: Pencil, desc: 'Rename carriers, set other spellings and how they are paid' },
            { key: CARRIERS.DEACTIVATE, label: 'Deactivate', icon: Eraser, desc: 'Deactivate or reactivate a carrier' }
        ]
    },
    {
        id: 'users',
        page: 'Users & Roles',
        icon: Users,
        description: 'User accounts, roles, permissions',
        color: '#ae4132',
        actions: [
            { key: FULL_ACCESS, label: 'Full access', icon: ShieldCheck, section: 'Everything', desc: 'Every action below, now and any added later' },
            ...USERS_ROLES_SECTIONS.flatMap(({ section, actions }) => actions.map((a) => ({
                ...a,
                icon: USERS_ROLES_ICONS[a.key],
                section,
                impliedBy: FULL_ACCESS
            }))),
            { key: TEAM_PERMISSION, label: 'Team', icon: UserCheck, section: 'Team (managers)', desc: 'See the people at their own locations (roles chosen under Roles & Permissions), who is online, and deactivate, reactivate or unlock them. Nothing else.' }
        ]
    }
];


/**
 * One line describing what a role can open — the Add/Edit user role picker's
 * description, e.g. "Driver screen · Delivery Schedule".
 */
export const describeRole = (role: Pick<RoleRecord, 'permissions'> | null | undefined): string => summarizeRole(role?.permissions || [], PAGE_PERMISSIONS);

/** Whether a role puts its people on the delivery board as a truck column. */
export const isDriverRole = (role: Pick<RoleRecord, 'permissions'> | null | undefined): boolean => (role?.permissions || []).includes('delivery_driver_view');
