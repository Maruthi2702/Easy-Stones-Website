import { useState, useEffect, useRef, useCallback, useLayoutEffect, type ReactNode } from 'react';
import { API_URL } from '../config/api';
import { resetSessionExpiredGuard } from '../api/authFetch';
import { getAuthToken, setAuthToken, clearAuthToken } from '../api/authToken';
import { unregisterPushDevice } from '../api/pushDevices';
import { clearScheduleCache } from '../api/deliverySchedule';
import { clearCustomers } from '../api/customerOptions';
import { clearSalesGoalsCache } from '../api/salesGoals';
import { clearVisitComments } from '../api/visitComments';
import { clearAllCache } from '../utils/dataCache';
import { clearListCache } from '../features/customers/list/listOptions';
import AuthContext from './AuthContext';
import type { AuthUser, AuthContextValue, PasswordSetup } from './AuthContext';

// What the screens remember between visits (the delivery board's weeks and
// drivers, the check-in log and customer pages, the customer dropdown) belongs
// to whoever loaded it. Dropped whenever that person goes, so the next login on
// the same tab starts empty instead of briefly showing their branches.
const forgetSessionData = () => {
    for (const clear of [clearScheduleCache, clearCustomers, clearAllCache, clearListCache, clearSalesGoalsCache, clearVisitComments]) {
        try { clear(); } catch (error) { console.error('Clearing session data:', error); }
    }
};

