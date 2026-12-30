// @vitest-environment jsdom
import { useState } from 'react';
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import { render, screen, cleanup, fireEvent, waitFor } from '@testing-library/react';
import VisitComments from './VisitComments';
import { authFetch } from '../../../api/authFetch';
import { clearVisitComments } from '../../../api/visitComments';
import type { VisitComment } from '../../../utils/visitComments';

vi.mock('../../../api/authFetch', () => ({ authFetch: vi.fn() }));

const mk = (n: number, extra: Partial<VisitComment> = {}): VisitComment => ({
  id: `c${n}`, visitId: 'v1', authorId: `u${n}`, authorName: `Person ${n}`, authorRole: 'Seattle · Manager', text: `Comment ${n}`,
  createdAt: `2026-12-0${n}T18:00:00.000Z`, editedAt: null, legacy: '', canEdit: false, canDelete: false, ...extra,
});
const json = (body: unknown, ok = true) => ({ ok, json: async () => body } as Response);
let thread: VisitComment[]; let canComment: boolean; let failPost = false;
const calls: { url: string; method: string; body?: string }[] = [];

beforeEach(() => {
  clearVisitComments();
  calls.length = 0; canComment = true; thread = []; failPost = false;
  vi.mocked(authFetch).mockImplementation(async (url: string, opts?: RequestInit) => {
    const method = opts?.method || 'GET';
    calls.push({ url: String(url), method, body: opts?.body as string | undefined });
    if (method === 'GET') return json({ comments: thread, canComment, as: { name: 'Krish', role: 'Seattle · Director' } });
    if (method === 'POST' && failPost) return json({ message: 'Nope' }, false);
    if (method === 'POST') { const b = JSON.parse(String(opts?.body)); const c = mk(9, { id: b._id, text: b.text, authorName: 'Krish', canEdit: true, canDelete: true }); thread = [...thread, c]; return json({ comment: c }, true); }
    if (method === 'DELETE') { thread = thread.filter((c) => !String(url).endsWith(c.id)); return json({ ok: true }); }
    return json({ comment: mk(1, { text: JSON.parse(String(opts?.body)).text, canEdit: true }) });
  });
});
afterEach(cleanup);

