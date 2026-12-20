import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { useCustomerOptions } from '../../api/customerOptions';
import { loadTypes, useVisitTypes } from '../../api/typeLists';
import { formatForDateInput } from '../../utils/dateUtils';
import { recentCustomers, recentKey } from '../../utils/customerQuickSearch';
import { rankBySound } from '../../utils/soundAlike';
import { spokenIsEmpty } from '../../utils/assistantVisit';
import type { SpokenType } from '../../utils/assistantVisit';
import type { CustomerOption } from '../../utils/customerOptions';
import { useLocationReading } from '../location';
import { buildHints, cachedWords, loadNearby, loadWords, postTurn, serverHearsAudio } from './assistantApi';
import { newVisitId } from '../../utils/visitForm';
import { actionsFor, firstNameOf, GREETED_KEY, greetingKind, nearbyCards } from './easyFlow';
import type { EasyActionId } from './easyFlow';
import { useEasyOutbox } from './useEasyOutbox';
import type { LocationReading } from '../../utils/visitLocation';
import type { TurnAudio } from '../../utils/assistantContract';
import {
  assistantReducer, canSave, formPrefill, initialState, isCancelWords, isSaveWords, saveValues, wantsMic
} from './assistantMachine';
import type { AssistantState, Candidate, EditableField, FormPrefill, RankLite } from './assistantMachine';
import { PAUSE_MS, pauseAfter } from './assistantFormat';
import { defaultSpeech } from './speechDriver';
import { isPhotoWords } from './visitPhotos';
import type { PhotoTarget, VisitPhoto } from './visitPhotos';
import { prepareFiles } from './photoFiles';
import type { ListeningHandle, SpeechDriver } from './speechDriver';

/**
 * Everything the assistant needs from the page that mounts it. The page owns the visit save (useVisitEditor's
 * `handleSaveVisit`), so the assistant never has a second way to write a visit: `saveVisit` is that same function and answers
 * whether it saved, with the id the visit was saved under.
 */
export type AssistantHost = {
  userId: string | null;
  /** The signed-in person's name, for Easy's greeting ("Hey Krish"). The first word is used. */
  userName?: string | null;
  /** false: no greeting, menu or nearby list; the first sentence is listened for straight away (the assistant before Easy). Default on. */
  easy?: boolean;
  saveVisit: (values: Record<string, unknown>) => Promise<{ ok: boolean; visitId: string; customerId: string; image?: string[] }>;
  /** Deletes the visit just saved (Undo) and takes it off the screen; true when it is gone. */
  undoVisit: (visitId: string, customerId: string) => Promise<boolean>;
  /** The ordinary Add visit form, opened with what was understood and the person's own words in Notes. */
  openForm: (prefill: FormPrefill) => void;
  /** "Add customer" when the search finds nobody; absent without Add customer. */
  addCustomer?: (name: string) => void;
  /** Uploads one photo or PDF (a data URL) the moment it is picked; the stored link, or null when it didn't land (it is then saved as the file). */
  uploadPhoto?: (data: string) => Promise<string | null>;
  /** Puts photos on the visit just saved (the whole list, stored links first); the list as stored, or null. Absent without edit rights. */
  addPhotos?: (visitId: string, customerId: string, image: string[]) => Promise<string[] | null>;
};

/** After the person stops talking for this long (with something said) the turn is sent; `pauseAfter` gives longer to someone who sounds mid-thought. */
export const SILENCE_MS = PAUSE_MS;
/** On the first open, how long to wait for the word list (it says whether to record) before listening anyway. */
export const WORDS_WAIT_MS = 1500;
/** How long the "Saved" bar stays once Undo is over. */
export const SAVED_LINGER_MS = 3000;
/** Where the rep's mute choice is kept on this phone (two-way voice). */
export const MUTE_KEY = 'assistant.muted';

const readMuted = (): boolean => { try { return window.localStorage.getItem(MUTE_KEY) === '1'; } catch { return false; } };
const writeMuted = (on: boolean) => { try { window.localStorage.setItem(MUTE_KEY, on ? '1' : '0'); } catch { /* kept for this visit only */ } };
const sameName = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