export const AuthProvider = ({ children }: { children: ReactNode }) => {
    const [user, setUser] = useState<AuthUser | null>(null);
    const [loading, setLoading] = useState(true);
    const [authFailure, setAuthFailure] = useState<{ message: string; attempt: number; delay: number } | null>(null);
    const authRequest = useRef(0);
    const checkAgain = useRef<() => void>(() => {});
    // { username, name } while this browser is signed in with a temporary
    // password and has to choose its own before anything else — a setup
    // session, not a real one (src/services/staffSession.ts). Every
    // ProtectedRoute shows ChoosePasswordPage instead of its page meanwhile.
    const [passwordSetup, setPasswordSetup] = useState<PasswordSetup | null>(null);

    const logout = useCallback(async (): Promise<void> => {
        authRequest.current++; setAuthFailure(null);
        await unregisterPushDevice(); // while still signed in; no-op outside the app
        try {
            await Promise.all([
                fetch(`${API_URL}/api/customer/logout`, { method: 'POST', credentials: 'include' }),
                fetch(`${API_URL}/api/auth/logout`, { method: 'POST', credentials: 'include' })
            ]);
        } catch (error) {
            console.error('Logout error:', error);
        } finally {
            clearAuthToken();
            forgetSessionData();
            localStorage.setItem('auth_logout_event', Date.now().toString());
            setPasswordSetup(null);
            setUser(null);
        }
    }, []);


    // Who the setup session is for — null when there isn't one (or it ran out).
    const readPasswordSetup = useCallback(async (): Promise<PasswordSetup | null> => {
        try {
            const res = await fetch(`${API_URL}/api/auth/setup`, { credentials: 'include' });
            const data = res.ok ? await res.json() : null;
            return data?.pending ? { username: data.username, name: data.name } : null;
        } catch {
            return null;
        }
    }, []);


    /**
     * Re-read the session and full profile. Resolves to the user it set, or
     * null when there's no session.
     *
     * `silent` skips the app-wide loading state. Every ProtectedRoute swaps
     * its page for a spinner while `loading` is true, so a re-check that
     * flipped it — the cross-tab login sync — tore down whatever screen was
     * open and rebuilt it, refetching everything, only to land on the same
     * user. Only the very first check, when nobody knows who's signed in yet,
     * needs to hold the page back.
     */
    const checkAuth = useCallback(async ({ silent = false }: { silent?: boolean } = {}): Promise<AuthUser | null> => {
        const requestId = ++authRequest.current;
        let retryAfter = 0;
        if (!silent) setLoading(true);
        try {
            const token = getAuthToken();
            const headers: Record<string, string> = {};
            if (token) {
                headers['Authorization'] = `Bearer ${token}`;
            }

            // First verify token and get basic info (works for both admin/customer).
            // Always 200 (with { valid: false } for a logged-out visitor) — this
            // runs on every page including anonymous ones (the self-checkin
            // kiosk, /login itself), so it never has to be a noisy 401 to check.
            const verifyRes = await fetch(`${API_URL}/api/auth/verify`, {
                headers,
                credentials: 'include'
            });

            if (requestId !== authRequest.current) return null;
            if (!verifyRes.ok) {
                if (verifyRes.status === 401 || verifyRes.status === 403) {
                    forgetSessionData();
                    setUser(null); setPasswordSetup(null); setAuthFailure(null);
                    return null;
                }
                const retry = verifyRes.headers.get('Retry-After');
                retryAfter = retry ? (/^\d+$/.test(retry) ? Number(retry) * 1000 : Date.parse(retry) - Date.now()) : 0;
                throw new Error('Your session could not be checked. Please retry in a moment.');
            }

            const authData = await verifyRes.json();
            if (requestId !== authRequest.current) return null;

            // Server returns { valid: false } when no token is present —
            // with `setup` when this browser is mid first password.
            if (!authData.valid) {
                forgetSessionData();
                setAuthFailure(null);
                setPasswordSetup(authData.setup ? await readPasswordSetup() : null);
                setUser(null);
                setLoading(false);
                return null;
            }
            setPasswordSetup(null);

            // A fresh page load starts with no in-memory token (see authToken.js)
            // even for this now-confirmed-valid session — the httpOnly cookie
            // survived the reload, the memory copy didn't. Re-derive it from
            // that cookie now, before anything else needs it (the Socket.IO
            // room join in particular runs early on the delivery board). Only
            // attempted once verify has already proven a session exists, so
            // an anonymous visit never has to see this as a 401.
            // Done even when a token is already held: after a session expires
            // and someone signs in again on the same tab, the one in memory is
            // the old, expired one — and the delivery board would keep re-using
            // it to rejoin its live-update rooms, silently failing.
            //
            // The profile is asked for at the same time (2026-12-08): it never
            // used the new token (it sends the one held before, or the cookie),
            // and each of the three calls is a full trip through Render to the
            // API, so waiting for this one first added a whole round trip to
            // every page load. Both are finished before anything below runs.
            const tokenJob = (async () => {
                try {
                    const tokenRes = await fetch(`${API_URL}/api/auth/token`, { credentials: 'include' });
                    if (tokenRes.ok) {
                        const tokenData = await tokenRes.json();
                        if (requestId === authRequest.current && tokenData.token) setAuthToken(tokenData.token);
                    }
                } catch {
                    // Non-fatal — everything else here already works off the cookie alone
                }
            })();

            // Then fetch full profile based on authType
            const profileUrl = authData.authType === 'admin'
                ? `${API_URL}/api/user/me`
                : `${API_URL}/api/customer/me`;

            const [, profileRes] = await Promise.all([
                tokenJob,
                fetch(profileUrl, {
                    headers,
                    credentials: 'include'
                })
            ]);

            if (profileRes.ok) {
                const userData = await profileRes.json();
                if (requestId !== authRequest.current) return null;
                // Normalize user object for UI consistency
                const nextUser: AuthUser = {
                    ...userData,
                    role: userData.role || authData.role,
                    type: authData.authType === 'admin' ? 'internal' : 'customer',
                    // `name` is the server-resolved Display Name (falling back to a
                    // tidied username); prefer it over the raw lower-case login id.
                    contactName: userData.contactName || userData.name || userData.username || userData.email
                };
                setAuthFailure(null);
                setUser(nextUser);
                return nextUser;
            } else {
                if (profileRes.status === 401 || profileRes.status === 403) {
                    if (requestId === authRequest.current) { forgetSessionData(); setUser(null); setAuthFailure(null); }
                } else throw new Error('Your account could not be loaded. Please retry in a moment.');
            }
        } catch (error) {
            console.error('Auth check failed:', error);
            if (requestId === authRequest.current) setAuthFailure(previous => ({
                message: 'We could not verify your session. Your session has not been signed out.',
                attempt: (previous?.attempt || 0) + 1,
                delay: Math.max(1000, Math.min(60000, retryAfter || 1000 * 2 ** Math.min(previous?.attempt || 0, 5)))
            }));
        } finally {
            if (requestId === authRequest.current) setLoading(false);
        }
        return null;
    }, [readPasswordSetup]);

    useEffect(() => { void checkAuth(); }, [checkAuth]);

    useLayoutEffect(() => {
        checkAgain.current = () => { void checkAuth({ silent: Boolean(user) }); };
    }, [checkAuth, user]);
    useEffect(() => {
        if (!authFailure || authFailure.attempt > 3) return;
        const timer = setTimeout(() => checkAgain.current(), authFailure.delay);
        return () => clearTimeout(timer);
    }, [authFailure]);

    // Auto-logout after inactivity timeout
    useEffect(() => {
        if (!user) return; // Only run if user is logged in

        const INACTIVITY_TIMEOUT = 10 * 60 * 60 * 1000; // 10 hours in milliseconds
        let inactivityTimer: ReturnType<typeof setTimeout> | undefined;

        const resetTimer = () => {
            if (inactivityTimer) {
                clearTimeout(inactivityTimer);
            }
            inactivityTimer = setTimeout(() => {
                console.log('Auto-logout due to inactivity');
                logout();
            }, INACTIVITY_TIMEOUT);
        };

        const events = ['mousedown', 'mousemove', 'keydown', 'scroll', 'touchstart'];
        events.forEach(event => {
            window.addEventListener(event, resetTimer);
        });

        resetTimer();

        return () => {
            if (inactivityTimer) {
                clearTimeout(inactivityTimer);
            }
            events.forEach(event => {
                window.removeEventListener(event, resetTimer);
            });
        };
    }, [user, logout]);

    // Cross-tab session synchronization
    useEffect(() => {
        const handleStorageChange = (e: StorageEvent) => {
            // 'token' dropped from these checks now that it's never written to
            // localStorage — auth_login_event/auth_logout_event are plain
            // timestamp markers set by login()/logout() below and were always
            // the other half of this OR, so cross-tab sync is unaffected.
            if (e.key === 'auth_logout_event') {
                authRequest.current++; setAuthFailure(null); clearAuthToken();
                console.log('Cross-tab logout event received');
                forgetSessionData();
                setPasswordSetup(null);
                setUser(null);
            } else if (e.key === 'auth_login_event') {
                console.log('Cross-tab login event received');
                clearAuthToken(); setUser(null);
                // A different person may have just signed in on the other tab.
                forgetSessionData();
                // Silent: a tab already open on a page keeps it mounted.
                checkAuth({ silent: true });
            }
        };

        window.addEventListener('storage', handleStorageChange);

        return () => {
            window.removeEventListener('storage', handleStorageChange);
        };
    }, [checkAuth]);

    // Any authFetch call, anywhere, can discover the session died — this is
    // what turns that discovery into the same sign-out ProtectedRoute already
    // reacts to, instead of the page quietly continuing to act logged in.
    useEffect(() => {
        const handleSessionExpired = () => {
            logout();
        };
        window.addEventListener('auth:session-expired', handleSessionExpired);
        return () => {
            window.removeEventListener('auth:session-expired', handleSessionExpired);
        };
    }, [logout]);

    const login = (userData: AuthUser): void => {
        authRequest.current++; setAuthFailure(null);
        resetSessionExpiredGuard();
        localStorage.setItem('auth_login_event', Date.now().toString());
        setUser(userData);
    };

    /**
     * Finish a sign-in on this tab: load the full profile (permissions and all)
     * before any user is set, so the page it lands on mounts once.
     *
     * The login pages used to call login() with the basic user the login
     * response carries, then checkAuth() for the full profile. Setting that
     * basic user sent the login page straight on to /sales, which started
     * loading — then checkAuth flipped `loading`, ProtectedRoute swapped the
     * page for a spinner, and /sales mounted and loaded all over again once
     * the profile arrived. Falls back to login(fallbackUser) if the profile
     * can't be read, which is what happened before.
     */
    const completeLogin = async (fallbackUser: AuthUser): Promise<AuthUser> => {
        resetSessionExpiredGuard();
        const fullUser = await checkAuth({ silent: true });
        if (!fullUser) {
            login(fallbackUser);
            return fallbackUser;
        }
        localStorage.setItem('auth_login_event', Date.now().toString());
        return fullUser;
    };


    /**
     * Signed in with a temporary password (the login answered `setup`): drop
     * any token this tab still holds from before — /api/auth/verify reads it
     * too and would bring that session back — and pick up the setup session.
     * Resolves to it, or null if it couldn't be read.
     */
    const startPasswordSetup = async () => {
        clearAuthToken();
        forgetSessionData();
        const setup = await readPasswordSetup();
        setUser(null);
        setPasswordSetup(setup);
        return setup;
    };

    const value: AuthContextValue = {
        user,
        loading,
        passwordSetup,
        authError: authFailure?.message || null,
        retryAuth: () => { setAuthFailure(null); checkAgain.current(); },
        startPasswordSetup,
        login,
        completeLogin,
        logout,
        checkAuth
    };

    return (
        <AuthContext.Provider value={value}>
            {children}
        </AuthContext.Provider>
    );
};
