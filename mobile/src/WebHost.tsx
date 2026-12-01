import { useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Linking, Platform, StyleSheet, useColorScheme } from 'react-native';
import { WebView } from 'react-native-webview';
import type { WebViewNavigation } from 'react-native-webview';
import { HOME_PATH, SERVER_HOST, SERVER_URL } from './config';
import { shimFor } from './host/protocol';
import { GEOLOCATION_SHIM } from './host/geolocationShim';
import HostRouter from './host/router';
import { PLUGINS } from './host/plugins';
import { keyboardSafeProps } from './host/webViewSettings';

/**
 * The site keeps its theme in `checkin_theme` (useSalesTheme.ts). In the app: a theme the person picked with the toggle is kept
 * (`es_theme_user`); until they pick one it is the phone's, now and whenever the phone switches. Our own write is told apart from
 * the toggle's by `__esSetting`. App only: the website is unchanged.
 */
const themeScript = (scheme: 'light' | 'dark') => `(function(){try{
var K='es_theme_user',s=localStorage;
if(!window.__esTheme){window.__esTheme=1;window.addEventListener('checkin_theme_changed',function(){
  if(window.__esSetting)return;var t=s.getItem('checkin_theme');if(t==='dark'||t==='light')s.setItem(K,t);});}
var t=s.getItem(K)||'${scheme}';
if(s.getItem('checkin_theme')!==t){window.__esSetting=1;try{s.setItem('checkin_theme',t);window.dispatchEvent(new Event('checkin_theme_changed'));}finally{window.__esSetting=0;}}
}catch(e){}})();true;`;

/** What the page answers when the app asks "are you there?" after a long time in the background (see the resume check below). */
const ALIVE = '{"t":"alive"}';
const ASK_ALIVE = `window.ReactNativeWebView.postMessage('${ALIVE}');true;`;
/** Away at least this long before the page is asked; shorter and iOS has not had a reason to kill it. */
const LONG_BACKGROUND_MS = 60_000;
/** How long a page may take to answer before it counts as dead. */
const ALIVE_WAIT_MS = 4_000;

const LOGIN_PATHS = new Set(['/login', '/login/', '/admin/login']);
const hostOf = (url: string) => { try { return new URL(url).host; } catch { return ''; } };
const pathOf = (url: string) => { try { return new URL(url).pathname.toLowerCase(); } catch { return ''; } };

/**
 * The website, in a WebView, with the phone's plugins answered over the bridge (host/protocol.ts). Signing out in the site, or an
 * expired session, lands it on /login: that hands control back to the native sign-in screen (`onSignedOut`), as the iPhone app did.
 */
export default function WebHost({ onSignedOut }: { onSignedOut: () => void }) {
  const ref = useRef<WebView<unknown>>(null);
  const router = useMemo(() => new HostRouter(PLUGINS, (script) => ref.current?.injectJavaScript(script)), []);
  const shim = useMemo(() => shimFor(Platform.OS === 'android' ? 'android' : 'ios', PLUGINS), []);

  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light';
  useEffect(() => { ref.current?.injectJavaScript(themeScript(scheme)); }, [scheme]);   // the phone switches (sunset, Control Centre)

  // iOS kills the web view's process when the app has been in the background a while (memory), leaving a black screen that never
  // recovers on its own. A reload doesn't help (the view has no URL any more), so a new key makes React Native build a fresh
  // web view, which loads the site again; the person comes back to /sales, signed in by the saved cookies.
  const [generation, setGeneration] = useState(0);
  const restart = () => { router.reset(); setGeneration((g) => g + 1); };

  // Backstop for a process that died without telling us: when the app comes back after a long absence, ask the page to answer.
  // No answer in a few seconds = start a fresh web view. A short absence never asks, so a form someone is typing is not thrown away.
  const leftAt = useRef<number | null>(null);
  const answered = useRef(false);
  useEffect(() => {
    let wait: ReturnType<typeof setTimeout> | undefined;
    const sub = AppState.addEventListener('change', (state) => {
      if (state !== 'active') { if (leftAt.current === null) leftAt.current = Date.now(); return; }
      const away = leftAt.current === null ? 0 : Date.now() - leftAt.current;
      leftAt.current = null;
      if (away < LONG_BACKGROUND_MS) return;
      answered.current = false;
      ref.current?.injectJavaScript(ASK_ALIVE);
      clearTimeout(wait);
      wait = setTimeout(() => { if (!answered.current) restart(); }, ALIVE_WAIT_MS);
    });
    return () => { sub.remove(); clearTimeout(wait); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onNavigation = (nav: WebViewNavigation) => {
    if (hostOf(nav.url) === SERVER_HOST && LOGIN_PATHS.has(pathOf(nav.url))) onSignedOut();
  };

  return (
    <WebView<unknown>
      key={generation}
      ref={ref}
      style={styles.web}
      source={{ uri: `${SERVER_URL}${HOME_PATH}` }}
      injectedJavaScriptBeforeContentLoaded={`${themeScript(scheme)}${shim}${GEOLOCATION_SHIM}`}
      onMessage={(e) => { if (e.nativeEvent.data === ALIVE) { answered.current = true; return; } void router.handle(e.nativeEvent.data); }}
      onContentProcessDidTerminate={restart}                  // iOS killed the page's process (it was in the background a while)
      onRenderProcessGone={restart}                           // the same on Android
      onLoadStart={() => router.reset()}
      onNavigationStateChange={onNavigation}
      onShouldStartLoadWithRequest={(req) => {
        if (req.url === 'about:blank' || hostOf(req.url) === SERVER_HOST || req.url.startsWith('blob:') || req.url.startsWith('data:')) return true;
        void Linking.openURL(req.url);                       // anything else opens in the browser, like the Capacitor app
        return false;
      }}
      originWhitelist={['https://*', 'http://localhost*', 'about:*', 'blob:*', 'data:*']}
      javaScriptEnabled
      domStorageEnabled
      sharedCookiesEnabled
      thirdPartyCookiesEnabled
      allowsInlineMediaPlayback
      hideKeyboardAccessoryView                              // iOS's ⌃ ⌄ ✓ bar over the keyboard (the Capacitor app hid it too)
      mediaCapturePermissionGrantType="grant"
      setSupportMultipleWindows={false}
      bounces={false}
      {...keyboardSafeProps(Platform.OS)}                     // the web view must never scroll for the keyboard — see webViewSettings.ts
      overScrollMode="never"
      allowsBackForwardNavigationGestures
      webviewDebuggingEnabled={false}
    />
  );
}

const styles = StyleSheet.create({ web: { flex: 1, backgroundColor: '#000000' } });
