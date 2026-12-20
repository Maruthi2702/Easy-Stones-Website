// @vitest-environment jsdom
// Easy end to end on the screen (2026-12-20), with a fake recognizer, a fake server and the real hook, machine and outbox: the greeting by
// name, the nearby list (and recent customers when there is no location or no answer), a type said, the story, the save under the visit's
// own id, no signal keeping the words as text, the outbox filling the card once the signal is back, and checking and saving it once.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
// A busy machine (the whole suite, coverage) can take more than the default second to draw a step: wait up to five.
configure({ asyncUtilTimeout: 5000 });
import { stubGeolocation } from '../location/testing/geolocation';
import type { SpeechDriver } from './speechDriver';

const authFetch = vi.fn();
vi.mock('../../api/authFetch', () => ({ authFetch: (...args: unknown[]) => authFetch(...args) }));
// jsdom draws no pictures: a picked file becomes a photo as it is, without being made smaller.
vi.mock('./photoFiles', async () => {
  const { fileCheck } = await import('./visitPhotos');
  let n = 0;
  return {
    prepareFiles: async (files: File[]) => {
      const photos = []; let refused = '';
      for (const f of files) {
        const c = fileCheck(f);
        if ('refused' in c) { refused = refused || c.refused; continue; }
        photos.push({ id: `ph${(n += 1)}`, name: f.name, kind: c.kind, data: `data:${f.type};base64,${f.name}`, url: null, status: 'uploading' });
      }
      return { photos, refused };
    }
  };
});

const { default: VoiceAssistant } = await import('./VoiceAssistant');
const { default: VoiceChip } = await import('./VoiceChip');
const { clearCustomers } = await import('../../api/customerOptions');
const { clearTypeLists } = await import('../../api/typeLists');
const { resetWordsCache } = await import('./assistantApi');
const { SILENCE_MS } = await import('./useAssistant');

const reply = (status: number, body: unknown) => ({ ok: status >= 200 && status < 300, status, json: async () => body });
const CUSTOMERS = [
  { _id: 'c1', company: 'Smith Granite', city: 'Kent' },
  { _id: 'c2', company: 'Smith Granite', city: 'Tacoma' },
  { _id: 'c3', company: 'Cascade Fabrication', city: 'Seattle' }
];
const TYPES = [
  { _id: 't1', name: 'Unscheduled in Person Sales Call', label: 'Unscheduled sales call', order: 1, active: true, system: true, fields: { notes: true, outcome: true, followUp: 'optional' } },
  { _id: 't2', name: 'Scheduled in Person Sales Meeting', label: 'Scheduled sales meeting', order: 2, active: true, system: true, fields: { notes: true, outcome: true, followUp: 'optional' } },
  { _id: 't3', name: 'Resource Placement', label: 'Resource placement', order: 3, active: true, system: true, fields: { notes: true, outcome: false, followUp: 'none' } }
];
const DRAFT = { customerQuery: '', cityHint: '', visitType: '', visitDate: '', notes: '', outcome: '', followUp: '', followUpDate: '' };

let turnReply: (body: Record<string, unknown>) => unknown;
const turns: Record<string, unknown>[] = [];
const nearbyAsked: string[] = [];
const NEAR = [
  { id: 'c3', label: 'Cascade Fabrication', city: 'Seattle', miles: 0, stoppedAt: '2026-12-20T20:10:00Z' },
  { id: 'c1', label: 'Smith Granite', city: 'Kent', miles: 1.2 }
];
let nearbyReply: (url: string) => unknown = () => reply(200, { customers: NEAR, rough: false, tracked: true });

beforeEach(() => {
  authFetch.mockReset();
  turns.length = 0;
  nearbyAsked.length = 0;
  nearbyReply = () => reply(200, { customers: NEAR, rough: false, tracked: true });
  turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Cascade Fabrication', visitType: TYPES[0].name, notes: 'Dropped samples', outcome: 'Wants a quote' } });
  authFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
    const u = String(url);
    if (u.includes('/api/customers/dropdown')) return reply(200, CUSTOMERS);
    if (u.includes('/api/visit-types')) return reply(200, { types: TYPES });
    if (u.includes('/api/assistant/words')) return reply(200, { version: 'v1', hints: ['Calacatta Gold'] });
    if (u.includes('/api/assistant/turn')) { const body = JSON.parse(init?.body || '{}'); turns.push(body); return turnReply(body); }
    if (u.includes('/api/assistant/nearby')) { nearbyAsked.push(u); return nearbyReply(u); }
    return reply(404, {});
  });
  clearCustomers(); clearTypeLists(); resetWordsCache();
  window.localStorage.clear();
  stubGeolocation();
});
afterEach(() => { cleanup(); document.body.removeAttribute('style'); });

