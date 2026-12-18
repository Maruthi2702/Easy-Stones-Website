// @vitest-environment jsdom
// The Route Planner renders: the map's pins, the Filter, Tools with a radius
// draw, Customers, Schedule, a customer opened with the map's actions, the
// "Schedule a visit" sheet, and the no-key notice. Google Maps is faked (the
// loader, the map — which reports its bounds once — and markers as buttons),
// and so is the API.
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, fireEvent, act, within } from '@testing-library/react';

const day = (offset: number) => { const d = new Date(); d.setDate(d.getDate() + offset); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const pins = [
  { _id: 'c1', company: 'Pacific Granite', city: 'Seattle', coordinates: { lat: 47.61, lng: -122.33 }, salesRep: 'u1', salesRepName: 'Krish', customerType: 'Fabricator', status: 'Onboarded', lastVisitAt: day(-2) },
  { _id: 'c2', company: 'Stone River', city: 'Bellevue', coordinates: { lat: 47.6, lng: -122.2 }, salesRep: 'u2', salesRepName: 'Rita', customerType: 'Contractor', status: 'Onboarded', lastVisitAt: day(-50) },
  { _id: 'c3', company: 'Harbor Floors', city: 'Seattle', coordinates: { lat: 47.65, lng: -122.35 }, customerType: '', status: 'New Lead' }
];
const schedule = [{ _id: 's1', customerId: { _id: 'c1', company: 'Pacific Granite' }, startTime: `${day(0)}T10:00:00.000`, endTime: `${day(0)}T10:45:00.000`, activityType: 'Visit', status: 'Scheduled', notes: 'Bring the binder' }];
const routes: [RegExp, unknown][] = [
  [/\/api\/customers\/map\/rep-counts/, { u1: 1, u2: 1, unassigned: 1 }],
  [/\/api\/customers\/map(\?|$)/, pins],
  [/\/api\/customers\/c1(\?|$)/, { ...pins[0], contactName: 'Vlad', visits: [], contacts: [] }],
  [/\/api\/salesreps/, { data: [{ _id: 'u1', name: 'Krish', username: 'krish', role: 'admin', isSalesRep: true }, { _id: 'u2', name: 'Rita', username: 'rita', role: 'sales_rep', isSalesRep: true, assignedLocations: ['Seattle'] }] }],
  [/\/api\/admin\/locations/, [{ name: 'Seattle' }]],
  [/\/api\/schedule/, schedule]
];
const calls: string[] = [];
const answer = (url: string) => {
  calls.push(url);
  const hit = routes.find(([re]) => re.test(url));
  return Promise.resolve(new Response(JSON.stringify(hit ? hit[1] : []), { status: 200, headers: { 'Content-Type': 'application/json' } }));
};
const sent: { url: string; body: string }[] = [];
vi.mock('../../api/authFetch', () => ({
  authFetch: (u: string, init?: { body?: string }) => { if (init?.body) sent.push({ url: u, body: init.body }); return answer(u); },
  resetSessionExpiredGuard() {}
}));

const gm = vi.hoisted(() => ({
  isLoaded: true,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  map: null as any
}));
vi.mock('@react-google-maps/api', async () => {
  const React = await import('react');
  const h = React.createElement;
  const ll = (lat: number, lng: number) => ({ lat: () => lat, lng: () => lng });
  const fakeMap = () => {
    const listeners: Record<string, ((e?: unknown) => void)[]> = {};
    gm.map = {
      listeners,
      addListener(name: string, fn: (e?: unknown) => void) { (listeners[name] ||= []).push(fn); if (name === 'idle') setTimeout(() => fn(), 0); return { name, fn }; },
      getBounds: () => ({ getNorthEast: () => ll(48.2, -121.5), getSouthWest: () => ll(47.0, -123.0) }),
      getCenter: () => null, panTo() {}, panBy() {}, setZoom() {}, setOptions() {}, getDiv: () => ({ clientHeight: 700 })
    };
    return gm.map;
  };
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  type P = any;
  return {
    useJsApiLoader: () => ({ isLoaded: gm.isLoaded, loadError: undefined }),
    GoogleMap: ({ mapContainerClassName, onLoad, children }: P) => {
      // eslint-disable-next-line react-hooks/exhaustive-deps
      React.useEffect(() => { onLoad?.(fakeMap()); }, []);
      return h('div', { className: mapContainerClassName }, children);
    },
    Marker: ({ title, onClick }: P) => h('button', { type: 'button', className: 'mk', title, onClick }),
    Polyline: () => null,
    TrafficLayer: () => null
  };
});
const googleFake = {
  maps: {
    Size: class { w: number; h: number; constructor(w: number, h: number) { this.w = w; this.h = h; } },
    Point: class { x: number; y: number; constructor(x: number, y: number) { this.x = x; this.y = y; } },
    SymbolPath: { CIRCLE: 0 },
    TravelMode: { DRIVING: 'DRIVING' },
    event: { trigger() {}, removeListener() {} },
    Circle: class { r: number; constructor(o: { radius: number }) { this.r = o.radius; } setRadius(r: number) { this.r = r; } getRadius() { return this.r; } setMap() {} },
    Polygon: class { setPath() {} setMap() {} }
  }
};
if (!Element.prototype.scrollTo) Element.prototype.scrollTo = function scrollTo() {};
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = function scrollIntoView() {};

const { RoutePlannerV2 } = await import('./index');

const ADMIN = {
  _id: 'u1', id: 'u1', username: 'krish', name: 'Krish', role: 'admin', isSalesRep: true, location: 'Seattle', assignedLocations: ['*'],
  permissions: ['view_route_planner', 'create_route_plan', 'edit_route_plan', 'delete_route_plan', 'view_customers', 'view_customer_profile', 'manage_customers']
};
const settle = async () => { for (let i = 0; i < 12; i++) await act(async () => { await new Promise((r) => setTimeout(r, 10)); }); };
const open = async (user: Record<string, unknown> = ADMIN) => {
  const r = render(<RoutePlannerV2 currentUser={user} theme="dark" onOpenCustomer={() => {}} onAddVisit={() => {}} onAddResource={() => {}} />);
  await settle();
  return r;
};
const marker = (name: string) => [...document.querySelectorAll('button.mk')].find((e) => e.getAttribute('title')?.startsWith(name)) as Element;
const mapEvent = (name: string, e?: unknown) => act(() => { gm.map.listeners[name]?.slice().forEach((fn: (e?: unknown) => void) => fn(e)); });
const at = (lat: number, lng: number) => ({ latLng: { lat: () => lat, lng: () => lng } });

beforeEach(() => {
  gm.isLoaded = true; calls.length = 0;
  vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', 'test-key');
  (window as unknown as { google: unknown }).google = googleFake;
  try { sessionStorage.clear(); localStorage.clear(); } catch { /* */ }
});
afterEach(() => { cleanup(); vi.unstubAllEnvs(); delete (window as unknown as { google?: unknown }).google; });

describe('Route Planner', () => {
  it('loads the checked reps’ customers and draws a pin for each', async () => {
    await open();
    expect(calls.some((u) => /\/api\/customers\/map\?reps=/.test(u))).toBe(true);
    for (const name of ['Pacific Granite', 'Stone River', 'Harbor Floors']) expect(marker(name)).toBeTruthy();
    expect(screen.getByLabelText('Plan day')).toBeTruthy();
  });

  it('opens the Filter with reps, types and visit ages', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Filter customers'));
    expect(screen.getByText('Filter by')).toBeTruthy();
    expect(screen.getByText('Sales reps')).toBeTruthy();
    expect(screen.getByText('Days since last visit')).toBeTruthy();
    // Reps are a dropdown (RepFilterPicker): its list holds Unassigned, then
    // the reps under their branch with a count, and stays open while ticking.
    const reps = screen.getByRole('button', { name: 'Sales reps' });
    expect(reps.textContent).toBe('All reps');
    expect(screen.queryByText('Unassigned')).toBeNull();
    fireEvent.click(reps);
    const unassigned = screen.getByRole('checkbox', { name: /Unassigned/ });
    expect(unassigned.getAttribute('aria-checked')).toBe('true');
    fireEvent.click(unassigned);
    expect(screen.getByRole('checkbox', { name: /Unassigned/ }).getAttribute('aria-checked')).toBe('false');
    expect(reps.textContent).toMatch(/^\d+ of \d+ reps$/);
  });

  it('Plan day: a radius draw selects and numbers the stops; Go schedules the day or opens it in Google Maps', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Plan day'));
    expect(screen.getByText('Nothing selected yet.')).toBeTruthy();
    fireEvent.click(screen.getByText('Radius'));
    mapEvent('mousedown', at(47.61, -122.3));
    mapEvent('mousemove', at(47.61, -122.05));
    mapEvent('mouseup');
    await settle();
    expect(screen.getByText('Customers (3)')).toBeTruthy();
    expect(screen.getByText('Stop 1')).toBeTruthy();
    fireEvent.click(screen.getByRole('tab', { name: /Go/ }));
    expect(screen.getByText(/Put 3 stops on/)).toBeTruthy();
    expect(screen.getByRole('link', { name: /Open in Google Maps/ }).getAttribute('href')).toMatch(/^https:\/\/www\.google\.com\/maps\/dir\/\?api=1/);
  });

  it('Tools: the Leads tab lists the found leads inside the drawn area', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Plan day'));
    fireEvent.click(screen.getByRole('tab', { name: /Leads \(0\)/ }));
    expect(screen.getByText(/Draw a Radius or Lasso/)).toBeTruthy();
    fireEvent.click(screen.getByText('Radius'));
    mapEvent('mousedown', at(47.61, -122.3));
    mapEvent('mousemove', at(47.61, -122.05));
    mapEvent('mouseup');
    await settle();
    expect(screen.getByText('No leads in this area yet. Search above to find some.')).toBeTruthy();
    expect(screen.getByLabelText('Search for leads inside the drawn area')).toBeTruthy();
  });

  it('Customers and Schedule panels', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Customers'));
    expect(screen.getByPlaceholderText('Search by name, city, or sales rep')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Schedule'));
    expect(screen.getByText('Bring the binder')).toBeTruthy();
    expect(screen.getByText('1 today')).toBeTruthy();
  });

  it('a pin opens the shared customer panel with the map’s actions, and Add to calendar opens the sheet', async () => {
    await open();
    fireEvent.click(marker('Pacific Granite'));
    await settle();
    expect(screen.getByText('Reschedule')).toBeTruthy();
    expect(screen.getByText('Remove from calendar')).toBeTruthy();
    cleanup();
    await open();
    fireEvent.click(marker('Harbor Floors'));
    await settle();
    fireEvent.click(screen.getByText('Add to calendar'));
    await settle();
    expect(screen.getByText('Schedule a visit')).toBeTruthy();
  });

  it('without a Maps key it says so instead of drawing a map', async () => {
    vi.stubEnv('VITE_GOOGLE_MAPS_API_KEY', '');
    await open();
    expect(screen.getByText('The map needs a Google Maps key')).toBeTruthy();
  });
});