describe('VisitComments', () => {
  it('shows a thread it already read at once when the tab comes back, then refreshes quietly', async () => {
    thread = [mk(1)];
    const first = render(<VisitComments customerId="c1" visitId="v1" variant="form" />);
    expect(await screen.findByText('Comment 1')).toBeTruthy();
    first.unmount();
    thread = [mk(1), mk(2)];
    render(<VisitComments customerId="c1" visitId="v1" variant="form" />);
    // the very first paint already has the comment: no "Loading comments…" in between
    expect(screen.getByText('Comment 1')).toBeTruthy();
    expect(screen.queryByText('Loading comments…')).toBeNull();
    expect(await screen.findByText('Comment 2')).toBeTruthy();
  });

  it('shows each comment with its writer, role chip and the "commenting as" line', async () => {
    thread = [mk(1)];
    render(<VisitComments customerId="c1" visitId="v1" variant="form" />);
    expect(await screen.findByText('Comment 1')).toBeTruthy();
    expect(screen.getByText('Person 1')).toBeTruthy();
    expect(screen.getByText('Seattle · Manager')).toBeTruthy();
    expect(screen.getByText('Krish')).toBeTruthy();
  });

  it('folds to the latest two with the add box, and opens the earlier ones on request', async () => {
    thread = [mk(1), mk(2), mk(3), mk(4)];
    render(<VisitComments customerId="c1" visitId="v1" variant="form" />);
    expect(await screen.findByText('Comment 4')).toBeTruthy();
    expect(screen.queryByText('Comment 1')).toBeNull();
    expect(screen.queryByText('Comment 2')).toBeNull();
    fireEvent.click(screen.getByText('Show 2 earlier comments'));
    expect(screen.getByText('Comment 1')).toBeTruthy();
  });

  it('posts with Post, keeps its own id for a retry, and clears the box', async () => {
    render(<VisitComments customerId="c1" visitId="v1" variant="form" />);
    const box = await screen.findByLabelText('Add a comment');
    const post = screen.getByText('Post') as HTMLButtonElement;
    expect(post.disabled).toBe(true);
    fireEvent.change(box, { target: { value: '  Looks good  ' } });
    fireEvent.click(post);
    expect(await screen.findByText('Looks good')).toBeTruthy();
    const sent = calls.find((c) => c.method === 'POST');
    expect(JSON.parse(sent!.body!).text).toBe('Looks good');
    expect(JSON.parse(sent!.body!)._id).toMatch(/^[0-9a-f]{24}$/);
    await waitFor(() => expect((screen.getByLabelText('Add a comment') as HTMLTextAreaElement).value).toBe(''));
  });

  it('keeps the words and says so when posting fails', async () => {
    render(<VisitComments customerId="c1" visitId="v1" variant="form" />);
    const box = await screen.findByLabelText('Add a comment');
    failPost = true;
    fireEvent.change(box, { target: { value: 'Hello' } });
    fireEvent.click(screen.getByText('Post'));
    expect(await screen.findByRole('alert')).toBeTruthy();
    expect((screen.getByLabelText('Add a comment') as HTMLTextAreaElement).value).toBe('Hello');
  });

  it('lets the author edit and delete (asking first), and others only what the server allows', async () => {
    thread = [mk(1, { canEdit: true, canDelete: true }), mk(2)];
    render(<VisitComments customerId="c1" visitId="v1" variant="form" />);
    await screen.findByText('Comment 1');
    expect(screen.getAllByLabelText('Comment actions')).toHaveLength(1);
    fireEvent.click(screen.getByLabelText('Comment actions'));
    fireEvent.click(screen.getByText('Delete comment'));
    expect(screen.getByText('Delete your comment?')).toBeTruthy();
    fireEvent.click(screen.getByText('Delete'));
    await waitFor(() => expect(screen.queryByText('Comment 1')).toBeNull());
    expect(calls.some((c) => c.method === 'DELETE')).toBe(true);
  });

  it('draws nothing when there are none and the viewer cannot comment', async () => {
    canComment = false; thread = [];
    const { container } = render(<VisitComments customerId="c1" visitId="v1" variant="card" />);
    await waitFor(() => expect(calls.length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 10));
    expect(container.querySelector('.vc')).toBeNull();
  });

  it('shows no add box without the switch', async () => {
    canComment = false; thread = [mk(1)];
    render(<VisitComments customerId="c1" visitId="v1" variant="card" />);
    await screen.findByText('Comment 1');
    expect(screen.queryByLabelText('Add a comment')).toBeNull();
  });

  it('edits your own comment from its ⋯ (Cancel keeps it), and the menu closes on Esc or a click away', async () => {
    thread = [mk(1, { canEdit: true, canDelete: true })];
    render(<VisitComments customerId="c1" visitId="v1" variant="card" />);
    await screen.findByText('Comment 1');
    fireEvent.click(screen.getByLabelText('Comment actions'));
    expect(screen.getByRole('menu')).toBeTruthy();
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByLabelText('Comment actions'));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('menu')).toBeNull();
    fireEvent.click(screen.getByLabelText('Comment actions'));
    fireEvent.mouseDown(screen.getByRole('menu'));
    fireEvent.click(screen.getByText('Edit comment'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(screen.getByText('Comment 1')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Comment actions'));
    fireEvent.click(screen.getByText('Edit comment'));
    const box = screen.getByLabelText('Edit comment') as HTMLTextAreaElement;
    expect(box.value).toBe('Comment 1');
    fireEvent.change(box, { target: { value: 'Comment 1, fixed' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('Comment 1, fixed')).toBeTruthy();
    expect(screen.queryByLabelText('Edit comment')).toBeNull();
    expect(calls.some((c) => c.method === 'PATCH' || c.method === 'PUT')).toBe(true);
  });

  it('shows why an edit failed and keeps the words', async () => {
    thread = [mk(1, { canEdit: true })];
    render(<VisitComments customerId="c1" visitId="v1" variant="card" />);
    await screen.findByText('Comment 1');
    vi.mocked(authFetch).mockImplementationOnce(async () => json({ message: 'Too late to edit' }, false));
    fireEvent.click(screen.getByLabelText('Comment actions'));
    fireEvent.click(screen.getByText('Edit comment'));
    fireEvent.change(screen.getByLabelText('Edit comment'), { target: { value: 'Changed' } });
    fireEvent.click(screen.getByText('Save'));
    expect(await screen.findByText('Too late to edit')).toBeTruthy();
    expect((screen.getByLabelText('Edit comment') as HTMLTextAreaElement).value).toBe('Changed');
  });

  it("asks before deleting someone else's comment; Keep leaves it", async () => {
    thread = [mk(2, { canDelete: true })];
    render(<VisitComments customerId="c1" visitId="v1" variant="card" />);
    await screen.findByText('Comment 2');
    fireEvent.click(screen.getByLabelText('Comment actions'));
    fireEvent.click(screen.getByText('Delete comment'));
    expect(screen.getByText("Delete Person 2's comment?")).toBeTruthy();
    fireEvent.click(screen.getByText('Keep'));
    expect(screen.queryByRole('alertdialog')).toBeNull();
    expect(screen.getByText('Comment 2')).toBeTruthy();
  });

  it('folds and unfolds a card from its heading', async () => {
    thread = [mk(1)];
    render(<VisitComments customerId="c1" visitId="v1" variant="card" />);
    await screen.findByText('Comment 1');
    const head = document.querySelector('.vc-head') as HTMLButtonElement;
    fireEvent.click(head);
    expect(head.getAttribute('aria-expanded')).toBe('false');
    expect(document.querySelector('.vc-list')).toBeNull();
    fireEvent.click(head);
    expect(document.querySelector('.vc-list')).not.toBeNull();
  });

  describe('add box on request (the Dashboard\'s opened row)', () => {
    const Harness = ({ knownCount = 0 }: { knownCount?: number }) => {
      const [w, setW] = useState(false);
      return (<><button type="button" onClick={() => setW(true)}>Ask</button>
        <ul><VisitComments customerId="c1" visitId="v1" variant="story" writing={w} onWritingChange={setW} knownCount={knownCount} /></ul></>);
    };

    it('draws nothing for a visit with no comments until asked, then opens the box with Cancel', async () => {
      render(<Harness />);
      await waitFor(() => expect(calls.length).toBe(1));
      expect(screen.queryByText('Loading comments…')).toBeNull();
      expect(document.querySelector('.dfx-step--comments')).toBeNull();
      fireEvent.click(screen.getByText('Ask'));
      const box = await screen.findByLabelText('Add a comment');
      expect(document.activeElement).toBe(box);
      fireEvent.click(screen.getByText('Cancel'));
      expect(screen.queryByLabelText('Add a comment')).toBeNull();
      expect(document.querySelector('.dfx-step--comments')).toBeNull();
    });

    it('closes the box after a post and shows the new comment with Reply', async () => {
      render(<Harness />);
      await waitFor(() => expect(calls.length).toBe(1));
      fireEvent.click(screen.getByText('Ask'));
      fireEvent.change(await screen.findByLabelText('Add a comment'), { target: { value: 'Call them Thursday' } });
      fireEvent.click(screen.getByText('Post'));
      expect(await screen.findByText('Call them Thursday')).toBeTruthy();
      expect(screen.queryByLabelText('Add a comment')).toBeNull();
      fireEvent.click(screen.getByText('Reply'));
      expect(await screen.findByLabelText('Add a comment')).toBeTruthy();
    });

    it('keeps the box and the words when a post fails; Escape closes it', async () => {
      failPost = true;
      render(<Harness />);
      await waitFor(() => expect(calls.length).toBe(1));
      fireEvent.click(screen.getByText('Ask'));
      const box = await screen.findByLabelText('Add a comment');
      fireEvent.change(box, { target: { value: 'Hello' } });
      fireEvent.click(screen.getByText('Post'));
      expect(await screen.findByText('Nope')).toBeTruthy();
      expect((screen.getByLabelText('Add a comment') as HTMLTextAreaElement).value).toBe('Hello');
      fireEvent.keyDown(screen.getByLabelText('Add a comment'), { key: 'Escape' });
      expect(screen.queryByLabelText('Add a comment')).toBeNull();
    });

    it('shows existing comments without a box, and "Loading…" only when the list says there are some', async () => {
      thread = [mk(1)];
      render(<Harness knownCount={1} />);
      expect(screen.getByText('Loading comments…')).toBeTruthy();
      expect(await screen.findByText('Comment 1')).toBeTruthy();
      expect(screen.queryByLabelText('Add a comment')).toBeNull();
      expect(screen.getByText('Reply')).toBeTruthy();
    });

    it('offers no Reply to someone who may not comment', async () => {
      thread = [mk(1)]; canComment = false;
      render(<Harness knownCount={1} />);
      expect(await screen.findByText('Comment 1')).toBeTruthy();
      expect(screen.queryByText('Reply')).toBeNull();
    });

    it('opens a folded thread when asked to write', async () => {
      thread = [mk(1)];
      const Folded = () => { const [w, setW] = useState(false); return (<><button type="button" onClick={() => setW(true)}>Ask</button><VisitComments customerId="c1" visitId="v1" variant="card" startFolded writing={w} onWritingChange={setW} knownCount={1} /></>); };
      render(<Folded />);
      expect(await screen.findByText('Comment 1')).toBeTruthy(); // the folded preview line
      expect(screen.queryByLabelText('Add a comment')).toBeNull();
      fireEvent.click(screen.getByText('Ask'));
      expect(await screen.findByLabelText('Add a comment')).toBeTruthy();
    });

    describe('on a phone: the box is a bottom sheet', () => {
      const realMatch = window.matchMedia;
      beforeEach(() => {
        window.matchMedia = ((q: string) => ({ matches: true, media: q, addEventListener: () => {}, removeEventListener: () => {} })) as unknown as typeof window.matchMedia;
      });
      afterEach(() => { window.matchMedia = realMatch; document.body.removeAttribute('style'); });
      const PhoneHarness = () => {
        const [w, setW] = useState(false);
        return (<><button type="button" onClick={() => setW(true)}>Ask</button>
          <ul><VisitComments customerId="c1" visitId="v1" variant="story" writing={w} onWritingChange={setW} sheetTitle="Harbor Stone" /></ul></>);
      };

      it('opens "Comment on <customer>" over the page, focused and locked; a post closes it and the comment shows in the visit', async () => {
        render(<PhoneHarness />);
        await waitFor(() => expect(calls.length).toBe(1));
        fireEvent.click(screen.getByText('Ask'));
        const sheet = await screen.findByRole('dialog', { name: 'Comment on Harbor Stone' });
        const box = screen.getByLabelText('Add a comment');
        expect(sheet.contains(box)).toBe(true);
        expect(document.activeElement).toBe(box);
        expect(document.body.style.position).toBe('fixed');
        // nothing inline: the visit's step stays away while there's no comment
        expect(document.querySelector('.dfx-step--comments')).toBeNull();
        fireEvent.change(box, { target: { value: 'Thursday works' } });
        fireEvent.click(screen.getByText('Post'));
        expect(await screen.findByText('Thursday works')).toBeTruthy();
        expect(screen.queryByRole('dialog')).toBeNull();
        await waitFor(() => expect(document.body.style.position).toBe(''));
        expect(document.querySelector('.dfx-step--comments')).not.toBeNull();
        // Reply opens the sheet again, the comment staying in the visit behind it
        fireEvent.click(screen.getByText('Reply'));
        expect(await screen.findByRole('dialog', { name: 'Comment on Harbor Stone' })).toBeTruthy();
        expect(screen.getByText('Thursday works')).toBeTruthy();
      });

      it('a tap outside closes it only while nothing is typed; Esc and Cancel always do', async () => {
        render(<PhoneHarness />);
        await waitFor(() => expect(calls.length).toBe(1));
        fireEvent.click(screen.getByText('Ask'));
        await screen.findByRole('dialog');
        fireEvent.click(document.querySelector('.vc-sheet-backdrop') as Element);
        expect(screen.queryByRole('dialog')).toBeNull();

        fireEvent.click(screen.getByText('Ask'));
        fireEvent.change(await screen.findByLabelText('Add a comment'), { target: { value: 'Half a thought' } });
        fireEvent.click(document.querySelector('.vc-sheet-backdrop') as Element);
        expect(screen.getByRole('dialog')).toBeTruthy();
        expect((screen.getByLabelText('Add a comment') as HTMLTextAreaElement).value).toBe('Half a thought');
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
        expect(screen.queryByRole('dialog')).toBeNull();

        fireEvent.click(screen.getByText('Ask'));
        await screen.findByRole('dialog');
        fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Tab' });
        fireEvent.click(screen.getByText('Cancel'));
        expect(screen.queryByRole('dialog')).toBeNull();
      });

      it('a drag outside a text box that can scroll moves nothing behind it', async () => {
        render(<PhoneHarness />);
        await waitFor(() => expect(calls.length).toBe(1));
        fireEvent.click(screen.getByText('Ask'));
        const sheet = await screen.findByRole('dialog');
        const drag = (target: Element, from: number, to: number) => {
          target.dispatchEvent(new TouchEvent('touchstart', { bubbles: true, touches: [{ clientY: from } as Touch] }));
          const move = new TouchEvent('touchmove', { bubbles: true, cancelable: true, touches: [{ clientY: to } as Touch] });
          target.dispatchEvent(move);
          return move.defaultPrevented;
        };
        expect(drag(sheet, 100, 140)).toBe(true);
        const box = screen.getByLabelText('Add a comment') as HTMLTextAreaElement;
        expect(drag(box, 100, 140)).toBe(true); // a box with nothing to scroll is held too
        Object.defineProperty(box, 'scrollHeight', { value: 300, configurable: true });
        Object.defineProperty(box, 'clientHeight', { value: 100, configurable: true });
        box.scrollTop = 50;
        expect(drag(box, 100, 140)).toBe(false); // it scrolls itself
        box.scrollTop = 0;
        expect(drag(box, 100, 140)).toBe(true); // already at its top: pulling down moves nothing
      });
    });
  });
});