/** A recognizer you can drive: say words, stop it, break it. */
function fakeSpeech(over: { available?: boolean; permission?: 'granted' | 'denied' | 'undetermined'; listenError?: Error; canSpeak?: boolean } = {}) {
  // The phone's voice (two-way voice): each line waits until the test ends it, like a real line being said.
  const lines: { text: string; end: (done: boolean) => void }[] = [];
  const speak = vi.fn((text: string) => new Promise<boolean>((resolve) => { lines.push({ text, end: resolve }); }));
  const stopSpeaking = vi.fn(async () => { lines.splice(0).forEach((l) => l.end(false)); });
  const partial: Array<(t: string) => void> = [];
  const level: Array<(n: number) => void> = [];
  const error: Array<(e: { code: string; message: string }) => void> = [];
  let said = '';
  const abort = vi.fn(async () => {});
  const listen = vi.fn(async (_options: { hints: string[] }) => {
    if (over.listenError) throw over.listenError;
    said = '';
    return {
      stop: async () => ({ text: said }),
      abort,
      onPartial: (cb: (t: string) => void) => { partial.push(cb); return () => { partial.splice(partial.indexOf(cb), 1); }; },
      onLevel: (cb: (n: number) => void) => { level.push(cb); return () => { level.splice(level.indexOf(cb), 1); }; },
      onError: (cb: (e: { code: string; message: string }) => void) => { error.push(cb); return () => { error.splice(error.indexOf(cb), 1); }; }
    };
  });
  const requestPermission = vi.fn(async () => ({ granted: true, canAskAgain: false }));
  const driver: SpeechDriver = {
    availability: async () => ({ available: over.available ?? true, onDevice: true, permission: over.permission ?? 'granted', ...(over.canSpeak ? { canSpeak: true } : {}) }),
    requestPermission,
    listen,
    ...(over.canSpeak ? { speak, stopSpeaking } : {})
  };
  return {
    driver, listen, abort, requestPermission, speak, stopSpeaking,
    /** Ends every line being said, as if the phone finished saying it. */
    finishSpeaking: async () => { await act(async () => { lines.splice(0).forEach((l) => l.end(true)); }); },
    say: (text: string) => { said = text; act(() => partial.forEach((cb) => cb(text))); },
    level: (n: number) => act(() => level.forEach((cb) => cb(n))),
    fail: (code: string) => act(() => error.forEach((cb) => cb({ code, message: code })))
  };
}

const makeHost = () => ({
  userId: 'u1',
  userName: 'Krish Patel',
  saveVisit: vi.fn(async (_values: Record<string, unknown>) => ({ ok: true, visitId: 'v-new', customerId: 'c3' })),
  undoVisit: vi.fn(async (_visitId: string, _customerId: string) => true),
  openForm: vi.fn(),
  addCustomer: vi.fn(),
  uploadPhoto: vi.fn(async (data: string): Promise<string | null> => `https://cdn.example/${data.split(',')[1]}`),
  addPhotos: vi.fn(async (_visitId: string, _customerId: string, image: string[]) => image.map((i) => (i.startsWith('data:') ? `https://cdn.example/${i.split(',')[1]}` : i)))
});

async function mount(speech = fakeSpeech(), host = makeHost(), enabled = true) {
  const view = render(<VoiceAssistant enabled={enabled} placement="plus" host={host} speech={speech.driver} />);
  return { speech, host, view };
}
const openSheet = async () => {
  fireEvent.click(await screen.findByRole('button', { name: /Talk to Easy/ }));
  return screen.findByRole('dialog');
};
const sayAndFinish = async (speech: ReturnType<typeof fakeSpeech>, text: string) => {
  await waitFor(() => expect(speech.listen).toHaveBeenCalled());
  speech.say(text);
  fireEvent.click(await screen.findByRole('button', { name: /Done talking/ }));
};


const { readOutbox, writeOutbox } = await import('./easyOutbox');
const talk = async (speech: ReturnType<typeof fakeSpeech>, text: string, nth: number) => {
  await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(nth));
  speech.say(text);
  fireEvent.click(await screen.findByRole('button', { name: /Done talking/ }));
};
const STORY_DRAFT = { ...DRAFT, customerQuery: 'Smith Granite', visitType: TYPES[1].name, notes: 'Talked about the 2027 program', outcome: 'New opportunity', followUp: 'Call Jeff', followUpDate: '2026-12-28' };

