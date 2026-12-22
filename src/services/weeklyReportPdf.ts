import { PDFDocument, StandardFonts } from 'pdf-lib';
import type { PDFFont, PDFPage } from 'pdf-lib';
import { pdfColour } from '../utils/pdfColour.ts';
import type { ReportDoc } from '../utils/weeklyReportEmail.ts';

/**
 * The Weekly Report as a PDF (attached to the email; docs/WEEKLY_REPORT_RULES.md). Built from the same `ReportDoc` as the email body,
 * so the two can never disagree. Letter portrait, text wrapped to the page, a new page when one fills. pdf-lib is loaded here on first
 * use (colours through `pdfColour`, never at module load — CLAUDE.md → Cold start).
 */

const PAGE = { w: 612, h: 792 };
const M = 54;
const WIDTH = PAGE.w - M * 2;
const INK = pdfColour(0.1, 0.1, 0.1);
const SOFT = pdfColour(0.3, 0.3, 0.3);
const FAINT = pdfColour(0.55, 0.55, 0.55);
const GOLD = pdfColour(0.54, 0.42, 0.04);
const RULE = pdfColour(0.79, 0.64, 0.15);
const BAND = pdfColour(0.965, 0.953, 0.918);

/** The standard fonts cover Western European letters only; anything else (an emoji) would stop the whole PDF, so it becomes "?". */
const makeSafe = (font: PDFFont) => {
  const ok = new Set(font.getCharacterSet());
  return (value: unknown) => [...String(value ?? '').replace(/\s+/g, ' ').trim()].map((ch) => (ok.has(ch.codePointAt(0)!) ? ch : '?')).join('');
};

/** Breaks `text` into lines no wider than `width` (a word longer than a line is cut). */
export function wrapLines(text: string, width: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const word of text.split(' ').filter(Boolean)) {
    let w = word;
    while (measure(w) > width && w.length > 1) { // one long word (a web address) wider than the line
      let cut = w.length - 1;
      while (cut > 1 && measure(w.slice(0, cut)) > width) cut--;
      if (line) { lines.push(line); line = ''; }
      lines.push(w.slice(0, cut));
      w = w.slice(cut);
    }
    const next = line ? `${line} ${w}` : w;
    if (measure(next) <= width) line = next;
    else { lines.push(line); line = w; }
  }
  if (line) lines.push(line);
  return lines.length ? lines : [''];
}

export async function buildWeeklyReportPdf(doc: ReportDoc): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(`${doc.title}: ${doc.person}, ${doc.weekLabel}`);
  pdf.setAuthor('Easy Surfaces');
  const regular = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  const safe = makeSafe(regular);

  let page!: PDFPage;
  let y = 0;
  const pages: PDFPage[] = [];
  const newPage = () => { page = pdf.addPage([PAGE.w, PAGE.h]); pages.push(page); y = PAGE.h - M; };
  const need = (h: number) => { if (y - h < M + 18) newPage(); };
  const lines = (text: string, size: number, font: PDFFont, width = WIDTH) => wrapLines(safe(text), width, (s) => font.widthOfTextAtSize(s, size));
  const text = (s: string, x: number, size: number, font: PDFFont, color: () => ReturnType<typeof INK>) => page.drawText(s, { x, y, size, font, color: color() });

  newPage();
  text(safe(doc.title), M, 20, bold, INK);
  if (doc.flags.length) {
    const at = M + bold.widthOfTextAtSize(safe(doc.title), 20) + 10;
    text(safe(doc.flags.join(' · ')), at, 10, bold, GOLD);
  }
  y -= 20;
  text(safe(`${doc.person}${doc.branch ? ` · ${doc.branch}` : ''} · ${doc.weekLabel}`), M, 11, regular, SOFT);
  if (doc.timeOff) { y -= 15; text(safe(doc.timeOff), M, 9, regular, FAINT); }
  y -= 9;
  page.drawLine({ start: { x: M, y }, end: { x: PAGE.w - M, y }, thickness: 1.4, color: RULE() });
  y -= 6;

  if (doc.updatedNote) {
    for (const l of lines(doc.updatedNote, 10, regular)) { y -= 14; need(14); text(l, M, 10, regular, GOLD); }
    y -= 4;
  }

  const bullet = (t: string, customer: string, indent = 0) => {
    const x = M + 14 + indent;
    const width = WIDTH - 14 - indent;
    const lead = customer ? `${safe(customer)} - ` : '';
    const wrapped = lines(`${lead}${t}`, 10.5, regular, width);
    need(wrapped.length * 14 + 4);
    y -= 14;
    text('•', M + indent, 10.5, bold, GOLD);
    wrapped.forEach((l, i) => {
      if (i) y -= 14;
      if (i === 0 && lead) { // the customer's name in bold, the rest of the line after it
        const name = safe(customer);
        text(name, x, 10.5, bold, INK);
        const rest = l.startsWith(lead) ? l.slice(lead.length) : l.slice(name.length);
        text(` - ${rest}`.replace(/^ - $/, ''), x + bold.widthOfTextAtSize(name, 10.5), 10.5, regular, INK);
      } else text(l, x, 10.5, regular, INK);
    });
    y -= 4;
  };

  doc.sections.forEach((s, i) => {
    need(60);
    y -= 26;
    text(safe(`${i + 1}. ${s.title}`.toUpperCase()), M, 9.5, bold, GOLD);
    if (s.id === 'accomplished' && (doc.numbers || doc.sales)) {
      const numbers = lines(doc.numbers, 10.5, bold, WIDTH - 20);
      const sales = doc.sales ? lines(doc.sales, 9.5, regular, WIDTH - 20) : [];
      const h = numbers.length * 14 + sales.length * 13 + 14;
      need(h + 10);
      y -= 8;
      page.drawRectangle({ x: M, y: y - h, width: WIDTH, height: h, color: BAND() });
      y -= 7;
      for (const l of numbers) { y -= 14; text(l, M + 10, 10.5, bold, INK); }
      for (const l of sales) { y -= 13; text(l, M + 10, 9.5, regular, SOFT); }
      y -= 11;
    }
    if (!s.points.length) { y -= 15; need(15); text('Nothing to report.', M, 10, regular, FAINT); }
    else { y -= 4; s.points.forEach((p) => bullet(p.text, p.customer)); }
  });

  if (doc.ideas.length) {
    need(70);
    y -= 26;
    text('5. IDEAS', M, 9.5, bold, GOLD);
    y -= 4;
    doc.ideas.forEach((t) => bullet(t, ''));
  }

  pages.forEach((p, i) => {
    p.drawText(safe(`${doc.person} · ${doc.weekLabel}`), { x: M, y: 30, size: 8, font: regular, color: FAINT() });
    const label = `Page ${i + 1} of ${pages.length}`;
    p.drawText(label, { x: PAGE.w - M - regular.widthOfTextAtSize(label, 8), y: 30, size: 8, font: regular, color: FAINT() });
  });
  return pdf.save();
}
