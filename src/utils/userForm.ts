import type { Loose } from '../types/records.ts';
import { homeLocationOf, fallbackHomeLocation } from './locationFilter.ts';

// The Add User form's rules, kept free of React so they can be unit-tested
// (userForm.test.js). The server repeats the ones that matter for safety —
// username format, required email/joining date — in POST /api/admin/users;
// these exist so the form can say what's wrong before anyone presses Create.

export const USERNAME_MIN = 3;
export const USERNAME_MAX = 32;
// Lower-case letters and digits, with single dots, dashes or underscores
// between them: alex.rivera, jdoe2, 3rd-party. The User model lower-cases
// usernames anyway; this keeps out spaces and symbols that make a login hard
// to type on a phone.
const USERNAME_RE = /^[a-z0-9]+([._-][a-z0-9]+)*$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PASSWORD_MIN = 8; // staff, customers and the User model's minlength; enforced when a password is set, so older shorter ones still sign in

/**
 * The sign-in name the form suggests from a full name: "Alex Rivera" →
 * "alex.rivera", "José O'Neil" → "jose.oneil". The admin can change it.
 */
export const suggestUsername = (fullName = '') =>
    String(fullName)
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '') // é → e
        .toLowerCase()
        .replace(/['’]/g, '')            // O'Neil → oneil, not o.neil
        .replace(/[^a-z0-9]+/g, '.')
        .replace(/^\.+|\.+$/g, '')
        .slice(0, USERNAME_MAX)
        .replace(/\.+$/g, '');

/** Why a username can't be used, or '' when it's fine. */
export const usernameProblem = (username = '') => {
    const u = String(username).trim().toLowerCase();
    if (!u) return 'Enter a username';
    if (u.length < USERNAME_MIN) return `At least ${USERNAME_MIN} characters`;
    if (u.length > USERNAME_MAX) return `At most ${USERNAME_MAX} characters`;
    if (!USERNAME_RE.test(u)) return 'Letters, numbers and . - _ only';
    return '';
};

export const isValidEmail = (email = '') => EMAIL_RE.test(String(email).trim());

/**
 * A staff mobile number for text messages (2026-11-22). Stored in international form (+12065550142). A 10-digit number
 * or 1 + 10 digits is a US number; anything else must start with + and hold 8 to 15 digits. Blank is allowed (optional).
 * Returns '' for blank or for something that isn't a number: use phoneProblem to tell which.
 */
export const normalizePhone = (raw: unknown): string => {
    const text = String(raw ?? '').trim();
    if (!text) return '';
    const digits = text.replace(/\D/g, '');
    if (text.startsWith('+')) return digits.length >= 8 && digits.length <= 15 ? `+${digits}` : '';
    if (digits.length === 10) return `+1${digits}`;
    if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
    return '';
};
/** '' when blank or valid; else the words for the form and the server. */
export const phoneProblem = (raw: unknown): string =>
    String(raw ?? '').trim() && !normalizePhone(raw) ? 'Enter a phone number like (206) 555-0142, or +44… for another country' : '';
/** "(206) 555-0142" for a US number, the stored form otherwise, '' for none. */
export const formatPhone = (stored: unknown): string => {
    const text = String(stored ?? '').trim();
    const us = /^\+1(\d{3})(\d{3})(\d{4})$/.exec(text);
    return us ? `(${us[1]}) ${us[2]}-${us[3]}` : text;
};

/** True for a real calendar date written YYYY-MM-DD (what <input type="date"> gives). */
export const isValidDateInput = (value = '') => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const [y, m, d] = value.split('-').map(Number);
    const dt = new Date(Date.UTC(y, m - 1, d));
    return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d;
};

const WORDS = ['Granite', 'Quartz', 'Marble', 'Ridge', 'Slate', 'Onyx', 'Basalt', 'Summit', 'Canyon', 'Harbor', 'Cedar', 'Falcon', 'River', 'Meadow', 'Coral', 'Juniper'];

/**
 * An easy-to-read-aloud temporary password like "Granite-4821-Ridge" — it's
 * handed over in person or by phone, and replaced at first sign-in.
 * `random` is injectable for tests; defaults to crypto when available.
 */
export const generateTempPassword = (random?: () => number) => {
    const rnd = random || (() => {
        if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
            return crypto.getRandomValues(new Uint32Array(1))[0] / 2 ** 32;
        }
        return Math.random();
    });
    const pick = () => WORDS[Math.floor(rnd() * WORDS.length) % WORDS.length];
    const first = pick();
    let second = pick();
    for (let i = 0; second === first && i < 5; i++) second = pick();
    const digits = String(1000 + Math.floor(rnd() * 9000)).slice(0, 4);
    return `${first}-${digits}-${second}`;
};