describe('Easy, start to finish', () => {
  it('greets by name, lists nearby customers with the unlogged stop first, and saves the story under the visit\'s own id', async () => {
    turnReply = () => reply(200, { ok: true, draft: STORY_DRAFT });
    const { speech, host } = await mount();
    await openSheet();
    expect(await screen.findByRole('heading', { name: 'Hey Krish, how’s your day going?' })).toBeTruthy();
    await talk(speech, 'doing well', 1);
    expect(await screen.findByRole('heading', { name: 'Do you want to log a visit today?' })).toBeTruthy();
    await talk(speech, 'yes', 2);
    // The nearby list was read while Easy said hello: the stop first, with when; the near one with how far.
    expect(await screen.findByText(/Stopped here at .*not logged/)).toBeTruthy();
    expect(screen.getByText('1.2 miles')).toBeTruthy();
    expect(nearbyAsked[0]).toMatch(/lat=47\.6062&lng=-122\.3321/);
    await talk(speech, 'number two', 3);
    expect(await screen.findByRole('heading', { name: 'What kind of visit do you want to log today?' })).toBeTruthy();
    await talk(speech, 'a scheduled sales meeting', 4);
    expect(await screen.findByRole('heading', { name: 'Go ahead, tell me how it went.' })).toBeTruthy();
    expect(turns).toHaveLength(0); // greeting, menu, customer and type needed no AI
    await talk(speech, 'met Jeff about the 2027 program, new opportunity, I will call him next week', 5);
    await waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]).toMatchObject({ asking: 'story', draft: expect.objectContaining({ visitType: TYPES[1].name }) });
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Save visit' }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(host.saveVisit).toHaveBeenCalledTimes(1));
    const values = host.saveVisit.mock.calls[0][0];
    expect(values).toMatchObject({ customerId: 'c1', purpose: TYPES[1].name, byVoice: true });
    expect(String(values._id)).toMatch(/^[0-9a-f]{24}$/);
    expect(await screen.findByRole('button', { name: 'Log another nearby' })).toBeTruthy();
  });

  it('greets briefly on the second open of the day', async () => {
    const { speech } = await mount();
    await openSheet();
    expect(await screen.findByRole('heading', { name: 'Hey Krish, how’s your day going?' })).toBeTruthy();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await openSheet();
    expect(await screen.findByRole('heading', { name: 'Hi Krish, what’s next?' })).toBeTruthy();
  });

  it('offers the rep\'s recent customers when the nearby list can\'t be read', async () => {
    nearbyReply = () => reply(500, {});
    window.localStorage.setItem('dashboardCustomerSearch.recent.u1', JSON.stringify(['c2']));
    const { speech } = await mount();
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Log a visit' }));
    await waitFor(() => expect(nearbyAsked.length).toBe(1));
    await waitFor(() => expect(document.querySelectorAll('.va-card').length).toBe(1));
    expect(document.querySelector('.va-card')!.textContent).toContain('Tacoma');
    expect(document.querySelector('.va-card')!.textContent).toContain('Recent');
    expect(screen.queryByText(/Stopped here/)).toBeNull();
    void speech;
  });

  it('with no location, lists recent customers without asking the server', async () => {
    stubGeolocation({ error: 1 });
    await mount();
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Log a visit' }));
    expect(await screen.findByRole('button', { name: /Someone else/ })).toBeTruthy();
    await act(async () => { await new Promise((r) => setTimeout(r, 20)); });
    expect(nearbyAsked).toHaveLength(0);
  });
});

describe('Easy\'s lists', () => {
  it('says it is still looking while the list loads, and shows a customer with no city', async () => {
    let answer: (v: unknown) => void = () => {};
    nearbyReply = () => new Promise((r) => { answer = r; });
    await mount();
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Log a visit' }));
    expect((await screen.findAllByText('Finding customers near you…')).length).toBeGreaterThan(0);
    await act(async () => { answer(reply(200, { customers: [{ id: 'c9', label: 'Northwest Granite', city: '', miles: 0 }], rough: true, tracked: false })); });
    expect(await screen.findByText('No city on file')).toBeTruthy();
    expect(screen.getAllByText('Customers around here:').length).toBeGreaterThan(0);
  });
  it('names how many visits are waiting', async () => {
    const id = (n: number) => n.toString(16).padStart(24, '0');
    const draft = { ...DRAFT, customerQuery: 'Smith Granite', visitType: TYPES[0].name, notes: 'x' };
    writeOutbox('u1', [1, 2].map((n) => ({
      id: id(n), userId: 'u1', createdAt: n, day: '2026-12-20', said: ['x'], customer: { id: 'c1', label: 'Smith Granite', city: 'Kent' },
      typeName: TYPES[0].name, draft, reading: null, state: 'ready' as const, attempts: 1, nextTryAt: 0, leaseUntil: 0
    })));
    await mount();
    await openSheet();
    expect(await screen.findByRole('button', { name: /Check 2 waiting visits/ })).toBeTruthy();
  });
});

