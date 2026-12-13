// @vitest-environment jsdom
// The in-app camera: starts the back camera, takes a still and hands it back as a JPEG after Use photo; Retake goes back to the viewfinder;
// a blocked or missing camera says so and offers the phone's own camera, the library and Try again; Esc and ✕ close it and the stream stops.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import CameraCapture from './CameraCapture';

const stop = vi.fn();
const applyConstraints = vi.fn(async () => undefined);
let torchCapable = true;
const getUserMedia = vi.fn();
const makeStream = () => ({
  getTracks: () => [{ stop }],
  getVideoTracks: () => [{ stop, applyConstraints, getCapabilities: () => (torchCapable ? { torch: true } : {}) }]
});

beforeEach(() => {
  torchCapable = true;
  getUserMedia.mockImplementation(async () => makeStream());
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  HTMLMediaElement.prototype.play = vi.fn(async () => undefined);
  URL.createObjectURL = vi.fn(() => 'blob:shot');
  URL.revokeObjectURL = vi.fn();
  HTMLCanvasElement.prototype.getContext = vi.fn(() => ({ drawImage: vi.fn() })) as never;
  HTMLCanvasElement.prototype.toBlob = vi.fn(function (cb: BlobCallback) { cb(new Blob(['x'], { type: 'image/jpeg' })); }) as never;
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

const draw = () => {
  const onFile = vi.fn();
  const onClose = vi.fn();
  render(<CameraCapture onFile={onFile} onClose={onClose} />);
  return { onFile, onClose };
};
const live = async () => { await screen.findByRole('button', { name: 'Take photo' }); };
const giveVideoSize = () => {
  const v = document.querySelector('video')!;
  Object.defineProperty(v, 'videoWidth', { value: 1600, configurable: true });
  Object.defineProperty(v, 'videoHeight', { value: 1200, configurable: true });
};

describe('CameraCapture', () => {
  it('asks for the back camera and shows the viewfinder with its guide', async () => {
    draw();
    await live();
    expect(getUserMedia.mock.calls[0]![0].video.facingMode).toEqual({ ideal: 'environment' });
    expect(screen.getByText('Fit the whole receipt inside the corners')).toBeTruthy();
  });

  it('takes a photo, shows it for checking and hands back a JPEG on Use photo', async () => {
    const { onFile } = draw();
    await live();
    giveVideoSize();
    fireEvent.click(screen.getByRole('button', { name: 'Take photo' }));
    expect(await screen.findByText('Check the photo')).toBeTruthy();
    expect(screen.getByAltText('The photo you took')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Use photo' }));
    const file = onFile.mock.calls[0]![0] as File;
    expect(file.type).toBe('image/jpeg');
    expect(file.name).toMatch(/^receipt-\d{8}-\d{6}\.jpg$/);
  });

  it('does nothing when the camera has no picture yet', async () => {
    draw();
    await live();
    fireEvent.click(screen.getByRole('button', { name: 'Take photo' }));
    expect(screen.queryByText('Check the photo')).toBeNull();
  });

  it('Retake goes back to the viewfinder and a second shot replaces the first picture', async () => {
    draw();
    await live();
    giveVideoSize();
    fireEvent.click(screen.getByRole('button', { name: 'Take photo' }));
    await screen.findByText('Check the photo');
    fireEvent.click(screen.getByRole('button', { name: 'Retake' }));
    await live();
    fireEvent.click(screen.getByRole('button', { name: 'Take photo' }));
    await screen.findByText('Check the photo');
    expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:shot');
  });

  it('a shot that cannot be encoded leaves the viewfinder as it was', async () => {
    HTMLCanvasElement.prototype.toBlob = vi.fn(function (cb: BlobCallback) { cb(null); }) as never;
    draw();
    await live();
    giveVideoSize();
    fireEvent.click(screen.getByRole('button', { name: 'Take photo' }));
    expect(screen.queryByText('Check the photo')).toBeNull();
  });

  it('the flash button shows only where the camera has one, and flips', async () => {
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Flash off' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Flash on' })).toBeTruthy());
    expect(applyConstraints).toHaveBeenCalledWith({ advanced: [{ torch: true }] });
  });

  it('no flash button when the camera has none, and it goes away when the flash is refused', async () => {
    torchCapable = false;
    draw();
    await live();
    expect(screen.queryByRole('button', { name: /Flash/ })).toBeNull();
    cleanup();
    torchCapable = true;
    applyConstraints.mockRejectedValueOnce(new Error('no'));
    draw();
    fireEvent.click(await screen.findByRole('button', { name: 'Flash off' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: /Flash/ })).toBeNull());
  });

  it('says so and offers other ways in when the camera is blocked', async () => {
    getUserMedia.mockRejectedValue(new Error('denied'));
    const { onFile } = draw();
    expect((await screen.findByRole('alert')).textContent).toMatch(/camera isn’t available/);
    const input = document.querySelector('input[capture]') as HTMLInputElement;
    const click = vi.spyOn(input, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Use the phone camera' }));
    expect(click).toHaveBeenCalled();
    const picked = new File(['x'], 'r.jpg', { type: 'image/jpeg' });
    fireEvent.change(input, { target: { files: [picked] } });
    expect(onFile).toHaveBeenCalledWith(picked);
  });

  it('a browser with no camera support is the same blocked state, and Try again starts over', async () => {
    Object.defineProperty(navigator, 'mediaDevices', { value: undefined, configurable: true });
    draw();
    await screen.findByRole('alert');
    Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await live();
  });

  it('a photo can be chosen from the library, from the viewfinder or the blocked screen', async () => {
    const { onFile } = draw();
    await live();
    const lib = document.querySelector('input[type="file"]:not([capture])') as HTMLInputElement;
    const click = vi.spyOn(lib, 'click');
    fireEvent.click(screen.getByRole('button', { name: 'Choose from photo library' }));
    expect(click).toHaveBeenCalled();
    const picked = new File(['x'], 'a.png', { type: 'image/png' });
    fireEvent.change(lib, { target: { files: [picked] } });
    expect(onFile).toHaveBeenCalledWith(picked);
    fireEvent.change(lib, { target: { files: [] } });
    expect(onFile).toHaveBeenCalledTimes(1);
  });

  it('Esc and ✕ close it and the camera stops', async () => {
    const { onClose } = draw();
    await live();
    fireEvent.keyDown(window, { key: 'Escape' });
    fireEvent.click(screen.getByRole('button', { name: 'Close camera' }));
    expect(onClose).toHaveBeenCalledTimes(2);
    act(() => { cleanup(); });
    expect(stop).toHaveBeenCalled();
  });
});