/**
 * Field errors for the Add User form, in the order the fields appear (the
 * banner's "Go to first" goes to the first key). An empty object means it can
 * be submitted.
 *   usernameTaken — the availability check said someone already has it.
 */
/** @returns {Record<string, string>} */
export const validateNewUser = (values: Loose, { usernameTaken = false, checkUsername = true }: Loose = {}) => {
    const errors: Record<string, string> = {};
    if (!String(values.displayName || '').trim()) errors.displayName = 'Enter their full name';
    if (!String(values.email || '').trim()) errors.email = 'Enter their work email';
    else if (!isValidEmail(values.email)) errors.email = 'That doesn’t look like an email address';
    const phoneErr = phoneProblem(values.phone);
    if (phoneErr) errors.phone = phoneErr;
    if (checkUsername) {
        const uProblem = usernameProblem(values.username);
        if (uProblem) errors.username = uProblem;
        else if (usernameTaken) errors.username = 'Someone already has this username';
    }
    if (!values.joiningDate) errors.joiningDate = 'Pick the day they start';
    else if (!isValidDateInput(values.joiningDate)) errors.joiningDate = 'Pick a real date';
    if (!values.role) errors.role = 'Pick a role';
    if (!values.assignedLocations || values.assignedLocations.length === 0) errors.assignedLocations = 'Choose at least one location';
    // 'password' needs one; 'invite' and (editing) 'keep' don't.
    if (values.signInMethod === 'password' && String(values.password || '').length < PASSWORD_MIN) {
        errors.password = `At least ${PASSWORD_MIN} characters`;
    }
    return errors;
};

const norm = (v: unknown) => (typeof v === 'string' ? v.trim() : v ?? '');
const sameValue = (a: Loose, b: Loose) => JSON.stringify(norm(a)) === JSON.stringify(norm(b));
// Fields an older account may be missing (or have in an old format).
const KEPT_AS_IS = ['displayName', 'email', 'joiningDate', 'assignedLocations'];

/**
 * Edit user's checks: the same as Add user's, minus the username — it can't
 * be changed there, and older accounts have names (spaces, capitals) the new
 * format rule would reject.
 *
 * Given the account as it was opened (`initial`), a field left exactly as it
 * was isn't held against the edit: an older account with no email or joining
 * date can still have its role or password changed without someone making
 * those up (owner's call, 2026-10-05). Changing or clearing one is checked.
 *
 * @param {Record<string, any>} values
 * @param {Record<string, any> | null} [initial]
 * @returns {Record<string, string>}
 */
export const validateUserEdit = (values: Loose, initial: Loose | null = null) => {
    const errors = validateNewUser(values, { checkUsername: false });
    if (initial) {
        for (const k of KEPT_AS_IS) if (errors[k] && sameValue(values[k], initial[k])) delete errors[k];
    }
    return errors;
};

/**
 * The account fields Edit user sends: role and home branch always, the rest
 * only when changed — the server rejects a blank name, email, joining date or
 * location list whenever one is sent, so an older account's missing ones are
 * left out rather than sent back blank.
 */
export const userEditFields = (values: Loose, initial: Loose = {}) => {
    const out: Loose = { role: values.role, location: values.location };
    const fields = {
        displayName: String(values.displayName || '').trim(),
        email: String(values.email || '').trim(),
        joiningDate: values.joiningDate,
        assignedLocations: values.assignedLocations
    };
    for (const [k, v] of Object.entries(fields)) if (!sameValue(v, initial[k])) out[k] = v;
    // The form shows (206) 555-0142; compare and send the stored form. '' clears the number.
    const phone = normalizePhone(values.phone);
    if (phone !== normalizePhone(initial.phone)) out.phone = phone;
    if (String(values.reportsToId || '') !== String(initial.reportsToId || '')) out.reportsToId = String(values.reportsToId || '');
    return out;
};

/** An account as the Edit user form holds it. */
export const userToFormValues = (user: Loose = {}) => {
    const assigned = Array.isArray(user.assignedLocations) && user.assignedLocations.length ? user.assignedLocations : [];
    return {
        displayName: String(user.displayName || '').trim(),
        email: user.email || '',
        phone: formatPhone(user.phone),
        username: user.username || '',
        // Stored as midnight UTC of the calendar day; the date input wants YYYY-MM-DD.
        joiningDate: user.joiningDate ? String(user.joiningDate).slice(0, 10) : '',
        role: user.role || '',
        // Who the Weekly Report goes to; '' = nobody.
        reportsToId: user.reportsToId ? String(user.reportsToId) : '',
        assignedLocations: assigned,
        location: homeAfterChange(user.location || '', assigned),
        signInMethod: 'keep',
        password: ''
    };
};

