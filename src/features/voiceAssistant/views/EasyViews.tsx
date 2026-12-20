import { Clock, MapPin, Search, WifiOff } from 'lucide-react';
import type { Assistant } from '../useAssistant';

/**
 * Easy's own parts of the conversation screen (2026-12-20): what can be TAPPED instead of said at the greeting and the menu (the
 * actions, and the visits waiting to be checked), the customer list (stops not logged first, then the nearest), and the screen shown
 * when there is no signal. Everything said is also on a button, so Easy works muted, in a loud room, or for someone who can't speak.
 */
export function EasyExtras({ a }: { a: Assistant }) {
  const s = a.state;
  if ((s.phase === 'greeting' || s.phase === 'menu') && s.easy) {
    return (
      <div className="va-after va-choices" role="group" aria-label="What Easy can do">
        {s.easy.actions.map((act) => (
          <button key={act.id} type="button" className="va-choice" onClick={() => a.pickAction(act.id)}>{act.label}</button>
        ))}
        {a.waitingReady > 0 && (
          <button type="button" className="va-choice va-choice-wait" onClick={a.reviewWaiting}>
            <Clock size={14} aria-hidden="true" />Check {a.waitingReady === 1 ? 'the waiting visit' : `${a.waitingReady} waiting visits`}
          </button>
        )}
      </div>
    );
  }
  if (s.phase === 'customers') {
    return (
      <div className="va-after va-cards" aria-label="Customers to choose from">
        {s.candidates.map((c, i) => (
          <button key={c.id} type="button" className="va-card va-in" style={{ ['--i' as string]: i }} onClick={() => a.pickCustomer(c)}>
            <span className="va-card-name"><b className="va-num">{i + 1}</b>{c.label}</span>
            <span className="va-card-city">{c.city || 'No city on file'}</span>
            {c.note && <span className="va-card-note"><MapPin size={12} aria-hidden="true" />{c.note}</span>}
          </button>
        ))}
        {s.nearby.loading && !s.candidates.length && <p className="va-card-note" role="status">Finding customers near you…</p>}
        <button type="button" className="va-btn va-btn-ghost" onClick={a.openSearch}><Search size={16} aria-hidden="true" />Someone else</button>
      </div>
    );
  }
  return null;
}

/** No signal: what was said is kept on this phone, as text, and the card is filled once the signal is back. */
export function KeptView({ a }: { a: Assistant }) {
  return (
    <div className="va-problem va-in" role="status">
      <div className="va-problem-head"><span className="va-problem-icon"><WifiOff size={18} aria-hidden="true" /></span><h2 id="va-question">Kept for when you’re back online</h2></div>
      <p className="va-note">No signal right now. What you said is kept on this phone, as words only, never a recording.</p>
      <p className="va-note">When the signal is back, Easy fills in the card. Open Easy to check it and tap Save. Nothing is saved until you do.</p>
      <div className="va-actions">
        <button type="button" className="va-btn va-btn-main va-grow" onClick={a.close}>Done</button>
      </div>
    </div>
  );
}
