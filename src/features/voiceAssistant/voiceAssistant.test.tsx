// @vitest-environment jsdom
// The assistant's screens with a fake speech recognizer and a fake server: when the button shows, every state the sheet draws,
// the save, the undo, the failure ladder, Esc and focus. (No real browser or phone: see the manual checks in the commit message.)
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

beforeEach(() => {
  authFetch.mockReset();
  turns.length = 0;
  turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Cascade Fabrication', visitType: TYPES[0].name, notes: 'Dropped samples', outcome: 'Wants a quote' } });
  authFetch.mockImplementation(async (url: string, init?: { body?: string }) => {
    const u = String(url);
    if (u.includes('/api/customers/dropdown')) return reply(200, CUSTOMERS);
    if (u.includes('/api/visit-types')) return reply(200, { types: TYPES });
    if (u.includes('/api/assistant/words')) return reply(200, { version: 'v1', hints: ['Calacatta Gold'] });
    if (u.includes('/api/assistant/turn')) { const body = JSON.parse(init?.body || '{}'); turns.push(body); return turnReply(body); }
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

/** The assistant as it was before Easy (no greeting, menu or nearby list): what most of these tests are about. Easy has its own tests. */
const makeHost = () => ({
  userId: 'u1',
  easy: false,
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

describe('the button', () => {
  it('shows only with the switch AND a phone that can do speech', async () => {
    const { view } = await mount(fakeSpeech({ available: false }));
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: /Talk to Easy/ })).toBeNull();
    view.unmount();
    await mount(fakeSpeech(), makeHost(), false);
    await act(async () => { await Promise.resolve(); });
    expect(screen.queryByRole('button', { name: /Talk to Easy/ })).toBeNull();
    cleanup();
    await mount();
    expect(await screen.findByRole('button', { name: /Talk to Easy/ })).toBeTruthy();
  });
  it('rests until the assistant is listening: the logo is not spinning', async () => {
    await mount();
    await screen.findByRole('button', { name: /Talk to Easy/ });
    expect(document.querySelector('.va-fab .va-logo')?.classList.contains('is-spinning')).toBe(false);
  });
  it('is hidden from the page while the sheet is open, and back after', async () => {
    await mount();
    await openSheet();
    expect(document.querySelector('.va-fab-wrap')?.classList.contains('is-hidden')).toBe(true);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.querySelector('.va-fab-wrap')?.classList.contains('is-hidden')).toBe(false);
  });
});

describe('listening', () => {
  it('opens a labelled dialog, locks the page, hands the recognizer its hints and lights the newest word', async () => {
    const { speech } = await mount();
    const dialog = await openSheet();
    expect(dialog.getAttribute('aria-modal')).toBe('true');
    expect(dialog.getAttribute('aria-labelledby')).toBe('va-caption');
    expect(document.getElementById('va-caption')?.textContent).toContain('Listening');
    expect(document.body.style.position).toBe('fixed');
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(1));
    const hints = (speech.listen.mock.calls[0][0] as { hints: string[] }).hints;
    expect(Array.isArray(hints)).toBe(true);
    speech.say('log a visit at cascade fab');
    await waitFor(() => expect(document.querySelector('.va-last')?.textContent).toBe('fab'));
    expect(document.querySelector('.va-you.is-live')?.textContent).toContain('log a visit at cascade');
  });
  it('the logo spins while listening', async () => {
    await mount();
    await openSheet();
    expect(document.querySelector('.va-caption .va-logo')?.classList.contains('is-spinning')).toBe(true);
  });
  it('sends the turn by itself after a quiet moment', async () => {
    const speech = fakeSpeech();
    await mount(speech);
    await openSheet();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
    speech.say('log a visit at cascade fabrication');
    await waitFor(() => expect(turns.length).toBe(1), { timeout: SILENCE_MS + 2500 });
    expect(turns[0].text).toBe('log a visit at cascade fabrication');
  }, 8000);
});

describe('one sentence, then the card', () => {
  it('goes listening → thinking → the confirm card, then saves with the reading and byVoice, then offers Undo', async () => {
    const { speech, host } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'log a visit at cascade fabrication dropped samples');
    // The words were sent with today's date; no draft on the first turn.
    await waitFor(() => expect(turns.length).toBe(1));
    expect(turns[0]).toMatchObject({ text: 'log a visit at cascade fabrication dropped samples' });
    expect(turns[0].draft).toBeUndefined();
    expect(String(turns[0].today)).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    const rows = screen.getAllByRole('listitem').map((r) => r.textContent);
    expect(rows[0]).toContain('Cascade Fabrication');
    expect(rows[0]).toContain('Seattle');
    expect(rows[1]).toContain('Unscheduled sales call');
    expect(rows.some((r) => r?.includes('Dropped samples'))).toBe(true);

    // Save waits for the location reading, then goes through the page's one visit save.
    const save = screen.getByRole('button', { name: 'Save visit' }) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(host.saveVisit).toHaveBeenCalledTimes(1));
    const values = host.saveVisit.mock.calls[0][0];
    expect(values).toMatchObject({
      customerId: 'c3', purpose: TYPES[0].name, notes: 'Dropped samples', outcome: 'Wants a quote', byVoice: true, image: []
    });
    expect(values.loggedFrom).toMatchObject({ lat: 47.6062, lng: -122.3321, device: 'computer' });
    expect(String(values.date)).toMatch(/^\d{4}-\d{2}-\d{2}$/);

    // Saved: the sheet becomes a bar that leaves the page usable; Undo is there for ten seconds.
    const bar = await screen.findByRole('status', { name: 'Visit saved' });
    expect(within(bar).getByText('Visit saved')).toBeTruthy();
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.body.style.position).toBe('');
    fireEvent.click(within(bar).getByRole('button', { name: /Undo/ }));
    await waitFor(() => expect(host.undoVisit).toHaveBeenCalledWith('v-new', 'c3'));
    await waitFor(() => expect(screen.queryByRole('status', { name: 'Visit saved' })).toBeNull());
  });

  it('Save stays locked until a location reading is in', async () => {
    stubGeolocation({ permission: 'prompt' });
    // A device that never answers: the reading never arrives.
    Object.defineProperty(navigator, 'geolocation', { configurable: true, value: { getCurrentPosition: vi.fn() } });
    const { speech, host } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    const save = screen.getByRole('button', { name: 'Save visit' }) as HTMLButtonElement;
    expect(save.disabled).toBe(true);
    expect(screen.getByText(/Getting your location/)).toBeTruthy();
    fireEvent.click(save);
    expect(host.saveVisit).not.toHaveBeenCalled();
  });

  it('every field can be fixed by a tap: the day with the shared calendar, never a native date input', async () => {
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    fireEvent.click(await screen.findByRole('button', { name: /^Day: Today/ }));
    expect(document.querySelector('input[type="date"]')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Yesterday' }));
    expect(await screen.findByRole('button', { name: /^Day: Yesterday/ })).toBeTruthy();
    // The type: chips from Admin → Visit Types.
    fireEvent.click(screen.getByRole('button', { name: /^Visit type:/ }));
    fireEvent.click(screen.getByRole('button', { name: 'Resource placement' }));
    expect(await screen.findByRole('button', { name: /^Visit type: Resource placement/ })).toBeTruthy();
    // Notes: an inline editor with the words in it.
    fireEvent.click(screen.getByRole('button', { name: /^Notes:/ }));
    const box = await screen.findByRole('textbox', { name: 'Notes' });
    expect((box as HTMLTextAreaElement).value).toBe('Dropped samples');
    fireEvent.change(box, { target: { value: 'Showed Calacatta' } });
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByRole('button', { name: /^Notes: Showed Calacatta/ })).toBeTruthy();
  });

  it('"Open the form" hands the understood visit to the ordinary form', async () => {
    const { speech, host } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    fireEvent.click(await screen.findByRole('button', { name: 'Open the form' }));
    expect(host.openForm).toHaveBeenCalledWith(expect.objectContaining({ customerId: 'c3', purpose: TYPES[0].name, notes: 'Dropped samples' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('asking, one question at a time', () => {
  it('asks for what is missing with the mic reopened, then sends the answer with the draft and the question', async () => {
    turnReply = (body) => reply(200, {
      ok: true,
      draft: body.asking === 'type'
        ? { ...DRAFT, customerQuery: 'Cascade Fabrication', visitType: TYPES[1].name, notes: 'Dropped samples', outcome: 'Wants a quote' }
        : { ...DRAFT, customerQuery: 'Cascade Fabrication', notes: 'Dropped samples' }
    });
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'cascade fabrication dropped samples');
    expect(await screen.findByRole('heading', { name: 'What kind of visit was it?' })).toBeTruthy();
    // The first four types as chips, and the mic is already open again.
    expect(screen.getByRole('button', { name: 'Scheduled sales meeting' })).toBeTruthy();
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(screen.getByText('Listening for your answer…')).toBeTruthy());
    // Words that name no type outright go to the server (a type said by its label is matched on the phone: see the Easy tests).
    speech.say('the usual kind');
    fireEvent.click(await screen.findByRole('button', { name: /Done talking/ }));
    await waitFor(() => expect(turns.length).toBe(2));
    expect(turns[1]).toMatchObject({ text: 'the usual kind', asking: 'type', draft: expect.objectContaining({ notes: 'Dropped samples' }) });
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
  });

  it('a tap on a type chip answers the question without speaking', async () => {
    turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Cascade Fabrication', notes: 'Dropped samples', outcome: 'Wants a quote' } });
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'cascade fabrication dropped samples');
    fireEvent.click(await screen.findByRole('button', { name: 'Unscheduled sales call' }));
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    expect(turns.length).toBe(1);
  });

  it('a question about notes can be skipped', async () => {
    turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Cascade Fabrication', visitType: TYPES[2].name } });
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'resource placement at cascade fabrication');
    expect(await screen.findByRole('heading', { name: 'What happened? Say the notes.' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Skip' }));
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
  });
});

describe('two customers that sound alike', () => {
  it('shows "Which one?" with each city, and a tap picks', async () => {
    turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Smith Granite', visitType: TYPES[2].name, notes: 'Dropped samples' } });
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'smith granite resource placement dropped samples');
    expect(await screen.findByRole('heading', { name: /Which one\?/ })).toBeTruthy();
    const cards = Array.from(document.querySelectorAll('.va-card')) as HTMLElement[];
    expect(cards.map((c) => c.textContent)).toEqual(expect.arrayContaining([expect.stringContaining('Kent'), expect.stringContaining('Tacoma')]));
    fireEvent.click(cards.find((c) => c.textContent?.includes('Tacoma'))!);
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    expect(screen.getAllByRole('listitem')[0].textContent).toContain('Tacoma');
  });

  it('a name that matches nobody offers recent customers and a search; Add customer when nothing is found', async () => {
    window.localStorage.setItem('dashboardCustomerSearch.recent.u1', JSON.stringify(['c3']));
    turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Zebra Plumbing' } });
    const { speech, host } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at zebra plumbing');
    expect(await screen.findByRole('heading', { name: 'I didn’t catch the customer' })).toBeTruthy();
    expect(within(screen.getByLabelText('Conversation')).getByText(/I heard “Zebra Plumbing”, but I couldn’t find that customer/)).toBeTruthy();
    expect(screen.getByRole('button', { name: /Cascade Fabrication/ })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Search by name/ }));
    const box = await screen.findByRole('textbox', { name: 'Find a customer' });
    fireEvent.change(box, { target: { value: 'Zebra' } });
    expect(await screen.findByText(/No customer called “Zebra”/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Add customer/ }));
    expect(host.addCustomer).toHaveBeenCalledWith('Zebra');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('search finds a customer by its sound', async () => {
    turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Zebra Plumbing' } });
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at zebra plumbing');
    fireEvent.click(await screen.findByRole('button', { name: /Search by name/ }));
    fireEvent.change(await screen.findByRole('textbox', { name: 'Find a customer' }), { target: { value: 'cascade fab' } });
    fireEvent.click(await screen.findByRole('option', { name: /Cascade Fabrication/ }));
    expect(await screen.findByRole('heading', { name: 'What kind of visit was it?' })).toBeTruthy();
  });
});

describe('the failure ladder', () => {
  it('the assistant failing opens the ordinary form with the words in Notes', async () => {
    turnReply = () => reply(503, {});
    const { speech, host } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication dropped samples');
    expect(await screen.findByText('Easy isn’t available right now')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Open the form with my words' }));
    expect(host.openForm).toHaveBeenCalledWith(expect.objectContaining({ notes: 'visit at cascade fabrication dropped samples' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('the daily limit is its own message', async () => {
    turnReply = () => reply(429, { message: 'limit' });
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    expect(await screen.findByText('You’ve used today’s turns')).toBeTruthy();
  });
  it('no connection is its own message', async () => {
    turnReply = () => { throw new TypeError('offline'); };
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    expect(await screen.findByText('No signal right now')).toBeTruthy();
  });
  it('nothing heard says so and lets the person say it again', async () => {
    const { speech } = await mount();
    await openSheet();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: /Done talking/ }));
    expect(await screen.findByText('I didn’t catch that')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Say it again' }));
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(2));
  });
  it('a turn the server could not read is the same "didn\'t catch that"', async () => {
    turnReply = () => reply(200, { ok: false, reason: 'empty', message: '' });
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'uh');
    expect(await screen.findByText('I didn’t catch that')).toBeTruthy();
  });
  it('a turned-off microphone shows the steps and a way to type', async () => {
    await mount(fakeSpeech({ permission: 'denied' }));
    await openSheet();
    expect(await screen.findByText('The microphone is off')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Type the visit' }));
    expect(await screen.findByRole('textbox', { name: 'Type what happened' })).toBeTruthy();
  });
  it('asks for the microphone first when the phone has not been asked, then listens', async () => {
    const speech = fakeSpeech({ permission: 'undetermined' });
    await mount(speech);
    await openSheet();
    fireEvent.click(await screen.findByRole('button', { name: 'Allow' }));
    expect(speech.requestPermission).toHaveBeenCalled();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
  });
  it('the recognizer failing mid-sentence for permission is the same steps', async () => {
    const speech = fakeSpeech();
    await mount(speech);
    await openSheet();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done talking' })).toBeTruthy());
    speech.fail('not-allowed');
    expect(await screen.findByText('The microphone is off')).toBeTruthy();
  });
  it('a recognizer that cannot start is "didn\'t catch that"', async () => {
    await mount(fakeSpeech({ listenError: new Error('busy') }));
    await openSheet();
    expect(await screen.findByText('I didn’t catch that')).toBeTruthy();
  });
  it('a save the page could not make closes the sheet (the page reopens its own form)', async () => {
    const host = makeHost();
    host.saveVisit.mockResolvedValue({ ok: false, visitId: 'v', customerId: 'c3' });
    const { speech } = await mount(fakeSpeech(), host);
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    const save = (await screen.findByRole('button', { name: 'Save visit' })) as HTMLButtonElement;
    await waitFor(() => expect(save.disabled).toBe(false));
    fireEvent.click(save);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(screen.queryByRole('status', { name: 'Visit saved' })).toBeNull();
  });
});

describe('typing instead', () => {
  it('sends what was typed like a spoken sentence', async () => {
    const { speech } = await mount();
    await openSheet();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Type instead' }));
    await waitFor(() => expect(speech.abort).toHaveBeenCalled());
    const box = await screen.findByRole('textbox', { name: 'Type what happened' });
    fireEvent.change(box, { target: { value: 'visit at cascade fabrication' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(turns.length).toBe(1));
    expect(turns[0].text).toBe('visit at cascade fabrication');
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
  });
});

describe('closing', () => {
  it('Esc closes, gives the page back and stops the microphone', async () => {
    const { speech } = await mount();
    await openSheet();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(document.body.style.position).toBe('');
    expect(speech.abort).toHaveBeenCalled();
  });
  it('Esc steps back out of typing before it closes', async () => {
    const { speech } = await mount();
    await openSheet();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
    fireEvent.click(await screen.findByRole('button', { name: 'Type instead' }));
    await screen.findByRole('textbox', { name: 'Type what happened' });
    fireEvent.keyDown(document.body, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('textbox', { name: 'Type what happened' })).toBeNull());
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
  it('the dark page behind closes it; the dialog takes focus', async () => {
    await mount();
    const dialog = await openSheet();
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    fireEvent.click(document.querySelector('.va-scrim') as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
  it('Cancel from the thinking state throws the answer away', async () => {
    let release: (v: unknown) => void = () => {};
    turnReply = () => new Promise((resolve) => { release = resolve; });
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    await waitFor(() => expect(turns.length).toBe(1));
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await act(async () => { release(reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Cascade Fabrication', visitType: TYPES[0].name } })); await Promise.resolve(); });
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('the Voice chip', () => {
  it('shows only for a visit logged by voice', () => {
    const { container, rerender } = render(<VoiceChip byVoice />);
    expect(container.textContent).toContain('Voice');
    expect(container.querySelector('[title="Logged by voice"]')).toBeTruthy();
    rerender(<VoiceChip byVoice={false} />);
    expect(container.innerHTML).toBe('');
    rerender(<VoiceChip />);
    expect(container.innerHTML).toBe('');
    rerender(<VoiceChip byVoice="true" />);
    expect(container.innerHTML).toBe('');
  });
});

describe('the server hearing the recording (2026-12-19)', () => {
  /** A phone build that can record, answering a recording with its words. */
  function recordingSpeech() {
    const s = fakeSpeech();
    const driver: SpeechDriver = {
      ...s.driver,
      availability: async () => ({ available: true, onDevice: true, permission: 'granted', canRecord: true }),
      listen: async (o) => {
        const h = await s.listen(o);
        return { ...h, stop: async () => ({ ...(await h.stop()), audio: { data: 'UklGRg==', mime: 'audio/wav' } }) };
      }
    };
    return { ...s, driver };
  }
  const serverHears = (on: boolean) => {
    const base = authFetch.getMockImplementation()!;
    authFetch.mockImplementation(async (url: string, init?: { body?: string }) =>
      (String(url).includes('/api/assistant/words') ? reply(200, { version: 'v1', hints: ['Calacatta Gold'], cloudSpeech: on }) : base(url, init)));
  };

  it('records the turn and sends it with the names, then shows what the server heard', async () => {
    serverHears(true);
    turnReply = () => reply(200, { ok: true, heard: 'Visited Cascade Fabrication', draft: { ...DRAFT, customerQuery: 'Cascade Fabrication', visitType: TYPES[0].name, notes: 'Dropped samples', outcome: 'Wants a quote' } });
    const speech = recordingSpeech();
    await mount(speech);
    await openSheet();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
    expect(speech.listen.mock.calls[0][0]).toMatchObject({ record: true });
    expect(await screen.findByText(/Your voice is sent to be turned into words/)).toBeTruthy();
    await sayAndFinish(speech, 'visited cast cade');
    await waitFor(() => expect(turns.length).toBe(1));
    expect(turns[0]).toMatchObject({ text: 'visited cast cade', audio: { data: 'UklGRg==', mime: 'audio/wav' } });
    expect(turns[0].hints).toEqual(expect.arrayContaining(['Calacatta Gold']));
    expect((await screen.findAllByText(/Cascade Fabrication/)).length).toBeGreaterThan(0);
  });

  it('does not record when the server can\'t hear recordings, or for a typed turn', async () => {
    serverHears(false);
    const speech = recordingSpeech();
    await mount(speech);
    await openSheet();
    await waitFor(() => expect(speech.listen).toHaveBeenCalled());
    expect(speech.listen.mock.calls[0][0]).not.toHaveProperty('record');
    await sayAndFinish(speech, 'visited cascade');
    await waitFor(() => expect(turns.length).toBe(1));
    expect(turns[0]).not.toHaveProperty('audio');
  });
});

describe('talking back (two-way voice)', () => {
  it('says the question out loud, and only then opens the mic', async () => {
    turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Cascade Fabrication', notes: 'Dropped samples' } });
    const speech = fakeSpeech({ canSpeak: true });
    await mount(speech);
    await openSheet();
    // The opening line is shown, not said: the mic opens at once.
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(1));
    expect(speech.speak).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Mute Easy' })).toBeTruthy();
    await sayAndFinish(speech, 'cascade fabrication dropped samples');
    await waitFor(() => expect(speech.speak).toHaveBeenCalledTimes(1));
    expect(speech.speak.mock.calls[0][0]).toBe('Got it, Cascade Fabrication in Seattle. What kind of visit was it?');
    expect(screen.getByRole('button', { name: 'Cut in and talk' })).toBeTruthy();
    expect(speech.listen).toHaveBeenCalledTimes(1);
    await speech.finishSpeaking();
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(2));
  });
  it('a tap on the mic while it speaks cuts it off and listens', async () => {
    turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Cascade Fabrication', notes: 'Dropped samples' } });
    const speech = fakeSpeech({ canSpeak: true });
    await mount(speech);
    await openSheet();
    await sayAndFinish(speech, 'cascade fabrication dropped samples');
    fireEvent.click(await screen.findByRole('button', { name: 'Cut in and talk' }));
    expect(speech.stopSpeaking).toHaveBeenCalled();
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(2));
  });
  it('mute stops the voice, is remembered on the phone, and the lines still show', async () => {
    const speech = fakeSpeech({ canSpeak: true });
    await mount(speech);
    await openSheet();
    const mute = await screen.findByRole('button', { name: 'Mute Easy' });
    // The speaker icon alone, on or off (no words beside it); the ✕ next to it is the form template's.
    expect(mute.textContent).toBe('');
    expect(mute.querySelector('svg')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Close' }).classList.contains('fm-close')).toBe(true);
    fireEvent.click(mute);
    expect(window.localStorage.getItem('assistant.muted')).toBe('1');
    const unmute = screen.getByRole('button', { name: 'Turn Easy’s voice on' });
    expect(unmute.textContent).toBe('');
    expect(unmute.getAttribute('aria-pressed')).toBe('true');
    await sayAndFinish(speech, 'visit at cascade fabrication');
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    expect(screen.getByRole('heading', { name: 'Save it?' })).toBeTruthy();
    expect(speech.speak).not.toHaveBeenCalled();
  });
  it('words at the read-back that change nothing rest the mic instead of reading the visit again', async () => {
    const speech = fakeSpeech();
    await mount(speech);
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(2));
    speech.say('thanks see you later');
    fireEvent.click(await screen.findByRole('button', { name: 'Done talking' }));
    expect(await screen.findByRole('heading', { name: /Tap the mic to change something/ })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Talk' })).toBeTruthy();
    expect(speech.listen).toHaveBeenCalledTimes(2);
    fireEvent.click(screen.getByRole('button', { name: 'Talk' }));
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(3));
  });
  it('an app without a voice shows no mute button and stays silent', async () => {
    await mount();
    await openSheet();
    expect(screen.queryByRole('button', { name: 'Mute Easy' })).toBeNull();
  });
  it('reads the visit back, and "yes, save it" saves it', async () => {
    const speech = fakeSpeech({ canSpeak: true });
    const { host } = await mount(speech);
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    await waitFor(() => expect(speech.speak).toHaveBeenCalledTimes(1));
    expect(speech.speak.mock.calls[0][0]).toMatch(/^Cascade Fabrication in Seattle, unscheduled sales call, today\. Dropped samples\. Outcome: wants a quote\. Save it\?$/);
    await speech.finishSpeaking();
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(2));
    speech.say('yes save it');
    fireEvent.click(await screen.findByRole('button', { name: 'Done talking' }));
    await waitFor(() => expect(host.saveVisit).toHaveBeenCalledTimes(1));
    expect(turns).toHaveLength(1);
    expect(await screen.findByRole('status', { name: 'Visit saved' })).toBeTruthy();
    await waitFor(() => expect(speech.speak).toHaveBeenLastCalledWith('Saved.'));
  });
  it('"cancel" at the read-back closes without saving; anything else is sent as a correction', async () => {
    turnReply = (body) => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Cascade Fabrication', visitType: TYPES[0].name, notes: body.asking === 'change' ? 'Showed Calacatta Gold' : 'Dropped samples', outcome: 'Wants a quote' } });
    const speech = fakeSpeech();
    const { host } = await mount(speech);
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(2));
    speech.say('change the notes to showed calacatta gold');
    fireEvent.click(await screen.findByRole('button', { name: 'Done talking' }));
    await waitFor(() => expect(turns).toHaveLength(2));
    expect(turns[1]).toMatchObject({ asking: 'change', text: 'change the notes to showed calacatta gold', draft: expect.objectContaining({ notes: 'Dropped samples' }) });
    expect(await screen.findByRole('button', { name: /^Notes: Showed Calacatta Gold/ })).toBeTruthy();
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(3));
    speech.say('cancel');
    fireEvent.click(await screen.findByRole('button', { name: 'Done talking' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(host.saveVisit).not.toHaveBeenCalled();
  });
  it('"Which one?" can be answered by saying the city', async () => {
    turnReply = () => reply(200, { ok: true, draft: { ...DRAFT, customerQuery: 'Smith Granite', visitType: TYPES[2].name, notes: 'Dropped samples' } });
    const speech = fakeSpeech();
    await mount(speech);
    await openSheet();
    await sayAndFinish(speech, 'smith granite resource placement');
    expect(await screen.findByRole('heading', { name: 'Which one?' })).toBeTruthy();
    await waitFor(() => expect(speech.listen).toHaveBeenCalledTimes(2));
    speech.say('the one in tacoma');
    fireEvent.click(await screen.findByRole('button', { name: 'Done talking' }));
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    expect(screen.getAllByRole('listitem')[0].textContent).toContain('Tacoma');
    expect(turns).toHaveLength(1);
  });
});

describe('photos on a voice visit', () => {
  const pick = (label: string, ...names: string[]) => {
    const input = screen.getByLabelText(label) as HTMLInputElement;
    const files = names.map((n) => new File(['x'], n, { type: n.endsWith('.pdf') ? 'application/pdf' : n.endsWith('.mov') ? 'video/quicktime' : 'image/jpeg' }));
    fireEvent.change(input, { target: { files } });
  };
  it('Add photos opens the sheet, the mic stops, picked photos show on the card and go with the save', async () => {
    const { speech, host } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    expect(await screen.findByText('Does this look right?')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Add photos' }));
    const sheet = await screen.findByRole('dialog', { name: 'Add photos' });
    expect(within(sheet).getByText('To your visit at Cascade Fabrication · Seattle')).toBeTruthy();
    pick('Choose photos', 'slab.jpg', 'clip.mov');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add photos' })).toBeNull());
    expect(await screen.findByRole('img', { name: 'Photo 1' })).toBeTruthy();
    expect(screen.getByText('clip.mov isn’t a photo or a PDF')).toBeTruthy();
    await waitFor(() => expect(screen.getByText('1 photo')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Add' }));
    pick('Attach a PDF or file', 'quote.pdf');
    await waitFor(() => expect(screen.getByText('2 files')).toBeTruthy());
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo 1' }));
    await waitFor(() => expect(screen.getByText('1 file')).toBeTruthy());
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save visit' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Save visit' }));
    await waitFor(() => expect(host.saveVisit).toHaveBeenCalled());
    expect(host.saveVisit.mock.calls[0][0].image).toEqual(['https://cdn.example/quote.pdf']);
  });
  it('a photo still uploading when Save is tapped is waited for, and one that failed is saved as the file', async () => {
    const host = makeHost();
    let land: (url: string | null) => void = () => {};
    host.uploadPhoto = vi.fn(() => new Promise<string | null>((r) => { land = r; }));
    const speech = fakeSpeech();
    await mount(speech, host);
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    await screen.findByText('Does this look right?');
    fireEvent.click(screen.getByRole('button', { name: 'Add photos' }));
    pick('Take a photo', 'slab.jpg');
    expect(await screen.findByText('Uploading 1 of 1…')).toBeTruthy();
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save visit' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Save visit' }));
    await act(async () => { await Promise.resolve(); });
    expect(host.saveVisit).not.toHaveBeenCalled();
    await act(async () => { land(null); });
    await waitFor(() => expect(host.saveVisit).toHaveBeenCalled());
    expect(host.saveVisit.mock.calls[0][0].image).toEqual(['data:image/jpeg;base64,slab.jpg']);
  });
  it('"add a photo" said points at the button instead of sending a turn', async () => {
    const { speech } = await mount();
    await openSheet();
    await sayAndFinish(speech, 'add a photo');
    expect((await screen.findAllByText('Tap Add photos on the card to take one.')).length).toBeGreaterThan(0);
    expect(turns).toHaveLength(0);
    expect(screen.getByRole('button', { name: 'Add photos' }).classList.contains('is-lit')).toBe(true);
  });
  it('after saving, Add photos on the bar puts them on the visit just saved', async () => {
    const host = makeHost();
    host.saveVisit = vi.fn(async () => ({ ok: true, visitId: 'v-new', customerId: 'c3', image: ['https://cdn.example/first.jpg'] }));
    const speech = fakeSpeech();
    await mount(speech, host);
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    await screen.findByText('Does this look right?');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save visit' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Save visit' }));
    const bar = await screen.findByRole('status', { name: 'Visit saved' });
    expect(within(bar).getByText('1 photo')).toBeTruthy();
    fireEvent.click(within(bar).getByRole('button', { name: 'Add photos' }));
    expect(await screen.findByText('To the visit you just saved')).toBeTruthy();
    pick('Choose photos', 'later.jpg');
    await waitFor(() => expect(host.addPhotos).toHaveBeenCalledWith('v-new', 'c3', ['https://cdn.example/first.jpg', 'https://cdn.example/later.jpg']));
    expect(await within(bar).findByText('1 photo added')).toBeTruthy();
  });
  it('without edit rights the saved bar offers no Add photos', async () => {
    const { addPhotos: _dropped, ...rest } = makeHost();
    const host = rest as ReturnType<typeof makeHost>;
    const speech = fakeSpeech();
    await mount(speech, host);
    await openSheet();
    await sayAndFinish(speech, 'visit at cascade fabrication');
    await screen.findByText('Does this look right?');
    await waitFor(() => expect((screen.getByRole('button', { name: 'Save visit' }) as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(screen.getByRole('button', { name: 'Save visit' }));
    const bar = await screen.findByRole('status', { name: 'Visit saved' });
    expect(within(bar).queryByRole('button', { name: 'Add photos' })).toBeNull();
  });
});