describe('Easy with no signal', () => {
  it('keeps the words as text on the phone, saves nothing, and fills the card once the signal is back', async () => {
    let online = false;
    turnReply = () => reply(200, { ok: true, draft: STORY_DRAFT });
    authFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
      const u = String(url);
      if (u.includes('/api/customers/dropdown')) return reply(200, CUSTOMERS);
      if (u.includes('/api/visit-types')) return reply(200, { types: TYPES });
      if (u.includes('/api/assistant/words')) return reply(200, { version: 'v1', hints: [] });
      if (u.includes('/api/assistant/nearby')) return reply(200, { customers: NEAR, rough: false, tracked: false });
      if (u.includes('/api/assistant/turn')) {
        if (!online) throw new TypeError('Failed to fetch');
        const body = JSON.parse(init?.body || '{}'); turns.push(body); return turnReply(body);
      }
      return reply(404, {});
    });
    const { speech, host } = await mount();
    await openSheet();
    await talk(speech, 'log a visit', 1);
    await talk(speech, 'number two', 2);
    fireEvent.click(await screen.findByRole('button', { name: 'Scheduled sales meeting' }));
    await talk(speech, 'met Jeff and talked about the program', 4);
    expect(await screen.findByText('Kept for when you’re back online')).toBeTruthy();
    expect(host.saveVisit).not.toHaveBeenCalled();
    const kept = readOutbox('u1');
    expect(kept).toHaveLength(1);
    expect(kept[0]).toMatchObject({ said: ['met Jeff and talked about the program'], customer: { id: 'c1' }, typeName: TYPES[1].name, state: 'waiting' });
    expect(JSON.stringify(kept)).not.toMatch(/audio|base64/);
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));

    // Signal back: the card is filled behind the scenes (never saved), and the next open says a visit is waiting.
    online = true;
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(readOutbox('u1')[0]?.state).toBe('ready'));
    expect(turns[0]).toMatchObject({ text: 'met Jeff and talked about the program', asking: 'story' });
    expect(host.saveVisit).not.toHaveBeenCalled();
    await openSheet();
    expect((await screen.findAllByText(/You have 1 visit waiting for you to check/)).length).toBeGreaterThan(0);
    fireEvent.click(await screen.findByRole('button', { name: /Check the waiting visit/ }));
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Save visit' }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(host.saveVisit).toHaveBeenCalledTimes(1));
    expect(host.saveVisit.mock.calls[0][0]._id).toBe(kept[0].id);
    await waitFor(() => expect(readOutbox('u1')).toHaveLength(0));
  });

  it('opens the form with the words when the outbox is full, so nothing is lost', async () => {
    const id = (n: number) => n.toString(16).padStart(24, '0');
    writeOutbox('u1', Array.from({ length: 20 }, (_, i) => ({
      id: id(i + 1), userId: 'u1', createdAt: i, day: '2026-12-20', said: ['x'], customer: null, typeName: '', draft: null, reading: null,
      state: 'waiting' as const, attempts: 1, nextTryAt: Date.now() + 3_600_000, leaseUntil: 0
    })));
    authFetch.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes('/api/customers/dropdown')) return reply(200, CUSTOMERS);
      if (u.includes('/api/visit-types')) return reply(200, { types: TYPES });
      if (u.includes('/api/assistant/turn')) throw new TypeError('Failed to fetch');
      return reply(404, {});
    });
    const { speech, host } = await mount();
    await openSheet();
    await talk(speech, 'log a visit at Smith Granite we dropped the quartz samples off', 1);
    await waitFor(() => expect(host.openForm).toHaveBeenCalledTimes(1));
    expect(host.openForm.mock.calls[0][0].notes).toContain('dropped the quartz samples');
  });
});

