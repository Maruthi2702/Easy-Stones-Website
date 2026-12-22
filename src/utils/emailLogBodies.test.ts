import { describe, expect, it } from 'vitest';
import {
  BODY_MAX, BODY_NEVER_KEPT_KINDS, EMAIL_BODY_RETENTION_DAYS, EMAIL_FRAME_CSP, bodyKeptUntil, bodyRetentionCutoff, bodyStateFor, bodyToKeep,
  bodyViewLine, bodyViewOf, emailFrameDoc, htmlToText, sanitizeEmailHtml
} from './emailLog.ts';

// The Email log's kept messages (2026-12-22): what is kept, for how long, never for a sign-in email, and how it is cleaned to show.
const DAY = 24 * 60 * 60 * 1000;

describe('what is kept', () => {
  it('keeps an ordinary email\'s HTML whole', () => {
    expect(bodyToKeep('<p>Hi</p>', { kind: 'daily_report' })).toEqual({ html: '<p>Hi</p>', text: '', truncated: false });
    expect(bodyStateFor('<p>Hi</p>', { kind: 'daily_report' })).toBe('kept');
  });
  it('never keeps an email with a sign-in or password link', () => {
    expect(BODY_NEVER_KEPT_KINDS).toContain('account_setup');
    expect(bodyToKeep('<a href="https://x/set-password?token=abc">Set</a>', { kind: 'account_setup' })).toBeNull();
    expect(bodyToKeep('<a href="https://x/set-password?token=abc">Set</a>', { kind: 'account_setup', keepBody: true })).toBeNull();
    expect(bodyStateFor('<p>x</p>', { kind: 'account_setup' })).toBe('withheld');
    expect(bodyToKeep('<p>invite</p>', { kind: 'supplier', keepBody: false })).toBeNull();
    expect(bodyStateFor('<p>invite</p>', { kind: 'supplier', keepBody: false })).toBe('withheld');
  });
  it('keeps nothing for an empty or missing message, and says so', () => {
    for (const html of ['', '   ', undefined, null, 42, { html: 'x' }]) {
      expect(bodyToKeep(html, { kind: 'other' })).toBeNull();
      expect(bodyStateFor(html, { kind: 'other' })).toBe('none');
    }
  });
  it('treats an unknown kind as Other (kept), never as a way round the sign-in rule', () => {
    expect(bodyToKeep('<p>x</p>', { kind: 'nonsense' })).not.toBeNull();
    expect(bodyToKeep('<p>x</p>')).not.toBeNull();
  });
  it('keeps the words only, cut, for an email over the limit', () => {
    const big = `<p>${'a'.repeat(BODY_MAX + 10)}</p>`;
    const kept = bodyToKeep(big, { kind: 'daily_report' })!;
    expect(kept).toMatchObject({ html: '', truncated: true });
    expect(kept.text.length).toBe(BODY_MAX);
    expect(kept.text.endsWith('…')).toBe(true);
    const words = bodyToKeep(`<div>${'<b>x</b>'.repeat(BODY_MAX / 7 + 10)}</div>`, { kind: 'other' })!;
    expect(words.truncated).toBe(true);
    expect(words.text.startsWith('xxx')).toBe(true);
    expect(bodyToKeep('a'.repeat(BODY_MAX), { kind: 'other' })?.truncated).toBe(false); // exactly the limit is kept whole
  });
});

describe('how long', () => {
  it('is 30 days from when it was sent', () => {
    const now = new Date('2026-12-22T07:00:00Z');
    expect(EMAIL_BODY_RETENTION_DAYS).toBe(30);
    expect(now.getTime() - bodyRetentionCutoff(now).getTime()).toBe(30 * DAY);
    expect(bodyKeptUntil(now).getTime() - now.getTime()).toBe(30 * DAY);
    expect(bodyRetentionCutoff().getTime()).toBeLessThan(Date.now());
  });
  it('reads an opened row as kept, cleared, withheld or never kept', () => {
    expect(bodyViewOf('kept', true)).toBe('kept');
    expect(bodyViewOf('kept', false)).toBe('cleared');
    expect(bodyViewOf('withheld', false)).toBe('withheld');
    expect(bodyViewOf('none', false)).toBe('none');
    expect(bodyViewOf('garbage', false)).toBe('none');
    expect(bodyViewLine('kept')).toBe('');
    expect(bodyViewLine('cleared')).toMatch(/cleared 30 days after/);
    expect(bodyViewLine('withheld')).toMatch(/sign-in or password link/);
    expect(bodyViewLine('none')).toMatch(/before messages were kept/);
  });
});

