import { formatDateText, isValidISO, shiftDay } from '../../components/shared/calendar/calendarDates';

/** What a day reads as on the card: "Today", "Yesterday", "Tomorrow", else "Fri, Dec 4" (with the year when it isn't this one). */
export function dayLabel(iso: string, today: string): string {
  if (!isValidISO(iso)) return '';
  const day = iso.slice(0, 10);
  if (isValidISO(today)) {
    if (day === today) return 'Today';
    if (day === shiftDay(today, -1)) return 'Yesterday';
    if (day === shiftDay(today, 1)) return 'Tomorrow';
  }
  const text = formatDateText(day); // "Fri, Dec 4, 2026"
  return isValidISO(today) && day.slice(0, 4) === today.slice(0, 4) ? text.replace(/,\s*\d{4}$/, '') : text;
}

/** The live words split so the newest word can be lit: { head: 'log a visit at smith ', last: 'granite' }. */
export function splitLastWord(text: string): { head: string; last: string } {
  const t = String(text ?? '').replace(/\s+$/, '');
  const at = t.search(/\S+$/);
  return at <= 0 ? { head: '', last: t } : { head: t.slice(0, at), last: t.slice(at) };
}

/** How long a quiet spell is allowed before a sentence counts as finished. */
export const PAUSE_MS = 4000;
/** The longer wait when it sounds like the person is still thinking (a sentence that stopped on "and", "um", a comma, or only a few words so far). */
export const THINKING_PAUSE_MS = 8000;
const UNFINISHED_END = /(?:^|\s)(?:and|but|so|um+|uh+|er|erm|like|the|a|an|to|with|for|of|at|on|in|about|because|then|that|they|we|i|he|she|also|or|if|when|was|were|is|are|just|which|from)$/i;

/** How long to wait in silence after these words before sending them (the Done button always sends at once). */
export function pauseAfter(text: string): number {
  const t = String(text ?? '').trim();
  if (!t) return PAUSE_MS;
  if (/[,;:-]$/.test(t) || UNFINISHED_END.test(t.replace(/[.!?]+$/, ''))) return THINKING_PAUSE_MS;
  return t.split(/\s+/).length < 4 ? THINKING_PAUSE_MS : PAUSE_MS;
}
