/**
 * What a sent Weekly Report says (2026-12-22; docs/WEEKLY_REPORT_RULES.md): one document model that the email body, the PDF and the
 * manager's reading view all start from, so they can never disagree. Pure; the email is fluid with no media queries and inline
 * styles only (it survives a forward, like the Selection Sheet's, CLAUDE.md → Selection Sheet), the PDF is src/services/weeklyReportPdf.ts.
 */
import { formatRangeText } from '../components/shared/calendar/calendarDates.ts';
import { SECTIONS } from './weeklyReport.ts';
import type { Facts, Sections } from './weeklyReport.ts';
import { dayName, numbersLine, salesLine, sectionsToSend } from './weeklyReportPoints.ts';

export type ReportDoc = {
  title: string;
  person: string;
  branch: string;
  weekLabel: string;
  /** "Sent late" / "Updated" … the small flags beside the title. */
  flags: string[];
  /** A line above the sections when the report was reopened and sent again. */
  updatedNote: string;
  numbers: string;
  sales: string;
  /** "Off: Mon Dec 15, Tue Dec 16" — days left out of the week. */
  timeOff: string;
  sections: { id: string; title: string; points: { text: string; customer: string }[] }[];
  ideas: string[];
};

export const weekLabel = (week: { start: string; end: string }) => formatRangeText(week.start, week.end);

export const reportSubject = ({ person, week, updated }: { person: string; week: { start: string; end: string }; updated: boolean }) =>
  `Weekly Report${updated ? ' (Updated)' : ''}: ${person}, ${weekLabel(week)}`;