describe('Easy when the visit types load late (Krish\'s test, build 23)', () => {
  const withTypes = (answer: () => unknown) => {
    authFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
      const u = String(url);
      if (u.includes('/api/customers/dropdown')) return reply(200, CUSTOMERS);
      if (u.includes('/api/visit-types')) return answer();
      if (u.includes('/api/assistant/words')) return reply(200, { version: 'v1', hints: [] });
      if (u.includes('/api/assistant/nearby')) return reply(200, { customers: NEAR, rough: false, tracked: false });
      if (u.includes('/api/assistant/turn')) { const body = JSON.parse(init?.body || '{}'); turns.push(body); return turnReply(body); }
      return reply(404, {});
    });
  };
  const typeCalls = () => authFetch.mock.calls.filter(([u]) => String(u).includes('/api/visit-types')).length;

  it('a story told before the list landed reaches the read-back once it lands, with Save ready', async () => {
    let release: (v: unknown) => void = () => {};
    const gate = new Promise((r) => { release = r; });
    withTypes(() => gate);
    turnReply = () => reply(200, { ok: true, draft: { ...STORY_DRAFT, customerQuery: 'Cascade Fabrication', visitType: TYPES[1].name } });
    const { speech } = await mount();
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Log a visit' }));
    await talk(speech, 'the first one', 2);
    expect(await screen.findByRole('heading', { name: 'What kind of visit do you want to log today?' })).toBeTruthy();
    await talk(speech, 'met the customer they have good potential and I will call them next week to follow up', 3);
    await waitFor(() => expect(turns).toHaveLength(1));
    expect(turns[0]).toMatchObject({ asking: 'story' });
    await act(async () => { release(reply(200, { types: TYPES })); });
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Save visit' }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
  });

  it('a list that failed to load is asked for again when Easy opens, and its types show', async () => {
    let fail = true;
    withTypes(() => (fail ? reply(500, {}) : reply(200, { types: TYPES })));
    const { speech } = await mount();
    await waitFor(() => expect(typeCalls()).toBe(1));
    fail = false;
    await openSheet();
    await waitFor(() => expect(typeCalls()).toBe(2));
    fireEvent.click(await screen.findByRole('button', { name: 'Log a visit' }));
    await talk(speech, 'the first one', 2);
    expect(await screen.findByRole('button', { name: 'Scheduled sales meeting' })).toBeTruthy();
  });
});

describe('Easy\'s screen layout (Krish\'s screenshots, build 23)', () => {
  it('a long customer name sits in its own one-line part of the header, whole in its title', async () => {
    const long = { _id: 'c9', company: 'Fossil Granite and Quartz Countertops of the Pacific Northwest LLC', city: 'Aubrey' };
    authFetch.mockImplementation(async (url: string) => {
      const u = String(url);
      if (u.includes('/api/customers/dropdown')) return reply(200, [...CUSTOMERS, long]);
      if (u.includes('/api/visit-types')) return reply(200, { types: TYPES });
      if (u.includes('/api/assistant/words')) return reply(200, { version: 'v1', hints: [] });
      if (u.includes('/api/assistant/nearby')) return reply(200, { customers: [{ id: 'c9', label: long.company, city: 'Aubrey', miles: 0 }], rough: false, tracked: false });
      return reply(404, {});
    });
    const { speech } = await mount(fakeSpeech({ canSpeak: false }));
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Log a visit' }));
    await talk(speech, 'the first one', 2);
    await waitFor(() => expect(document.querySelector('.va-caption-text')?.textContent).toBe(`${long.company} · Aubrey`));
    expect(document.querySelector('.va-caption-text')?.getAttribute('title')).toBe(`${long.company} · Aubrey`);
    // The name, the dot and the logo are siblings of the text, so only the customer's part is cut short.
    expect(document.querySelector('.va-caption .va-name')?.textContent).toBe('Easy');
  });
  it('the visit card and Easy\'s question show together, and the first Add photos is the compact one', async () => {
    const { speech } = await mount();
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Log a visit' }));
    await talk(speech, 'the first one', 2);
    expect(await screen.findByRole('heading', { name: 'What kind of visit do you want to log today?' })).toBeTruthy();
    const view = document.querySelector('.va-convo-view')!;
    expect(view.querySelector('.va-vcard')).toBeTruthy();
    expect(view.querySelector('.va-convo')).toBeTruthy();
    expect(document.querySelector('.va-photos-add')?.classList.contains('is-first')).toBe(true);
  });
});