describe('htmlToText', () => {
  it('keeps the words and the line breaks, drops markup, style and script', () => {
    const html = '<html><head><title>T</title><style>p{color:red}</style></head><body><h1>Daily&nbsp;Report</h1><p>Seattle &amp; Kent</p>'
      + '<table><tr><td>Slabs</td><td>12</td></tr></table><script>alert(1)</script>line<br>two<!-- note --></body></html>';
    expect(htmlToText(html)).toBe('Daily Report\nSeattle & Kent\nSlabs 12\n\nline\ntwo');
  });
  it('decodes number entities and leaves unknown ones as they are', () => {
    expect(htmlToText('&#8212; &#x2713; &lt;b&gt; &#39;q&#39; &bogus; &#0; &#99999999;')).toBe("— ✓ <b> 'q' &bogus; &#0; &#99999999;");
  });
  it('copes with nothing', () => {
    expect(htmlToText(undefined)).toBe('');
    expect(htmlToText('<p></p>\n\n\n\n<p></p>')).toBe('');
  });
});

describe('sanitizeEmailHtml (negative cases)', () => {
  const clean = (s: string) => sanitizeEmailHtml(s).toLowerCase();
  it('removes scripts and everything that embeds or loads a page', () => {
    for (const bad of ['<script>alert(1)</script>', '<SCRIPT src="x"></SCRIPT>', '<iframe src="https://evil"></iframe>', '<object data="x"></object>',
      '<embed src="x">', '<form action="https://evil"><input name="p"></form>', '<meta http-equiv="refresh" content="0;url=https://evil">',
      '<link rel="stylesheet" href="https://evil/x.css">', '<base href="https://evil/">', '<svg onload="alert(1)"><script>1</script></svg>']) {
      const out = clean(`<p>ok</p>${bad}`);
      expect(out).toContain('<p>ok</p>');
      for (const word of ['<script', '<iframe', '<object', '<embed', '<form', '<input', '<meta', '<link', '<base', '<svg']) expect(out).not.toContain(word);
    }
  });
  it('cannot be fooled by a tag split around another', () => {
    expect(clean('<scr<script>x</script>ipt>alert(1)</script>')).not.toMatch(/<script/);
    expect(clean('<ifr<iframe></iframe>ame src=x></iframe>')).not.toMatch(/<iframe/);
  });
  it('removes every on… handler, with or without quotes, after a space or a slash', () => {
    for (const bad of ['<img src="x.png" onerror="alert(1)">', "<img src=x onerror='a'>", '<img/onerror=alert(1) src=x>', '<a ONCLICK=go href="#">a</a>', '<body onload="x">'])
      expect(clean(bad)).not.toMatch(/\son[a-z]+\s*=|\/on[a-z]+\s*=/);
  });
  it('neutralises javascript:, vbscript: and non-picture data: addresses', () => {
    expect(clean('<a href="javascript:alert(1)">x</a>')).toBe('<a href="#">x</a>');
    expect(clean("<a href='JaVaScRiPt:alert(1)'>x</a>")).not.toContain('javascript');
    expect(clean('<a href=vbscript:msgbox>x</a>')).not.toContain('vbscript');
    expect(clean('<a href="data:text/html,<script>1</script>">x</a>')).not.toContain('data:text');
  });
  it('keeps the email\'s look: tables, inline styles, links and pictures carried in the email', () => {
    const fine = '<table style="width:100%"><tr><td style="background: #fff">Hi <a href="https://app.easystones.com/sales">Open</a></td></tr></table>'
      + '<img src="data:image/png;base64,AAAA" alt="logo"><style>td{padding:4px}</style>';
    expect(sanitizeEmailHtml(fine)).toBe(fine);
  });
  it('copes with nothing', () => {
    expect(sanitizeEmailHtml(undefined)).toBe('');
    expect(sanitizeEmailHtml(null)).toBe('');
  });
});

describe('emailFrameDoc', () => {
  it('lets nothing load and nothing run, and holds the cleaned message', () => {
    const doc = emailFrameDoc('<p>Hi</p><script>alert(1)</script><img src="https://tracker/p.gif">');
    expect(doc.startsWith('<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy"')).toBe(true);
    expect(doc).toContain(`content="${EMAIL_FRAME_CSP}"`);
    expect(EMAIL_FRAME_CSP).toMatch(/default-src 'none'/);
    expect(EMAIL_FRAME_CSP).toMatch(/img-src data:;/);
    expect(EMAIL_FRAME_CSP).not.toMatch(/script-src|https:/);
    expect(doc).toContain('<body><p>Hi</p><img src="https://tracker/p.gif"></body>'); // the policy, not the cleaner, stops the picture
    expect(doc).not.toContain('<script>');
  });
});