// The phone's Find new leads (leadsPhone/): ⋯ → Find new leads opens a search bar at the top and
// a sheet of results at the bottom. Places is faked: it answers with whatever `placesAnswer` holds.
describe('Route Planner: Find new leads on a phone', () => {
  const place = (id: string, name: string, lat: number, lng: number, phone = '') => ({
    id, displayName: name, formattedAddress: `1 ${name} St, Kent, WA`, internationalPhoneNumber: phone, types: ['countertop_store'],
    location: { lat: () => lat, lng: () => lng },
    addressComponents: [{ longText: 'Kent', shortText: 'Kent', types: ['locality'] }]
  });
  let placesAnswer: unknown[] = [];
  const searches: unknown[] = [];
  beforeEach(() => {
    placesAnswer = [];
    searches.length = 0;
    (window as unknown as { google: { maps: Record<string, unknown> } }).google.maps.importLibrary = async () => ({
      Place: { searchByText: async (req: unknown) => { searches.push(req); return { places: placesAnswer }; } }
    });
  });
  const openLeads = async () => {
    await open();
    fireEvent.click(screen.getByLabelText('More map options'));
    fireEvent.click(screen.getByText('Find new leads'));
    await settle();
  };
  const searchFor = async (text: string) => {
    const box = screen.getByLabelText('Search for new leads by business type');
    fireEvent.change(box, { target: { value: text } });
    fireEvent.keyDown(box, { key: 'Enter' });
    await settle();
  };

  it('opens a search bar under the top edge, not an input inside the menu', async () => {
    await openLeads();
    expect(screen.getByTestId('leads-phone')).toBeTruthy();
    expect(screen.getByText(/the map area on screen/)).toBeTruthy();
    expect(screen.queryByRole('menu')).toBeNull();
    expect((screen.getByLabelText('Search for new leads by business type') as HTMLInputElement).className).toContain('no-capitalize');
  });

  it('lists what it finds nearest first, and saving keeps the lead on the list as Saved', async () => {
    placesAnswer = [place('p2', 'Far Stone', 47.9, -122.3, '(206) 555-0100'), place('p1', 'Near Stone', 47.601, -122.3)];
    await openLeads();
    await searchFor('countertops');
    expect(screen.getByText('2 leads')).toBeTruthy();
    const names = [...document.querySelectorAll('.lp-nm b')].map((e) => e.textContent);
    expect(names.length).toBe(2);
    expect(searches.length).toBe(1);
    expect(document.querySelectorAll('a[href^="tel:"]').length).toBe(1);
    const before = calls.length;
    fireEvent.click(screen.getByLabelText('Save Far Stone as a lead'));
    await settle();
    expect(calls.length).toBeGreaterThan(before);
    expect(screen.getByText('Saved')).toBeTruthy();
    expect(screen.getByText('Far Stone')).toBeTruthy();
  });

  it('opens one lead’s card from its row and goes back to the list', async () => {
    placesAnswer = [place('p1', 'Near Stone', 47.601, -122.3, '(206) 555-0100')];
    await openLeads();
    await searchFor('countertops');
    fireEvent.click(screen.getByText('Near Stone'));
    expect(screen.getByRole('heading', { name: 'Near Stone' })).toBeTruthy();
    expect(screen.getByText('Directions')).toBeTruthy();
    fireEvent.click(screen.getByText('1 lead'));
    expect(screen.getByText('this map area', { exact: false })).toBeTruthy();
  });

  it('says so when nothing matched, and offers another word', async () => {
    await openLeads();
    await searchFor('countertops');
    expect(screen.getByText('No “countertops” found here')).toBeTruthy();
    expect(screen.getByText('stone fabricator')).toBeTruthy();
  });

  // A map the fake can answer questions about: where its centre is and how wide it shows.
  const mapShowing = (widthDeg: number) => {
    gm.map.getCenter = () => ({ lat: () => 47.6, lng: () => -122.3 });
    gm.map.getZoom = () => 13;
    gm.map.getBounds = () => ({ getNorthEast: () => ({ lat: () => 47.7, lng: () => -122.3 + widthDeg / 2 }), getSouthWest: () => ({ lat: () => 47.5, lng: () => -122.3 - widthDeg / 2 }) });
  };
  const milesAcross = (req: unknown) => {
    const b = (req as { locationRestriction: { east: number; west: number } }).locationRestriction;
    return (b.east - b.west) * 69 * Math.cos((47.6 * Math.PI) / 180);
  };

  it('never asks the rep to zoom: a map wider than 10 miles searches a 10 mile box around its centre', async () => {
    placesAnswer = [place('p1', 'Near Stone', 47.601, -122.3)];
    await openLeads();
    mapShowing(1.5);
    await searchFor('countertops');
    expect(screen.queryByText(/Zoom in/)).toBeNull();
    expect(searches.length).toBe(1);
    expect(milesAcross(searches[0])).toBeCloseTo(10, 0);
    expect(screen.getByText('1 lead')).toBeTruthy();
    expect(screen.getByText('countertops · 10 mi around the map centre')).toBeTruthy();
  });

  it('a map no wider than 10 miles searches what is on screen', async () => {
    placesAnswer = [place('p1', 'Near Stone', 47.601, -122.3)];
    await openLeads();
    mapShowing(0.08);
    await searchFor('countertops');
    expect(screen.getByText('countertops · this map area')).toBeTruthy();
  });

  it('Search wider fits the map to 25 miles, searches there, and stops offering at 50', async () => {
    placesAnswer = [place('p1', 'Near Stone', 47.601, -122.3)];
    await openLeads();
    mapShowing(1.5);
    const fits: unknown[] = [];
    gm.map.fitBounds = (box: unknown) => { fits.push(box); };
    await searchFor('countertops');
    fireEvent.click(screen.getByText('Not finding enough? Search wider · 25 mi'));
    await settle();
    expect(fits.length).toBe(1);
    expect(searches.length).toBe(2);
    expect(milesAcross(searches[1])).toBeCloseTo(25, 0);
    fireEvent.click(screen.getByText('Not finding enough? Search wider · 50 mi'));
    await settle();
    expect(milesAcross(searches[2])).toBeCloseTo(50, 0);
    expect(screen.queryByText(/Search wider/)).toBeNull();
  });

  it('✕ closes it and takes the pins off the map', async () => {
    placesAnswer = [place('p1', 'Near Stone', 47.601, -122.3)];
    await openLeads();
    await searchFor('countertops');
    expect(marker('Near Stone')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Close lead search'));
    await settle();
    expect(screen.queryByTestId('leads-phone')).toBeNull();
    expect(marker('Near Stone')).toBeFalsy();
  });
});

// Phase 2: one open panel, Plan day's three steps, the bar after a draw, the Filter's live count,
// the phone sheet's handle and the booked day on the map.
describe('Route Planner: Plan day', () => {
  const drawAll = async () => {
    fireEvent.click(screen.getByText('Radius'));
    mapEvent('mousedown', at(47.61, -122.3));
    mapEvent('mousemove', at(47.61, -122.05));
    mapEvent('mouseup');
    await settle();
  };
  // A circle around Stone River only (0.5 mile).
  const drawStoneRiver = async () => {
    fireEvent.click(screen.getByText('Radius'));
    mapEvent('mousedown', at(47.6, -122.2));
    mapEvent('mousemove', at(47.6, -122.19));
    mapEvent('mouseup');
    await settle();
  };

  it('keeps one panel open at a time', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Filter customers'));
    expect(screen.getByText('Filter by')).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Plan day'));
    expect(screen.queryByText('Filter by')).toBeNull();
    expect(screen.getByRole('tablist', { name: 'Plan day steps' })).toBeTruthy();
    fireEvent.click(screen.getByLabelText('Customers'));
    expect(screen.queryByRole('tablist', { name: 'Plan day steps' })).toBeNull();
    expect(screen.getByPlaceholderText('Search by name, city, or sales rep')).toBeTruthy();
  });

  it('opens on Pick, and Order and Go wait for a selection', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Plan day'));
    expect((screen.getByRole('tab', { name: /Order/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('tab', { name: /Go/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: /Next: order stops/ }) as HTMLButtonElement).disabled).toBe(true);
    await drawAll();
    expect((screen.getByRole('tab', { name: /Order/ }) as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(screen.getByRole('button', { name: /Next: order stops \(3\)/ }));
    expect(screen.getAllByRole('button', { name: /^Move .* earlier$/ })).toHaveLength(3);
    fireEvent.click(screen.getByRole('button', { name: /Next: schedule or go/ }));
    expect(screen.getByText(/Put 3 stops on/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getAllByRole('button', { name: /^Move .* earlier$/ })).toHaveLength(3);
  });

  it('Order: Re-optimize puts the stops back after one was moved by hand', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Plan day'));
    await drawAll();
    fireEvent.click(screen.getByRole('tab', { name: /Order/ }));
    const reopt = () => screen.getByRole('button', { name: /Re-optimize/ }) as HTMLButtonElement;
    expect(reopt().disabled).toBe(true);
    const names = () => screen.getAllByText(/^Stop \d$/).map(n => n.closest('.rpv2-panel-list-row')!.querySelector('.rpv2-panel-list-name')!.textContent);
    const before = names();
    fireEvent.click(screen.getAllByRole('button', { name: /^Move .* later$/ })[0]);
    expect(reopt().disabled).toBe(false);
    expect(names()).not.toEqual(before);
    fireEvent.click(reopt());
    expect(names()).toEqual(before);
    expect(reopt().disabled).toBe(true);
  });

  it('after a draw with Plan day closed, a bar says how many were caught and reopens it', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Plan day'));
    await drawAll();
    expect(screen.queryByText('3 customers selected')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.getByText('3 customers selected')).toBeTruthy();
    fireEvent.click(within(document.querySelector('.rpv2-selbar') as HTMLElement).getByRole('button', { name: /Plan day/ }));
    expect(screen.getByRole('tablist', { name: 'Plan day steps' })).toBeTruthy();
    expect(screen.queryByText('3 customers selected')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    fireEvent.click(screen.getByRole('button', { name: 'Clear the selection' }));
    expect(screen.queryByText('3 customers selected')).toBeNull();
  });

  it('Filter says how many customers it leaves on the map', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Filter customers'));
    expect(screen.getByRole('button', { name: 'Show 3 customers' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Show 3 customers' }));
    expect(screen.queryByText('Filter by')).toBeNull();
  });

  it('the phone sheet handle steps the panel between heights with the keyboard', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Filter customers'));
    const panel = document.querySelector('[data-dialog="filters"]') as HTMLElement;
    const handle = panel.querySelector('.rpv2-sheet-handle') as HTMLElement;
    expect(panel.dataset.snap).toBe('half');
    fireEvent.keyDown(handle, { key: 'Enter' });
    expect(panel.dataset.snap).toBe('full');
    fireEvent.keyDown(handle, { key: 'Enter' });
    expect(panel.dataset.snap).toBe('half');
  });

  it('Plan day drops to peek while a draw is armed, so the map is there to draw on', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Plan day'));
    const panel = document.querySelector('[data-dialog="tools"]') as HTMLElement;
    expect(panel.dataset.snap).toBe('half');
    fireEvent.click(screen.getByText('Radius'));
    expect(panel.dataset.snap).toBe('peek');
    fireEvent.click(screen.getByText('Radius'));
    expect(panel.dataset.snap).toBe('half');
  });

  it('Go: shows what is already booked that day on the map, not what is in the plan', async () => {
    await open();
    expect(document.querySelector('button.mk[title*="already booked"]')).toBeNull();
    fireEvent.click(screen.getByLabelText('Plan day'));
    // The calendar has Pacific Granite at 10:00 today; the plan holds only Stone River.
    await drawStoneRiver();
    fireEvent.click(screen.getByRole('tab', { name: /Go/ }));
    const toggle = screen.getByRole('button', { name: /what.s booked that day/ }) as HTMLButtonElement;
    expect(toggle.disabled).toBe(false);
    expect(toggle.textContent).toContain('1');
    fireEvent.click(toggle);
    const booked = document.querySelector('button.mk[title*="already booked"]');
    expect(booked?.getAttribute('title')).toBe('10:00 · Pacific Granite (already booked)');
    fireEvent.click(screen.getByRole('button', { name: /what.s booked that day/ }));
    expect(document.querySelector('button.mk[title*="already booked"]')).toBeNull();
  });

  it('Go: a day whose only booking is already in the plan has nothing to show', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Plan day'));
    await drawAll();
    fireEvent.click(screen.getByRole('tab', { name: /Go/ }));
    expect((screen.getByRole('button', { name: /what.s booked that day/ }) as HTMLButtonElement).disabled).toBe(true);
  });
});

// Phase 3: the Visit schedule on the map (quick chips, Due colours), Plan my day, and the Leads panel.
describe('Route Planner: due visits, Plan my day and Leads', () => {
  const weekAnswer = (items: Record<string, unknown>[], onLeave = false) => ({
    today: day(0), canViewTeam: false,
    people: [{ id: 'u1', name: 'Krish', branch: 'Seattle', today: day(0), week: { start: day(-3), end: day(3) }, you: true, canRemind: false, onLeave, daysOff: [], summary: {}, lastWeek: {}, items, notDue: 0 }]
  });
  const item = (customerId: string, status: string, extra: Record<string, unknown> = {}) => ({ customerId, company: customerId, status, dueOn: day(1), daysOverdue: status === 'overdue' ? 6 : 0, plannedOn: '', ...extra });
  const withWeek = (answer: unknown) => { routes.unshift([/\/api\/visit-cadence\/week/, answer]); };
  afterEach(() => { while (routes[0] && String(routes[0][0]).includes('visit-cadence')) routes.shift(); });
  const chipButton = (name: RegExp) => screen.getByRole('button', { name });

  it('shows who is due this week as chips, with counts, and a chip narrows the pins', async () => {
    withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'due')]));
    await open();
    expect(calls.some((u) => /\/api\/visit-cadence\/week\?reps=/.test(u))).toBe(true);
    expect(chipButton(/^Due this week/).textContent).toContain('2');
    expect(chipButton(/^Overdue/).textContent).toContain('1');
    expect(chipButton(/^Not planned/).textContent).toContain('2');
    fireEvent.click(chipButton(/^Overdue/));
    await settle();
    expect(marker('Stone River')).toBeTruthy();
    expect(marker('Pacific Granite')).toBeUndefined();
    expect(chipButton(/^Overdue/).getAttribute('aria-pressed')).toBe('true');
    fireEvent.click(chipButton(/^Overdue/));
    await settle();
    expect(marker('Pacific Granite')).toBeTruthy();
  });

  it('a customer with a visit already planned this week is not "Not planned"', async () => {
    withWeek(weekAnswer([item('c2', 'overdue', { plannedOn: day(2) }), item('c1', 'due')]));
    await open();
    expect(chipButton(/^Not planned/).textContent).toContain('1');
  });

  it('without the schedule there are no due chips — only Never visited and Plan my day', async () => {
    await open();
    expect(screen.queryByRole('button', { name: /^Due this week/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /^Overdue/ })).toBeNull();
    expect(chipButton(/^Never visited/).textContent).toContain('1');
    expect(chipButton(/Plan my day/)).toBeTruthy();
  });

  describe('on a phone', () => {
    const realMatchMedia = window.matchMedia;
    beforeEach(() => {
      window.matchMedia = ((query: string) => ({ matches: query.includes('720'), media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {}, onchange: null, dispatchEvent: () => false })) as unknown as typeof window.matchMedia;
    });
    afterEach(() => { window.matchMedia = realMatchMedia; });

    it('keeps the chips behind one icon that says how many are due', async () => {
      withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'due')]));
      await open();
      // No row of chips on the map, one icon with the count.
      expect(screen.queryByRole('button', { name: /^Overdue/ })).toBeNull();
      expect(screen.queryByRole('button', { name: /Plan my day/ })).toBeNull();
      const icon = screen.getByRole('button', { name: /^Due visits, 2 due this week/ });
      expect(icon.getAttribute('aria-expanded')).toBe('false');
      fireEvent.click(icon);
      expect(icon.getAttribute('aria-expanded')).toBe('true');
      expect(screen.getByRole('button', { name: /Plan my day/ })).toBeTruthy();
      expect(screen.getByRole('button', { name: /Overdue/ }).textContent).toContain('1');
    });

    it('a chip picked from the card narrows the map, closes the card and shows a pill that clears it', async () => {
      withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'due')]));
      await open();
      fireEvent.click(screen.getByRole('button', { name: /^Due visits/ }));
      fireEvent.click(screen.getByRole('button', { name: /Overdue/ }));
      await settle();
      expect(marker('Stone River')).toBeTruthy();
      expect(marker('Pacific Granite')).toBeUndefined();
      expect(screen.getByRole('button', { name: /^Due visits/ }).getAttribute('aria-expanded')).toBe('false');
      const pill = screen.getByRole('button', { name: /Overdue, 1\. Clear/ });
      fireEvent.click(pill);
      await settle();
      expect(marker('Pacific Granite')).toBeTruthy();
      expect(screen.queryByRole('button', { name: /Overdue, 1\. Clear/ })).toBeNull();
    });

    it('Plan my day from the card opens Plan day on Order', async () => {
      withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'due')]));
      await open();
      fireEvent.click(screen.getByRole('button', { name: /^Due visits/ }));
      fireEvent.click(screen.getByRole('button', { name: /Plan my day/ }));
      await settle();
      expect(screen.getByRole('tab', { name: /Order/ }).getAttribute('aria-selected')).toBe('true');
    });

    it('Customers does not raise the keyboard when the sheet opens', async () => {
      await open();
      fireEvent.click(screen.getByLabelText('Customers'));
      expect(document.activeElement).not.toBe(screen.getByLabelText('Search customers by name, city, or sales rep'));
    });
  });

  it('a rep on leave has nobody due', async () => {
    withWeek(weekAnswer([item('c2', 'overdue')], true));
    await open();
    expect(screen.queryByRole('button', { name: /^Due this week/ })).toBeNull();
  });

  it('Filter: a Due colour switch and key appear with the schedule, and not without it', async () => {
    withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'done')]));
    await open();
    fireEvent.click(screen.getByLabelText('Filter customers'));
    const due = screen.getByRole('button', { name: 'Due' });
    expect(due.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(due);
    expect(screen.getByRole('button', { name: 'Due' }).getAttribute('aria-pressed')).toBe('true');
    const key = screen.getByRole('list', { name: 'Due this week' });
    expect(within(key).getByText('Overdue').nextSibling?.textContent).toBe('1');
    expect(within(key).getByText('Visited this week').nextSibling?.textContent).toBe('1');
    cleanup();
    routes.shift();
    await open();
    fireEvent.click(screen.getByLabelText('Filter customers'));
    expect(screen.queryByRole('button', { name: 'Due' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Last visit' })).toBeTruthy();
  });

  it('Plan my day picks the due customers and opens Plan day on Order', async () => {
    withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'due')]));
    await open();
    fireEvent.click(chipButton(/Plan my day/));
    await settle();
    expect(screen.getByRole('tab', { name: /Order/ }).getAttribute('aria-selected')).toBe('true');
    expect(screen.getByText(/2 stops · about/)).toBeTruthy();
    expect(screen.getByText(/2 customers · 1 overdue/)).toBeTruthy();
    // Closed and reopened by hand, Plan day starts on Pick again.
    fireEvent.click(screen.getByLabelText('Plan day'));
    fireEvent.click(screen.getByLabelText('Plan day'));
    expect(screen.getByRole('tab', { name: /Pick/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('the day summary and the Plan my day note switch to road miles once Google answers for the stops', async () => {
    withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'due')]));
    // No start point in the test, so two stops are one hop between them: 10 miles by road.
    const body = { routes: [{ polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' }, legs: [{ distanceMeters: 16093.44, duration: '1500s' }] }] };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(body)))));
    try {
      await open();
      fireEvent.click(chipButton(/Plan my day/));
      await settle();
      expect(screen.getByText('2 stops · 10 mi by road')).toBeTruthy();
      expect(screen.getByText(/2 customers · 1 overdue · 10 mi by road · ends /)).toBeTruthy();
      expect(screen.queryByText(/about/)).toBeNull();
    } finally { vi.unstubAllGlobals(); }
  });

  it('Plan my day drops the stop that does not fit by road before 5 PM and says so', async () => {
    withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'due')]));
    // The two stops are close by line, but the road between them takes ten hours.
    const body = { routes: [{ polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' }, legs: [{ distanceMeters: 160934.4, duration: '36000s' }] }] };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(body)))));
    try {
      await open();
      fireEvent.click(chipButton(/Plan my day/));
      await settle();
      expect(screen.getByText(/^1 customer · .*by road · ends .* · 1 more due, left for another day/)).toBeTruthy();
      expect(screen.getByText('1 stop · about 0 mi')).toBeTruthy();
    } finally { vi.unstubAllGlobals(); }
  });

  it('booking the day puts the stops on the calendar at the road\'s times and miles', async () => {
    withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'due')]));
    const body = { routes: [{ polyline: { encodedPolyline: '_p~iF~ps|U_ulLnnqC' }, legs: [{ distanceMeters: 16093.44, duration: '1500s' }] }] };
    vi.stubGlobal('fetch', vi.fn(() => Promise.resolve(new Response(JSON.stringify(body)))));
    sent.length = 0;
    try {
      await open();
      fireEvent.click(chipButton(/Plan my day/));
      await settle();
      expect(screen.getByText('2 stops · 10 mi by road')).toBeTruthy();
      fireEvent.click(screen.getByRole('tab', { name: /Go/ }));
      fireEvent.click(screen.getByText(/^Put 2 stops on/));
      await settle();
      const bulk = sent.find(call => /\/api\/schedule\/bulk/.test(call.url));
      expect(bulk).toBeTruthy();
      const [first, second] = JSON.parse(bulk!.body).items as { startTime: string; endTime: string; notes: string }[];
      // 25 minutes of road between the two stops (the straight-line estimate would not give 25), and the road's miles in the note.
      expect((new Date(second.startTime).getTime() - new Date(first.endTime).getTime()) / 60000).toBe(25);
      expect(second.notes).toBe('Stop 2 · 10 mi from previous');
    } finally { vi.unstubAllGlobals(); }
  });

  it('Plan my day leaves out customers already planned and ones that are done', async () => {
    withWeek(weekAnswer([item('c2', 'overdue', { plannedOn: day(1) }), item('c1', 'done')]));
    await open();
    fireEvent.click(chipButton(/Plan my day/));
    await settle();
    expect(screen.getByText(/Nobody on the map is due a visit/)).toBeTruthy();
    expect(screen.queryByRole('tab', { name: /Order/, selected: true })).toBeNull();
  });

  it('Plan my day with no schedule uses the oldest visits and says so', async () => {
    await open();
    fireEvent.click(chipButton(/Plan my day/));
    await settle();
    expect(screen.getByText(/1 customer · about/)).toBeTruthy();
    expect(screen.getByText(/by oldest visit \(no visit schedule\)/)).toBeTruthy();
    expect(screen.getByText(/1 stop · about/)).toBeTruthy();
  });

  it('Customers: Due first and a due pill appear with the schedule; the open customer says how due it is', async () => {
    withWeek(weekAnswer([item('c2', 'overdue'), item('c1', 'due')]));
    await open();
    fireEvent.click(screen.getByLabelText('Customers'));
    fireEvent.click(screen.getByRole('button', { name: 'Due first' }));
    const names = [...document.querySelectorAll('[data-dialog="customers"] .rpv2-panel-list-name')].map((e) => e.textContent);
    expect(names).toEqual(['Stone River', 'Pacific Granite', 'Harbor Floors']);
    expect(screen.getByText('Overdue by 6 days')).toBeTruthy();
    fireEvent.click(screen.getByText('Stone River'));
    await settle();
    expect(screen.getAllByText('Overdue by 6 days').length).toBeGreaterThan(0);
  });

  it('Customers: no Due first sort without the schedule', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Customers'));
    expect(screen.queryByRole('button', { name: 'Due first' })).toBeNull();
  });

  it('Plan day\'s Pick step offers the same shortcut while nothing is selected', async () => {
    await open();
    fireEvent.click(screen.getByLabelText('Plan day'));
    fireEvent.click(screen.getByRole('button', { name: /Plan my day for me/ }));
    await settle();
    expect(screen.getByRole('tab', { name: /Order/ }).getAttribute('aria-selected')).toBe('true');
  });

  describe('Leads panel', () => {
    const searches: { textQuery?: string }[] = [];
    beforeEach(() => {
      searches.length = 0;
      (window as unknown as { google: { maps: Record<string, unknown> } }).google.maps.importLibrary = async () => ({
        Place: {
          searchByText: async (req: { textQuery: string }) => {
            searches.push(req);
            return { places: [
              { id: 'p1', displayName: 'Harbor Floors', formattedAddress: '1 Harbor St, Seattle', internationalPhoneNumber: '+1 206 555 0100', types: ['store'], location: { lat: () => 47.65, lng: () => -122.35 }, addressComponents: [] },
              { id: 'p2', displayName: 'New Stone Co', formattedAddress: '9 Far St, Kent', internationalPhoneNumber: '+1 253 555 0188', types: ['store'], location: { lat: () => 47.38, lng: () => -122.23 }, addressComponents: [] }
            ] };
          }
        }
      });
    });

    const openPanel = async () => {
      await open();
      fireEvent.click(screen.getByLabelText('Find leads'));
      await settle();
      return document.querySelector('[data-dialog="leads"]') as HTMLElement;
    };

    it('opens from the rail with a search box, one preset per customer type and the Saved tab', async () => {
      const panel = await openPanel();
      expect(panel).toBeTruthy();
      expect(within(panel).getByLabelText('Search for new leads by business type')).toBeTruthy();
      for (const label of ['Fabricators', 'Builders', 'Contractors', 'Designers', 'Dealers', 'Floor covering']) expect(within(panel).getByRole('button', { name: label })).toBeTruthy();
      expect(within(panel).getByRole('tab', { name: 'Results (0)' })).toBeTruthy();
      expect(within(panel).getByRole('tab', { name: 'Saved (1)' })).toBeTruthy();
    });

    it('a preset searches the map for that kind of business; results show distance, Call and Save, and mark places that are already customers', async () => {
      const panel = await openPanel();
      fireEvent.click(within(panel).getByRole('button', { name: 'Fabricators' }));
      await settle();
      expect(searches.map((q) => q.textQuery)).toEqual(['countertop fabricator']);
      expect(within(panel).getByRole('tab', { name: 'Results (2)' })).toBeTruthy();
      // Harbor Floors is a customer already (a saved lead): marked, nothing to save. The other can be called and saved.
      expect(within(panel).getByText('Customer')).toBeTruthy();
      expect(within(panel).queryByLabelText('Save Harbor Floors as a lead')).toBeNull();
      expect(within(panel).getByLabelText('Save New Stone Co as a lead')).toBeTruthy();
      expect(within(panel).getByLabelText('Call New Stone Co').getAttribute('href')).toBe('tel:+12535550188');
      // A customer goes last.
      const names = [...panel.querySelectorAll('.rpv2-panel-list-name')].map((e) => e.textContent);
      expect(names).toEqual(['New Stone Co', 'Harbor Floors']);
    });

    it('Saved lists the New Lead customers and one tap opens the customer', async () => {
      const panel = await openPanel();
      fireEvent.click(within(panel).getByRole('tab', { name: 'Saved (1)' }));
      expect(within(panel).getByText('Harbor Floors')).toBeTruthy();
      fireEvent.click(within(panel).getByLabelText('Show Harbor Floors on the map'));
      await settle();
      expect(screen.getByText('Add to calendar')).toBeTruthy();
    });

    it('is one panel in the column: opening Filter puts it away', async () => {
      await openPanel();
      fireEvent.click(screen.getByLabelText('Filter customers'));
      expect(document.querySelector('[data-dialog="leads"]')).toBeNull();
      expect(document.querySelector('[data-dialog="filters"]')).toBeTruthy();
    });
  });
});
