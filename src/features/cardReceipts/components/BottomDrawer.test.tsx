// @vitest-environment jsdom
// The phone's bottom drawer: Esc, the dimmed page and ✕ close it; a long or fast drag down on the handle closes it, a short one springs back;
// the page is locked while it is open and a finger outside its body can't scroll the page behind.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import BottomDrawer from './BottomDrawer';

afterEach(() => { cleanup(); });
const draw = () => {
  const onClose = vi.fn();
  render(<BottomDrawer title="Add receipt" onClose={onClose}><p>inside</p></BottomDrawer>);
  return onClose;
};
const grab = () => document.querySelector('.ccr-drawer-grab') as HTMLElement;
const sheet = () => screen.getByRole('dialog');

describe('BottomDrawer', () => {
  it('is a labelled dialog holding its children', () => {
    draw();
    expect(sheet().getAttribute('aria-label')).toBe('Add receipt');
    expect(screen.getByText('inside')).toBeTruthy();
  });

  it('closes on Esc, on ✕ and on a tap on the dimmed page', () => {
    const onClose = draw();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.keyDown(window, { key: 'a' });
    expect(onClose).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(document.querySelector('.ccr-drawer-scrim')!);
    expect(onClose).toHaveBeenCalledTimes(3);
  });

  it('a drag of more than 90px closes it', () => {
    const onClose = draw();
    fireEvent.pointerDown(grab(), { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(grab(), { clientY: 150, pointerId: 1 });
    expect(sheet().style.transform).toBe('translateY(50px)');
    fireEvent.pointerUp(grab(), { clientY: 220, pointerId: 1 });
    expect(onClose).toHaveBeenCalled();
  });

  it('a short, slow drag springs back without closing', () => {
    const onClose = draw();
    fireEvent.pointerDown(grab(), { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(grab(), { clientY: 120, pointerId: 1 });
    fireEvent.pointerUp(grab(), { clientY: 120, pointerId: 1 });
    expect(onClose).not.toHaveBeenCalled();
    expect(sheet().style.transform).toBe('');
  });

  it('never moves up with a drag upward', () => {
    draw();
    fireEvent.pointerDown(grab(), { clientY: 100, pointerId: 1 });
    fireEvent.pointerMove(grab(), { clientY: 40, pointerId: 1 });
    expect(sheet().style.transform).toBe('');
  });

  it('a finger outside the scrolling body is stopped; inside a body that scrolls it is not', () => {
    draw();
    const outside = new Event('touchmove', { bubbles: true, cancelable: true });
    document.querySelector('.ccr-drawer-scrim')!.dispatchEvent(outside);
    expect(outside.defaultPrevented).toBe(true);

    const body = document.querySelector('.ccr-drawer-body') as HTMLElement;
    Object.defineProperty(body, 'scrollHeight', { value: 500, configurable: true });
    Object.defineProperty(body, 'clientHeight', { value: 100, configurable: true });
    const inside = new Event('touchmove', { bubbles: true, cancelable: true });
    body.dispatchEvent(inside);
    expect(inside.defaultPrevented).toBe(false);
  });
  it('a quick flick of more than 30px closes it, a slow one of the same length does not', () => {
    const at = (type: 'pointerDown' | 'pointerUp', clientY: number, ms: number) => {
      const ev = createEvent[type](grab(), { clientY, pointerId: 1 });
      Object.defineProperty(ev, 'timeStamp', { value: ms });
      fireEvent(grab(), ev);
    };
    const onClose = draw();
    at('pointerDown', 100, 1000);
    at('pointerUp', 140, 1020);
    expect(onClose).toHaveBeenCalledTimes(1);
    at('pointerDown', 100, 1000);
    at('pointerUp', 140, 5000);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('lifting a finger that never went down does nothing, and a body that does not scroll does not let the page move', () => {
    const onClose = draw();
    fireEvent.pointerUp(grab(), { clientY: 300, pointerId: 1 });
    expect(onClose).not.toHaveBeenCalled();
    const body = document.querySelector('.ccr-drawer-body') as HTMLElement;
    const flat = new Event('touchmove', { bubbles: true, cancelable: true });
    body.dispatchEvent(flat);
    expect(flat.defaultPrevented).toBe(true);
  });
});
