import { useId, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { PlannerItem } from '../plannerSchedule';
import { customerIdOfStop, mapsAppsHere, MAPS_APP_LABELS, openDirections, readMapsApp, saveMapsApp, type MapsApp } from '../directions';
import './MapsAppRow.css';

/**
 * "Open in" under a stop's Directions: one compact row — "Open in  Google Maps ⌄" — that lists Google
 * Maps, Apple Maps (Apple devices only) and Waze when opened (design: claude.ai artifact
 * "Dashboard Calendar redesign"). The app a rep picks is remembered on this device and is what Directions
 * opens from then on; picking one opens the directions in it at once.
 */
export default function MapsAppRow({ item, onDone }: { item: PlannerItem; onDone: () => void }) {
    const [current, setCurrent] = useState<MapsApp>(() => readMapsApp());
    const [open, setOpen] = useState(false);
    const listId = useId();
    const customerId = customerIdOfStop(item);
    if (!customerId) return null;
    const choose = (app: MapsApp) => {
        saveMapsApp(app);
        setCurrent(app);
        setOpen(false);
        onDone();
        void openDirections(customerId, app);
    };
    return (
        <div className="pl-mapsapp" role="group" aria-label="Open directions in">
            <button
                type="button"
                className="pl-mapsapp-field"
                aria-haspopup="listbox"
                aria-expanded={open}
                aria-controls={open ? listId : undefined}
                aria-label={`Open directions in: ${MAPS_APP_LABELS[current]}`}
                onClick={() => setOpen(o => !o)}
                onKeyDown={e => { if (e.key === 'Escape' && open) { e.stopPropagation(); setOpen(false); } }}
            >
                <span className="pl-mapsapp-label">Open in</span>
                <span className="pl-mapsapp-value">{MAPS_APP_LABELS[current]}</span>
                <ChevronDown size={14} aria-hidden="true" className={open ? 'is-up' : undefined} />
            </button>
            {open && (
                <ul id={listId} className="pl-mapsapp-list" role="listbox" aria-label="Open directions in">
                    {mapsAppsHere().map((app) => (
                        <li key={app} role="option" aria-selected={app === current}>
                            <button type="button" className={`pl-mapsapp-opt${app === current ? ' is-on' : ''}`} onClick={() => choose(app)}>
                                <span>{MAPS_APP_LABELS[app]}</span>
                                {app === current && <Check size={14} aria-hidden="true" />}
                            </button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}