const denied = (code: unknown): boolean => /denied|not.?allowed|permission|authori[sz]/i.test(String(code ?? ''));
const toCandidate = (o: Pick<CustomerOption, 'value' | 'label' | 'city'> & Partial<Pick<CustomerOption, 'location' | 'salesRepName'>>): Candidate => {
  const note = [o.location, o.salesRepName ? `${o.salesRepName}’s customer` : ''].filter(Boolean).join(' · ');
  return { id: String(o.value), label: o.label, city: o.city || '', ...(note ? { note } : {}) };
};

const readGreeted = (userId: string | null): string | null => { try { return window.localStorage.getItem(GREETED_KEY(userId)); } catch { return null; } };
const writeGreeted = (userId: string | null, day: string) => { try { window.localStorage.setItem(GREETED_KEY(userId), day); } catch { /* greeted in full again next time */ } };
/** A stop's time on the rep's own clock ("2:10 PM"). */
const clockOf = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : d.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); };

const readRecent = (userId: string | null): string[] => {
  try {
    const ids = JSON.parse(window.localStorage.getItem(recentKey(userId)) || '[]');
    return Array.isArray(ids) ? ids.map(String) : [];
  } catch { return []; }
};

export function useAssistant(host: AssistantHost, speech: SpeechDriver = defaultSpeech, now: () => number = Date.now) {
  const [state, dispatch] = useReducer(assistantReducer, initialState);
  const stateRef = useRef<AssistantState>(state);
  stateRef.current = state;
  const hostRef = useRef(host);
  hostRef.current = host;

  const { options: customerOptions } = useCustomerOptions();
  const optionsRef = useRef(customerOptions);
  optionsRef.current = customerOptions;
  const visitTypes = useVisitTypes();
  // Kept the same array until the list itself changes (`types` is the shared store's), so the sheet is told only of a real change.
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `active` is worked out from `types` on every render
  const shownTypes = useMemo(() => visitTypes.active as SpokenType[], [visitTypes.types]);
  const typesRef = useRef(shownTypes);
  typesRef.current = shownTypes;
  const typesLoadedRef = useRef(visitTypes.loaded);
  typesLoadedRef.current = visitTypes.loaded;
  // The visit types reach the open sheet whenever they arrive or change: a first open can come before the list has loaded, and a
  // turn that found the type must not ask for it again because the phone's list was still empty (Krish's test, 2026-12-20).
  const sheetIsOpen = state.phase !== 'idle';
  useEffect(() => {
    if (sheetIsOpen) dispatch({ type: 'TYPES', types: shownTypes });
  }, [shownTypes, sheetIsOpen]);

  // The visit's location: looking from the moment the sheet opens until it closes (the confirm card shows it; Save waits for it).
  const sheetOpen = state.phase !== 'idle' && state.phase !== 'saved';
  const location = useLocationReading(sheetOpen);
  const locationRef = useRef(location);
  locationRef.current = location;

  // The nearby list, once per visit (a fresh open, or Log another): with the location when there is one, recent customers when there
  // isn't or the list can't be read. It loads behind the greeting, so the customer step never waits on it.
  const nearbyFor = useRef('');
  const locStatus = location.status;
  useEffect(() => {
    const s = stateRef.current;
    if (!s.easy || !s.visitId || s.phase === 'idle' || nearbyFor.current === s.visitId) return undefined;
    const reading = locationRef.current.reading;
    const recentCards = () => recentRef.current.map((c) => ({ ...c, note: 'Recent' }));
    if (locStatus === 'blocked') {
      nearbyFor.current = s.visitId;
      dispatch({ type: 'NEARBY', cards: recentCards(), rough: false });
      return undefined;
    }
    if (locStatus !== 'ready' && locStatus !== 'slow') return undefined;
    nearbyFor.current = s.visitId;
    const controller = new AbortController();
    const skip = lastSavedCustomerRef.current ? [lastSavedCustomerRef.current] : [];
    void loadNearby({ ...(reading ? { lat: reading.lat, lng: reading.lng, accuracy: reading.accuracyM } : {}), today: s.today, skip }, controller.signal).then((answer) => {
      if (controller.signal.aborted) return;
      const cards = answer && answer.customers.length ? nearbyCards(answer.customers, clockOf) : recentCards();
      dispatch({ type: 'NEARBY', cards, rough: Boolean(answer?.rough) });
    });
    return () => controller.abort();
  }, [state.visitId, state.phase === 'idle', locStatus]);

  // The voice level (0..1) for the logo's pulse. A ref, not state: it changes every few milliseconds and must not re-render.
  const levelRef = useRef(0);
  const handleRef = useRef<ListeningHandle | null>(null);
  const finishRef = useRef<() => void>(() => {});
  const recentNamesRef = useRef<string[]>([]);
  // Whether this phone's app build can record a turn (2026-12-19 on), and the recording of the turn being sent (used once, then dropped).
  const canRecordRef = useRef(false);
  const audioRef = useRef<TurnAudio | null>(null);
  // Shown on the listening screen: whether this turn's voice is being recorded for the server (the wording there depends on it).
  const [recordingNow, setRecordingNow] = useState(false);
  // Two-way voice: whether this phone's app can speak, whether the rep muted it, and which line is being said (0: none).
  const canSpeakRef = useRef(false);
  const [canSpeak, setCanSpeak] = useState(false);
  const [muted, setMuted] = useState(readMuted);
  const mutedRef = useRef(muted);
  mutedRef.current = muted;
  const [speakingId, setSpeakingId] = useState(0);
  const speaking = speakingId !== 0;
  const spokenRef = useRef(0);
  const saveRef = useRef<() => Promise<void>>(async () => {});
  // The last customers this rep opened on this device (Find a customer's list): chips when a name isn't caught, hints for the recognizer.
  const recent = useMemo<Candidate[]>(
    () => recentCustomers(customerOptions, readRecent(host.userId)).map(toCandidate),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-read when the list or the person changes; `state.phase` so a fresh open sees the latest opens
    [customerOptions, host.userId, state.phase === 'idle']
  );
  const recentRef = useRef(recent);
  recentRef.current = recent;

  // ── Easy: visits kept with no signal (useEasyOutbox), and the nearby list loaded while Easy says hello ─────────────────────────
  const outbox = useEasyOutbox(host.userId, now);
  const outboxRef = useRef(outbox);
  outboxRef.current = outbox;
  /** The reading a kept visit was said at: a checked visit is saved with it, not with where the rep is now. */
  const reviewReadingRef = useRef<LocationReading | null>(null);
  const lastSavedCustomerRef = useRef('');

  /** The names the recognizers are told to expect: the customers on Easy's list first, then the rep's recent ones. */
  const hintNames = () => [...stateRef.current.nearby.cards.map((c) => c.label), ...recentNamesRef.current];

  // ── Opening ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
  const open = useCallback(async () => {
    if (stateRef.current.phase !== 'idle') return;
    const availability = await speech.availability();
    canRecordRef.current = availability.canRecord === true;
    canSpeakRef.current = availability.canSpeak === true && typeof speech.speak === 'function';
    setCanSpeak(canSpeakRef.current);
    audioRef.current = null;
    recentNamesRef.current = recentCustomers(optionsRef.current, readRecent(hostRef.current.userId)).map((o) => o.label);
    // The word list also says whether the server hears recordings: on a first open (nothing cached) wait for it briefly, so the first
    // turn can be recorded too; after that the cached copy answers at once and is refreshed behind.
    // A list that failed to load (no signal when the page opened) is asked for again; it reaches the sheet when it lands.
    if (!typesLoadedRef.current) void loadTypes('visit');
    if (cachedWords()) void loadWords();
    else await Promise.race([loadWords(), new Promise((r) => setTimeout(r, WORDS_WAIT_MS))]);
    // Opening Easy is a moment to send what was kept with no signal (it may be back).
    void outboxRef.current.syncAll(true);
    const today = formatForDateInput(new Date());
    const userId = hostRef.current.userId;
    const greeting = greetingKind(readGreeted(userId), today);
    writeGreeted(userId, today);
    reviewReadingRef.current = null;
    lastSavedCustomerRef.current = '';
    dispatch({
      type: 'OPEN', today, types: typesRef.current, available: availability.available, permission: availability.permission, visitId: newVisitId(),
      // Logging a visit is the one action today: the button only shows to someone who may add a visit (VoiceAssistantButton).
      ...(hostRef.current.easy === false ? {} : {
        easy: { firstName: firstNameOf(hostRef.current.userName), greeting, actions: actionsFor(() => true), waiting: outboxRef.current.entries.length }
      })
    });
  }, [speech]);
  const close = useCallback(() => dispatch({ type: 'CANCEL' }), []);

  // ── The assistant's voice: each new line it adds to the conversation is said, unless muted or the phone can't ───────────────────────
  const lastAi = useMemo(() => [...state.log].reverse().find((l) => l.who === 'ai') ?? null, [state.log]);
  useEffect(() => {
    if (state.phase === 'idle') { spokenRef.current = 0; return; }
    if (!lastAi || lastAi.id <= spokenRef.current) return;
    spokenRef.current = lastAi.id;
    if (lastAi.silent || !canSpeakRef.current || mutedRef.current || !speech.speak) return;
    const id = lastAi.id;
    setSpeakingId(id);
    void speech.speak(lastAi.say).catch(() => false).finally(() => setSpeakingId((cur) => (cur === id ? 0 : cur)));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a new line (by id) is what is spoken; the phase only resets the count
  }, [lastAi?.id, state.phase === 'idle']);
  // Closing (or Cancel from anywhere) stops the voice at once.
  useEffect(() => {
    if (state.phase !== 'idle') return;
    setSpeakingId(0);
    void speech.stopSpeaking?.().catch(() => {});
  }, [state.phase, speech]);

  // Leaving the page (the sheet unmounts without closing) stops the voice too.
  useEffect(() => () => { void speech.stopSpeaking?.().catch(() => {}); }, [speech]);

  const stopVoice = useCallback(() => {
    setSpeakingId(0);
    void speech.stopSpeaking?.().catch(() => {});
  }, [speech]);
  const toggleMute = useCallback(() => {
    const next = !mutedRef.current;
    writeMuted(next);
    setMuted(next);
    if (next) stopVoice();
  }, [stopVoice]);

  const requestPermission = useCallback(async () => {
    const result = await speech.requestPermission();
    dispatch({ type: 'PERMISSION_RESULT', granted: result.granted });
  }, [speech]);

  // ── The microphone: open while the first sentence or a question is waiting for an answer ────────────────────────────────────────
  // Never while the assistant is speaking: the mic would hear it. A tap on the mic cuts the line off and listens.
  // A line about to be said counts as speaking already, so the mic never opens for the moment before the voice starts.
  const aboutToSpeak = Boolean(lastAi && !lastAi.silent && lastAi.id > spokenRef.current && canSpeak && !muted && state.phase !== 'idle');
  const micKey = wantsMic(state) && !speaking && !aboutToSpeak ? `${state.phase}:${state.asking ?? ''}:${state.retries}:${state.turns}:${state.listenSeq}` : '';
  useEffect(() => {
    if (!micKey) return undefined;
    let cancelled = false;
    let stopped = false;
    let handle: ListeningHandle | null = null;
    let recording = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe: Array<() => void> = [];

    finishRef.current = () => {
      if (cancelled || stopped) return;
      stopped = true;
      clearTimeout(timer);
      void (async () => {
        let heard = '';
        let audio: TurnAudio | null = null;
        try {
          const answer = handle ? await handle.stop() : null;
          heard = answer?.text ?? '';
          audio = recording ? answer?.audio ?? null : null;
        } catch { /* use the live words */ }
        if (cancelled) return;
        const text = String(heard || stateRef.current.partial || '').trim();
        // "Add a photo": the iPhone needs a tap to open the camera, so the assistant points at the button (no server turn).
        if (text && isPhotoWords(text)) { dispatch({ type: 'PHOTO_WORDS', text }); return; }
        // Easy's customer list: "the second one", "the one in Kent", or a name, ranked here against every customer the rep has.
        if (stateRef.current.phase === 'customers') {
          const ranked = text ? rankBySound(optionsRef.current, text) : { verdict: 'none' as const, candidates: [] };
          dispatch({ type: 'CUSTOMER_HEARD', text, rank: { verdict: ranked.verdict, candidates: ranked.candidates.map((m) => toCandidate(m.option)) } });
          return;
        }
        // At the read-back a plain "yes, save it" saves and "cancel" closes, decided here by code; anything else is a correction.
        if (stateRef.current.phase === 'confirm' && text) {
          if (isSaveWords(text)) {
            dispatch({ type: 'HEARD', text });
            const loc = locationRef.current;
            if (loc.status === 'ready' && loc.reading) void saveRef.current();
            else dispatch({ type: 'SAY', line: 'wait-location' });
            return;
          }
          if (isCancelWords(text)) { dispatch({ type: 'CANCEL' }); return; }
        }
        // The recording goes with this turn only (and only when the phone heard something: "nothing heard" stays a retry).
        audioRef.current = text ? audio : null;
        dispatch({ type: 'DONE', text });
      })();
    };

    void (async () => {
      try {
        audioRef.current = null;
        // Record the turn only when the server hears recordings (it has OPENAI_API_KEY) and this app build can make one.
        recording = canRecordRef.current && serverHearsAudio();
        setRecordingNow(recording);
        const opened = await speech.listen({ hints: buildHints(cachedWords(), hintNames()), ...(recording ? { record: true } : {}) });
        if (cancelled) { void opened.abort().catch(() => {}); return; }
        handle = opened;
        handleRef.current = opened;
        unsubscribe.push(
          opened.onPartial((text) => {
            if (cancelled || stopped) return;
            dispatch({ type: 'PARTIAL', text });
            clearTimeout(timer);
            // The person went quiet after saying something: that's the end of the sentence.
            if (text.trim()) timer = setTimeout(() => finishRef.current(), pauseAfter(text));
          }),
          opened.onLevel((level) => { levelRef.current = Math.max(0, Math.min(1, level)); }),
          opened.onError((e) => {
            if (cancelled || stopped) return;
            const isDenied = denied(e?.code) || denied(e?.message);
            // 'ended' / 'auto-stopped' mean the phone stopped listening BY ITSELF: the words heard so far are still there (stop() has them), so
            // they are the answer — never "didn't catch that". Any other error after words were heard keeps those words too.
            if (!isDenied && (e?.code === 'ended' || e?.code === 'auto-stopped' || stateRef.current.partial.trim())) { finishRef.current(); return; }
            dispatch({ type: 'MIC_FAILED', denied: isDenied, code: String(e?.code ?? '') });
          })
        );
        dispatch({ type: 'MIC', on: true });
      } catch (error) {
        if (!cancelled) dispatch({ type: 'MIC_FAILED', denied: denied((error as { code?: unknown })?.code) || denied((error as Error)?.message), code: String((error as { code?: unknown })?.code ?? (error as Error)?.message ?? 'start-failed').slice(0, 60) });
      }
    })();

    return () => {
      cancelled = true;
      clearTimeout(timer);
      unsubscribe.forEach((off) => off());
      levelRef.current = 0;
      if (handleRef.current === handle) handleRef.current = null;
      if (handle && !stopped) void handle.abort().catch(() => {});
    };
  }, [micKey, speech]);

  const doneTalking = useCallback(() => finishRef.current(), []);

  // ── The turn: the words go to the server, the answer comes back as a draft ───────────────────────────────────────────────────────
  const turnRef = useRef(0);
  const thinkingTurn = state.phase === 'thinking' ? state.turns : 0;
  useEffect(() => {
    if (!thinkingTurn) return undefined;
    const id = ++turnRef.current;
    const controller = new AbortController();
    const s = stateRef.current;
    const sendDraft = !(spokenIsEmpty(s.draft) && !s.asking);
    // A recording made for this turn goes with it, with the names to expect; a typed turn has none.
    const audio = audioRef.current;
    audioRef.current = null;
    const withAudio = audio ? { audio, hints: buildHints(cachedWords(), hintNames()) } : {};
    void postTurn({ text: s.heard, today: s.today, ...(sendDraft ? { draft: s.draft } : {}), asking: s.asking, ...withAudio }, controller.signal).then((result) => {
      if (turnRef.current !== id || controller.signal.aborted) return;
      if (!result.ok) { dispatch({ type: 'TURN_FAILED', why: result.reason, ...(result.heard ? { heard: result.heard } : {}) }); return; }
      // Code picks the customer: the spoken name is ranked against the shared list, by sound as well as spelling.
      let rank: RankLite | null = null;
      // A correction that names a different customer is ranked again; otherwise the customer already picked stays.
      const renamed = s.asking === 'change' && !sameName(result.draft.customerQuery, s.draft.customerQuery);
      if ((!stateRef.current.customer || renamed) && result.draft.customerQuery) {
        const ranked = rankBySound(optionsRef.current, result.draft.customerQuery, result.draft.cityHint);
        rank = { verdict: ranked.verdict, candidates: ranked.candidates.map((m) => toCandidate(m.option)) };
      }
      dispatch({ type: 'TURN_OK', draft: result.draft, rank, ...(result.heard ? { heard: result.heard } : {}) });
    });
    return () => { controller.abort(); turnRef.current += 1; };
  }, [thinkingTurn]);

  // ── Photos (visitPhotos.ts): picked from the Add photos sheet, uploaded at once, saved with the visit or added after ───────────
  const photoJobs = useRef(new Set<Promise<unknown>>());
  const track = (job: Promise<unknown>) => { photoJobs.current.add(job); void job.finally(() => photoJobs.current.delete(job)); return job; };
  const waitForPhotos = useCallback(async () => {
    while (photoJobs.current.size) await Promise.allSettled([...photoJobs.current]);
  }, []);
  const upload = useCallback(async (data: string): Promise<string | null> => {
    try { return (await hostRef.current.uploadPhoto?.(data)) || null; } catch { return null; }
  }, []);

  // ── Saving, and the ten seconds to undo it ───────────────────────────────────────────────────────────────────────────────────────
  const save = useCallback(async () => {
    const s = stateRef.current;
    // A visit kept with no signal is saved with where it was said.
    const kept = s.reviewing ? reviewReadingRef.current : null;
    const loc = kept ? { status: 'ready' as const, reading: kept } : locationRef.current;
    if (!canSave(s, loc.status === 'ready' && Boolean(loc.reading))) return;
    dispatch({ type: 'SAVE', ready: true });
    // Photos still being made smaller or going up finish first (one that fails is saved as the file itself), so none is lost.
    await waitForPhotos();
    const values = saveValues(stateRef.current, loc.reading);
    try {
      const result = await hostRef.current.saveVisit(values);
      if (result.ok) {
        // A checked visit is out of the outbox only once it is saved (its own id: a repeat answers "already saved").
        if (stateRef.current.reviewing) outboxRef.current.remove(stateRef.current.visitId);
        lastSavedCustomerRef.current = result.customerId;
      }
      dispatch(result.ok
        ? { type: 'SAVE_OK', visitId: result.visitId, customerId: result.customerId, now: now(), ...(result.image ? { image: result.image } : {}) }
        : { type: 'SAVE_FAILED' });
    } catch {
      dispatch({ type: 'SAVE_FAILED' });
    }
  }, [now]);
  saveRef.current = save;

  const openPhotos = useCallback((target: PhotoTarget) => {
    const s = stateRef.current;
    // Words said so far are sent first, so opening the camera never loses them.
    if (s.mic === 'on' && s.partial.trim()) finishRef.current();
    stopVoice();
    dispatch({ type: 'PHOTOS_OPEN', target });
  }, [stopVoice]);
  const closePhotos = useCallback(() => dispatch({ type: 'PHOTOS_CLOSE' }), []);

  const addFiles = useCallback((files: File[]) => {
    const target = stateRef.current.picking;
    dispatch({ type: 'PHOTOS_CLOSE' });
    if (!files.length || !target) return;
    if (target === 'visit') {
      void track((async () => {
        const { photos, refused } = await prepareFiles(files);
        dispatch({ type: 'PHOTOS_ADD', photos, ...(refused ? { refused } : {}) });
        await Promise.all(photos.map((p: VisitPhoto) => track(upload(p.data).then((url) => dispatch({ type: 'PHOTO_READY', id: p.id, url })))));
      })());
      return;
    }
    // After saving: each goes up, then the visit's list is saved with them on the end.
    const saved = stateRef.current.saved;
    const addPhotos = hostRef.current.addPhotos;
    if (!saved || !addPhotos) return;
    void (async () => {
      dispatch({ type: 'AFTER_PHOTOS', stage: 'start', count: files.length });
      const { photos, refused } = await prepareFiles(files);
      // Files a visit doesn't take come off the count, with the reason under the bar.
      if (photos.length < files.length) dispatch({ type: 'AFTER_PHOTOS', stage: 'trim', by: files.length - photos.length, refused });
      if (!photos.length) return;
      const values = await Promise.all(photos.map(async (p) => (await upload(p.data)) || p.data));
      const before = stateRef.current.saved?.image ?? saved.image;
      let stored: string[] | null = null;
      try { stored = await addPhotos(saved.visitId, saved.customerId, [...before, ...values]); } catch { stored = null; }
      dispatch(stored ? { type: 'AFTER_PHOTOS', stage: 'done', count: photos.length, image: stored } : { type: 'AFTER_PHOTOS', stage: 'failed' });
    })();
  }, [upload]);

  /** The big mic button: cut the assistant off and listen, send what was said, or open a resting mic. */
  const micTap = useCallback(() => {
    if (speaking) { stopVoice(); return; }
    const s = stateRef.current;
    if (s.mic === 'on') { finishRef.current(); return; }
    if (s.micPaused) dispatch({ type: 'MIC_RESUME' });
  }, [speaking, stopVoice]);

  const undo = useCallback(async () => {
    const saved = stateRef.current.saved;
    if (!saved || stateRef.current.undo !== 'ready') return;
    dispatch({ type: 'UNDO' });
    let ok = false;
    try { ok = await hostRef.current.undoVisit(saved.visitId, saved.customerId); } catch { ok = false; }
    dispatch({ type: ok ? 'UNDO_OK' : 'UNDO_FAILED' });
  }, []);

  const busyAfter = state.picking === 'saved' || state.afterPhotos.adding > 0;
  const savedKey = state.phase === 'saved' ? `${state.saved?.visitId}:${state.undo}:${busyAfter}:${state.afterPhotos.added}:${state.afterPhotos.failed}` : '';
  useEffect(() => {
    if (state.phase !== 'saved' || !state.saved) return undefined;
    // Photos being added after saving keep the bar up; it lingers again once they're on.
    if (busyAfter) return undefined;
    if (state.undo === 'ready') {
      const timer = setTimeout(() => dispatch({ type: 'UNDO_EXPIRED' }), Math.max(0, state.saved.undoUntil - now()));
      return () => clearTimeout(timer);
    }
    if (state.undo === 'expired' || state.undo === 'failed') {
      const timer = setTimeout(() => dispatch({ type: 'CANCEL' }), state.undo === 'failed' ? 2 * SAVED_LINGER_MS : SAVED_LINGER_MS);
      return () => clearTimeout(timer);
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- savedKey names exactly what the timers depend on
  }, [savedKey]);

  // ── No signal: the words go in the outbox (text only), with what was already picked and where it was said ─────────────────────
  useEffect(() => {
    if (state.phase !== 'kept') return;
    const s = stateRef.current;
    const ok = outboxRef.current.keep({
      id: s.visitId || newVisitId(), userId: hostRef.current.userId || '', createdAt: now(), day: s.today, said: s.said,
      customer: s.customer ? { id: s.customer.id, label: s.customer.label, city: s.customer.city } : null,
      typeName: s.draft.visitType, draft: s.draft, reading: locationRef.current.reading, state: 'waiting', attempts: 0, nextTryAt: 0, leaseUntil: 0
    });
    // The outbox is full (or this phone won't store it): the ordinary form opens with the words instead, so nothing is lost.
    if (!ok) { hostRef.current.openForm(formPrefill(s)); dispatch({ type: 'CANCEL' }); }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once, on arriving at 'kept'
  }, [state.phase === 'kept']);

  const reviewWaiting = useCallback(() => {
    const entry = outboxRef.current.ready[0];
    if (!entry || !entry.draft) return;
    reviewReadingRef.current = entry.reading;
    const customer = entry.customer ? { id: entry.customer.id, label: entry.customer.label, city: entry.customer.city } : null;
    dispatch({ type: 'REVIEW', visit: { id: entry.id, customer, draft: { ...entry.draft, visitType: entry.typeName || entry.draft.visitType }, said: entry.said, day: entry.day } });
  }, []);

  // ── The ladder's last rung: the ordinary form, with the words ────────────────────────────────────────────────────────────────────
  const openForm = useCallback(() => {
    hostRef.current.openForm(formPrefill(stateRef.current));
    dispatch({ type: 'CANCEL' });
  }, []);
  const addCustomer = useCallback((name: string) => {
    hostRef.current.addCustomer?.(name);
    dispatch({ type: 'CANCEL' });
  }, []);

  return {
    state,
    location,
    /** Save may go ahead on location grounds: a reading now, or (checking a kept visit) the one it was said at. */
    locationReady: (state.reviewing && Boolean(reviewReadingRef.current)) || (location.status === 'ready' && Boolean(location.reading)),
    levelRef,
    types: shownTypes,
    typesLoaded: visitTypes.loaded,
    customerOptions,
    recent,
    recording: recordingNow,
    canSpeak,
    muted,
    speaking,
    toggleMute,
    micTap,
    restMic: useCallback(() => dispatch({ type: 'MIC_REST' }), []),
    canAddCustomer: Boolean(host.addCustomer),
    canAddPhotosAfter: Boolean(host.addPhotos),
    openPhotos, closePhotos, addFiles,
    removePhoto: useCallback((id: string) => dispatch({ type: 'PHOTO_REMOVE', id }), []),
    open, close, requestPermission, doneTalking, save, undo, openForm, addCustomer,
    typeInstead: useCallback(() => dispatch({ type: 'TYPE_INSTEAD' }), []),
    submitTyped: useCallback((text: string) => { audioRef.current = null; dispatch({ type: 'SUBMIT_TYPED', text }); }, []),
    back: useCallback(() => dispatch({ type: 'BACK' }), []),
    openSearch: useCallback(() => dispatch({ type: 'OPEN_SEARCH' }), []),
    pickCustomer: useCallback((customer: Candidate) => dispatch({ type: 'PICK_CUSTOMER', customer }), []),
    pickType: useCallback((name: string) => dispatch({ type: 'PICK_TYPE', name }), []),
    edit: useCallback((field: EditableField, value: string) => dispatch({ type: 'EDIT', field, value }), []),
    skip: useCallback(() => dispatch({ type: 'SKIP' }), []),
    retry: useCallback(() => dispatch({ type: 'RETRY' }), []),
    addAnother: useCallback(() => { reviewReadingRef.current = null; dispatch({ type: 'ADD_ANOTHER', today: formatForDateInput(new Date()), visitId: newVisitId() }); }, []),
    pickAction: useCallback((id: EasyActionId) => dispatch({ type: 'PICK_ACTION', id }), []),
    reviewWaiting,
    waitingReady: outbox.ready.length
  };
}

export type Assistant = ReturnType<typeof useAssistant>;