/** The text of a report to send or show: sections 1–4 as written, ideas only the ones the rep kept. */
export function reportDoc(
  { facts, sections, late = false, updated = false, reopenReason = '' }: { facts: Facts; sections: Sections; late?: boolean; updated?: boolean; reopenReason?: string }
): ReportDoc {
  const sent = sectionsToSend(sections);
  const flags = [late ? 'Sent late' : '', updated ? 'Updated' : ''].filter(Boolean);
  return {
    title: 'Weekly Report',
    person: facts.person.name,
    branch: facts.branch,
    weekLabel: weekLabel(facts.week),
    flags,
    updatedNote: updated ? `This replaces the report sent earlier${reopenReason ? `. Why it changed: ${reopenReason}` : '.'}` : '',
    numbers: numbersLine(facts.numbers),
    sales: salesLine(facts.sales),
    timeOff: facts.timeOff.length ? `Off: ${facts.timeOff.map(dayName).join(', ')} (Personal Time Off)` : '',
    sections: SECTIONS.filter((s) => s.id !== 'ideas').map((s) => ({
      id: s.id, title: s.title,
      points: sent[s.id].map((p) => ({ text: p.text, customer: p.customerId ? (facts.customers[p.customerId]?.name ?? '') : '' }))
    })),
    ideas: sent.ideas.map((p) => p.text)
  };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const FONT = "font-family:-apple-system,'Segoe UI',Helvetica,Arial,sans-serif;";

/**
 * The email body. Colours are named outright and sizes are table attributes or padding, because a forward drops `inherit`, a
 * `div`'s width and text-align (CLAUDE.md → Selection Sheet).
 */
export function reportEmailHtml(doc: ReportDoc, { replyTo = '' }: { replyTo?: string } = {}): string {
  const flags = doc.flags.map((f) => `<span style="${FONT}display:inline-block;margin-left:8px;padding:2px 8px;border-radius:10px;background:#fdf3d7;color:#8a6a0a;font-size:11px;font-weight:700;">${esc(f)}</span>`).join('');
  const points = (list: ReportDoc['sections'][number]['points']) => list.length
    ? list.map((p) => `<tr><td width="18" valign="top" style="${FONT}color:#9a7b1a;font-size:14px;line-height:21px;padding:0 0 6px 0;">&bull;</td><td valign="top" style="${FONT}color:#1a1a1a;font-size:14px;line-height:21px;padding:0 0 6px 0;">${p.customer ? `<strong style="color:#1a1a1a;">${esc(p.customer)}</strong> &mdash; ` : ''}${esc(p.text)}</td></tr>`).join('')
    : `<tr><td colspan="2" style="${FONT}color:#6b6b6b;font-size:13px;line-height:20px;padding:0 0 6px 0;"><em>Nothing to report.</em></td></tr>`;
  const section = (s: ReportDoc['sections'][number], i: number) => `
        <tr><td style="padding:22px 0 0 0;">
          <div style="${FONT}color:#8a6a0a;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;padding:0 0 4px 0;">${i + 1}. ${esc(s.title)}</div>
          ${s.id === 'accomplished' && doc.numbers ? `<table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="${FONT}background:#f6f3ea;border-radius:6px;padding:9px 12px;color:#1a1a1a;font-size:13px;line-height:19px;font-weight:600;">${esc(doc.numbers)}${doc.sales ? `<br><span style="font-weight:400;color:#4a4a4a;">${esc(doc.sales)}</span>` : ''}</td></tr></table><div style="height:8px;line-height:8px;">&nbsp;</div>` : ''}
          <table width="100%" cellpadding="0" cellspacing="0" border="0">${points(s.points)}</table>
        </td></tr>`;
  const ideas = doc.ideas.length ? `
        <tr><td style="padding:22px 0 0 0;">
          <div style="${FONT}color:#8a6a0a;font-size:11px;font-weight:700;letter-spacing:1px;text-transform:uppercase;padding:0 0 6px 0;">5. Ideas</div>
          <table width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td style="border:1px dashed #c9b266;border-radius:6px;padding:10px 12px;">
            <table width="100%" cellpadding="0" cellspacing="0" border="0">${doc.ideas.map((t) => `<tr><td width="18" valign="top" style="${FONT}color:#9a7b1a;font-size:14px;line-height:21px;padding:0 0 4px 0;">&bull;</td><td valign="top" style="${FONT}color:#1a1a1a;font-size:14px;line-height:21px;padding:0 0 4px 0;">${esc(t)}</td></tr>`).join('')}</table>
          </td></tr></table>
        </td></tr>` : '';
  return `<!DOCTYPE html>
<html><body style="margin:0;padding:0;background:#ffffff;">
<table width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff"><tr><td align="center" style="padding:20px 12px;">
  <table width="620" cellpadding="0" cellspacing="0" border="0" style="max-width:620px;width:100%;">
    <tr><td style="border-bottom:2px solid #c9a227;padding:0 0 12px 0;">
      <div style="${FONT}color:#1a1a1a;font-size:20px;font-weight:700;line-height:26px;">${esc(doc.title)}${flags}</div>
      <div style="${FONT}color:#4a4a4a;font-size:14px;line-height:21px;">${esc(doc.person)}${doc.branch ? ` &middot; ${esc(doc.branch)}` : ''} &middot; ${esc(doc.weekLabel)}</div>
      ${doc.timeOff ? `<div style="${FONT}color:#6b6b6b;font-size:12px;line-height:18px;padding-top:2px;">${esc(doc.timeOff)}</div>` : ''}
    </td></tr>
    ${doc.updatedNote ? `<tr><td style="${FONT}padding:12px 0 0 0;color:#8a6a0a;font-size:13px;line-height:19px;">${esc(doc.updatedNote)}</td></tr>` : ''}
    ${doc.sections.map(section).join('')}
    ${ideas}
    <tr><td style="${FONT}padding:26px 0 0 0;color:#8a8a8a;font-size:11px;line-height:17px;border-top:1px solid #e6e6e6;">
      The PDF of this report is attached.${replyTo ? ` Reply to this email to answer ${esc(doc.person)} directly.` : ''}
    </td></tr>
  </table>
</td></tr></table>
</body></html>`;
}

/** Monday's manager summary: who sent, who sent late, who hasn't. */
export function summaryEmailHtml({ week, rows }: { week: { start: string; end: string }; rows: { name: string; standing: string; read: boolean }[] }): string {
  const line = (r: { name: string; standing: string; read: boolean }) =>
    `<tr><td style="${FONT}font-size:14px;line-height:22px;color:#1a1a1a;padding:2px 12px 2px 0;">${esc(r.name)}</td><td style="${FONT}font-size:14px;line-height:22px;color:#4a4a4a;">${esc(r.standing)}${r.read ? ' &middot; read' : ''}</td></tr>`;
  return `<!DOCTYPE html><html><body style="margin:0;padding:0;background:#ffffff;"><table width="100%" cellpadding="0" cellspacing="0" border="0" bgcolor="#ffffff"><tr><td align="center" style="padding:20px 12px;">
  <table width="560" cellpadding="0" cellspacing="0" border="0" style="max-width:560px;width:100%;">
    <tr><td style="${FONT}font-size:18px;font-weight:700;color:#1a1a1a;padding-bottom:4px;">Weekly Reports: ${esc(weekLabel(week))}</td></tr>
    <tr><td style="${FONT}font-size:13px;color:#6b6b6b;padding-bottom:12px;">Who has sent their report for the week that just ended.</td></tr>
    <tr><td><table cellpadding="0" cellspacing="0" border="0">${rows.map(line).join('')}</table></td></tr>
  </table></td></tr></table></body></html>`;
}
