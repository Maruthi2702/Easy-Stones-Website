// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { EasyExtras, KeptView } from './EasyViews';
import { initialState } from '../assistantMachine';
import type { Assistant } from '../useAssistant';

afterEach(() => cleanup());
const a = (over: Partial<Assistant['state']> = {}, extra: Partial<Assistant> = {}) =>
  ({ state: { ...initialState, ...over }, waitingReady: 0, close: vi.fn(), pickAction: vi.fn(), reviewWaiting: vi.fn(), pickCustomer: vi.fn(), openSearch: vi.fn(), ...extra }) as unknown as Assistant;

describe('Easy\'s parts of the screen', () => {
  it('draws nothing outside the greeting, the menu and the customer list', () => {
    const { container } = render(<EasyExtras a={a({ phase: 'confirm' })} />);
    expect(container.innerHTML).toBe('');
    expect(render(<EasyExtras a={a({ phase: 'greeting', easy: null })} />).container.innerHTML).toBe('');
  });
  it('the kept screen says words only, nothing saved, and Done closes it', () => {
    const view = a({ phase: 'kept' });
    render(<KeptView a={view} />);
    expect(screen.getByText(/as words only, never a recording/)).toBeTruthy();
    expect(screen.getByText(/Nothing is saved until you do/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(view.close).toHaveBeenCalled();
  });
});