const SHORT_DATE: Intl.DateTimeFormatOptions = { month: 'short', day: 'numeric' };

/**
 * The edit form's footer line: "Last changed by krish · Oct 3", or "Added
 * Sep 12" for an account nobody has edited since Users & Roles started
 * recording it. A different year is shown in full.
 */
export const lastChangedText = (user: Loose = {}, now = new Date()) => {
    const fmt = (d: string | number | Date) => {
        const date = new Date(d);
        if (Number.isNaN(date.getTime())) return '';
        return date.toLocaleDateString('en-US', date.getFullYear() === now.getFullYear() ? SHORT_DATE : { ...SHORT_DATE, year: 'numeric' });
    };
    if (user.editedAt) {
        const when = fmt(user.editedAt);
        if (when) return user.editedBy ? `Last changed by ${user.editedBy} · ${when}` : `Last changed ${when}`;
    }
    if (user.createdAt) {
        const when = fmt(user.createdAt);
        if (when) return `Added ${when}`;
    }
    return '';
};

/**
 * When this account's sign-in lock lifts, or null when it isn't locked. Five
 * wrong passwords in a row lock it for 15 minutes (User.incLoginAttempts); a
 * lock whose time has passed no longer counts — it lifts by itself.
 */
export const lockedUntil = (user: Loose = {}, now = Date.now()) => {
    if (!user?.lockUntil) return null;
    const until = new Date(user.lockUntil);
    return !Number.isNaN(until.getTime()) && until.getTime() > Number(now) ? until : null;
};

/** "3:42 PM" — when the lock lifts, for the list badge and Edit user. */
export const lockedUntilTime = (user: Loose, now = Date.now()) => {
    const until = lockedUntil(user, now);
    return until ? until.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }) : '';
};

/**
 * Field labels for the error banner ("2 fields need attention — Full name, Joining date").
 * @type {Record<string, string>}
 */
export const FIELD_LABELS = {
    displayName: 'Full name',
    email: 'Work email',
    phone: 'Phone number',
    username: 'Username',
    joiningDate: 'Joining date',
    role: 'Role',
    assignedLocations: 'Locations',
    reportsToId: 'Reports to',
    password: 'Temporary password'
};

/**
 * How many fields the person has changed from the form's starting values —
 * drives "You've filled in N fields" in the discard check. A field counts
 * once, however much was typed into it.
 */
export const countChangedFields = (values: Loose, initial: Loose) =>
    Object.keys(initial).filter((key) => {
        const a = values[key];
        const b = initial[key];
        if (Array.isArray(a) || Array.isArray(b)) return JSON.stringify(a || []) !== JSON.stringify(b || []);
        return String(a ?? '') !== String(b ?? '');
    }).length;

/**
 * Ticking or unticking one branch in the Locations picker. '*' is "Every
 * location" and replaces any individual branches; ticking a branch while '*'
 * is on swaps back to just that branch.
 */
export const toggleLocation = (list: string[] = [], key: string) => {
    if (key === '*') return list.includes('*') ? [] : ['*'];
    const withoutAll = list.filter((k) => k !== '*');
    return withoutAll.includes(key) ? withoutAll.filter((k) => k !== key) : [...withoutAll, key];
};

/**
 * One line describing what a role can open, built from its permissions so it
 * stays true when someone edits the role: "Driver screen · Delivery Schedule".
 * `pages` is Users & Roles' PAGE_PERMISSIONS ([{ page, actions: [{ key }] }]).
 */
export const summarizeRole = (permissions: string[] = [], pages: Loose[] = [], max = 4) => {
    const held = new Set(permissions);
    const names = pages
        .filter((p) => p.actions.some((a: Loose) => held.has(a.key)))
        .map((p) => p.page);
    if (held.has('delivery_driver_view')) names.unshift('Driver screen');
    const unique = [...new Set(names)];
    if (unique.length === 0) return 'No screens yet — set them under Roles';
    const shown = unique.slice(0, max).join(' · ');
    return unique.length > max ? `${shown} +${unique.length - max} more` : shown;
};

/**
 * The home location to keep once someone's branches change — the same rule as
 * the edit form and the server (locationFilter.js): the current home while
 * it's still theirs, otherwise their first branch, or none for an
 * all-locations user.
 */
export const homeAfterChange = (home: string, assignedLocations: string[]) =>
    homeLocationOf({ location: home, assignedLocations })
    || (assignedLocations.includes('*') ? '' : fallbackHomeLocation(assignedLocations));
