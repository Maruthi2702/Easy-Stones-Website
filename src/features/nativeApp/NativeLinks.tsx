import { useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Capacitor } from '@capacitor/core';
import { App as CapApp } from '@capacitor/app';
import { linkAction } from '../../utils/appLinks';
import { requestSalesTab } from '../../utils/salesTabEvent';

/** The link that launched the app, once handled — a page reload in the same launch must not go there again. */
export const LAUNCH_LINK_KEY = 'es:launch-link-handled';

/**
 * Universal links in the iOS app: a tapped link to the site (an invite email, a supplier link, a receipt reminder's button)
 * opens the app and goes to that page. Which links are ours is `APP_LINK_PATHS`, the same list the server publishes to Apple.
 * Two cases the first version missed (2026-12-10): a link that LAUNCHED the app (`getLaunchUrl` — the phone app's listener
 * only hears links that arrive while it runs), and a Sales page already open, which reads `?tab=` only when it loads, so it
 * is asked to show the page too (`requestSalesTab`, as a tapped push does). Draws nothing, and does nothing in a browser.
 */
export default function NativeLinks() {
  const navigate = useNavigate();
  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    const open = (url: string) => {
      const action = linkAction(url, [window.location.host]);
      if (!action) return;
      try { sessionStorage.setItem(LAUNCH_LINK_KEY, url); } catch { /* private mode: the worst case is one repeat */ }
      navigate(action.path);
      if (action.tab) requestSalesTab(action.tab);
    };
    const handle = CapApp.addListener('appUrlOpen', ({ url }) => open(url));
    void Promise.resolve(CapApp.getLaunchUrl?.()).then((launch) => {
      const url = launch?.url;
      if (!url) return;
      let handled = '';
      try { handled = sessionStorage.getItem(LAUNCH_LINK_KEY) || ''; } catch { /* as above */ }
      if (handled !== url) open(url);
    }).catch(() => undefined);
    return () => { void handle.then(h => h.remove()); };
  }, [navigate]);
  return null;
}
