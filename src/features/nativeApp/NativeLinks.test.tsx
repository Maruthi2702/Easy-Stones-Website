// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { MemoryRouter, useLocation } from 'react-router-dom';

const listeners: Array<(e: { url: string }) => void> = [];
let launchUrl: string | undefined;
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('@capacitor/app', () => ({
  App: {
    addListener: (_name: string, cb: (e: { url: string }) => void) => { listeners.push(cb); return Promise.resolve({ remove: () => undefined }); },
    getLaunchUrl: () => Promise.resolve(launchUrl ? { url: launchUrl } : undefined)
  }
}));
import NativeLinks from './NativeLinks';
import { OPEN_SALES_TAB_EVENT } from '../../utils/salesTabEvent';

const HOST = window.location.host;
const link = (p: string) => `https://${HOST}${p}`;
const Where = () => <span data-testid="where">{useLocation().pathname + useLocation().search}</span>;
const mount = () => render(<MemoryRouter initialEntries={['/sales']}><NativeLinks /><Where /></MemoryRouter>);

describe('NativeLinks', () => {
  afterEach(cleanup);
  beforeEach(() => { listeners.length = 0; launchUrl = undefined; sessionStorage.clear(); });

  it('a link that launched the app goes to its page, once per launch', async () => {
    launchUrl = link('/sales?tab=card_receipts');
    const first = mount();
    await waitFor(() => expect(first.getByTestId('where').textContent).toBe('/sales?tab=card_receipts'));
    first.unmount();
    // A page reload in the same launch: it must not jump back to the launch link.
    const again = render(<MemoryRouter initialEntries={['/sales?tab=dashboard']}><NativeLinks /><Where /></MemoryRouter>);
    await new Promise((r) => setTimeout(r, 20));
    expect(again.getByTestId('where').textContent).toBe('/sales?tab=dashboard');
  });

  it('a link tapped while the app runs goes there and asks the open Sales page for its tab', async () => {
    const asked: string[] = [];
    window.addEventListener(OPEN_SALES_TAB_EVENT, (e) => asked.push((e as CustomEvent<{ tab: string }>).detail.tab));
    const view = mount();
    await waitFor(() => expect(listeners).toHaveLength(1));
    listeners[0]!({ url: link('/sales?tab=card_receipts') });
    await waitFor(() => expect(view.getByTestId('where').textContent).toBe('/sales?tab=card_receipts'));
    expect(asked).toEqual(['card_receipts']);
  });

  it('ignores a link that is not ours', async () => {
    const view = mount();
    await waitFor(() => expect(listeners).toHaveLength(1));
    listeners[0]!({ url: 'https://evil.example/sales?tab=card_receipts' });
    await new Promise((r) => setTimeout(r, 20));
    expect(view.getByTestId('where').textContent).toBe('/sales');
  });
});
