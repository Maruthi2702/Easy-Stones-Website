import { describe, it, expect } from 'vitest';
import {
  COMMENT_ON_VISITS, MAX_COMMENT_CHARS, cleanCommentText, roleStamp, canSeeVisitComments, canCommentOnVisit, canEditComment,
  canDeleteComment, foldComments, earlierLabel, commentsHeading, initialsOf, legacyCommentFields, LEGACY_ROLE_CHIP, commentTimeLabel
} from './visitComments.ts';

describe('cleanCommentText', () => {
  it('trims and normalises line breaks', () => {
    expect(cleanCommentText('  hello\r\nthere  ')).toEqual({ ok: true, text: 'hello\nthere' });
  });
  it('refuses empty, blank and non-text', () => {
    for (const v of ['', '   \n ', null, undefined, 5, {}]) expect(cleanCommentText(v)).toMatchObject({ ok: false });
  });
  it('allows exactly the limit and refuses one over', () => {
    expect(cleanCommentText('a'.repeat(MAX_COMMENT_CHARS)).ok).toBe(true);
    const over = cleanCommentText('a'.repeat(MAX_COMMENT_CHARS + 1));
    expect(over).toMatchObject({ ok: false });
    expect((over as { message: string }).message).toContain('2,000');
  });
  it('counts the limit after trimming', () => {
    expect(cleanCommentText(`  ${'a'.repeat(MAX_COMMENT_CHARS)}  `).ok).toBe(true);
  });
});

describe('roleStamp', () => {
  it('joins what is known', () => {
    expect(roleStamp('Seattle', 'Manager')).toBe('Seattle · Manager');
    expect(roleStamp('', 'Director')).toBe('Director');
    expect(roleStamp('Atlanta', undefined)).toBe('Atlanta');
    expect(roleStamp(null, null)).toBe('');
  });
});

describe('who may see, write, edit and delete', () => {
  const visit = { createdBy: 'rep1' };
  const viewer = { id: 'me', permissions: [COMMENT_ON_VISITS] };

  it('sees only visits whose logger is in the viewer\'s view', () => {
    expect(canSeeVisitComments('*', visit)).toBe(true);
    expect(canSeeVisitComments(new Set(['rep1']), visit)).toBe(true);
    expect(canSeeVisitComments(new Set(['rep2']), visit)).toBe(false);
    expect(canSeeVisitComments(new Set(['rep1']), null)).toBe(false);
    expect(canSeeVisitComments(null, visit)).toBe(false);
  });

  it('writing needs the switch AND seeing the visit', () => {
    expect(canCommentOnVisit(viewer, '*', visit)).toBe(true);
    expect(canCommentOnVisit(viewer, new Set(['rep1']), visit)).toBe(true);
    expect(canCommentOnVisit(viewer, new Set(['other']), visit)).toBe(false);
    expect(canCommentOnVisit({ id: 'me', permissions: ['view_all_visits'] }, '*', visit)).toBe(false);
    expect(canCommentOnVisit({ id: 'me' }, '*', visit)).toBe(false);
  });

  it('only the author edits, never a migrated or removed comment', () => {
    const mine = { authorId: 'me' };
    expect(canEditComment(viewer, mine)).toBe(true);
    expect(canEditComment(viewer, { authorId: 'you' })).toBe(false);
    expect(canEditComment(viewer, { authorId: 'me', legacy: 'manager' })).toBe(false);
    expect(canEditComment(viewer, { authorId: 'me', removedAt: '2026-12-16' })).toBe(false);
    expect(canEditComment({ permissions: [] }, { authorId: '' })).toBe(false);
    expect(canEditComment(null, mine)).toBe(false);
    // Even Delete all cannot rewrite someone else's words.
    expect(canEditComment({ id: 'boss', permissions: ['delete_all_visits', 'edit_all_visits'] }, mine)).toBe(false);
  });

  it('the author or someone with Delete all deletes; a removed one is gone', () => {
    expect(canDeleteComment(viewer, { authorId: 'me' })).toBe(true);
    expect(canDeleteComment(viewer, { authorId: 'you' })).toBe(false);
    expect(canDeleteComment({ id: 'boss', permissions: ['delete_all_visits'] }, { authorId: 'you' })).toBe(true);
    expect(canDeleteComment({ id: 'boss', permissions: ['delete_all_visits'] }, { authorId: '', legacy: 'manager' })).toBe(true);
    expect(canDeleteComment(viewer, { authorId: '', legacy: 'manager' })).toBe(false);
    expect(canDeleteComment({ id: 'boss', permissions: ['delete_all_visits'] }, { authorId: 'you', removedAt: 'x' })).toBe(false);
    // Delete branch / Delete own on visits do not reach comments.
    expect(canDeleteComment({ id: 'm', permissions: ['delete_branch_visits', 'delete_own_visits'] }, { authorId: 'you' })).toBe(false);
  });
});

describe('foldComments', () => {
  const six = [1, 2, 3, 4, 5, 6];
  it('opens folded: the latest two shown, the rest hidden', () => {
    expect(foldComments(six, false)).toEqual({ hidden: [1, 2, 3, 4], shown: [5, 6] });
  });
  it('shows everything once expanded', () => {
    expect(foldComments(six, true)).toEqual({ hidden: [], shown: six });
  });
  it('never folds two or fewer, and keeps the order', () => {
    expect(foldComments([1, 2], false)).toEqual({ hidden: [], shown: [1, 2] });
    expect(foldComments([1], false)).toEqual({ hidden: [], shown: [1] });
    expect(foldComments([], false)).toEqual({ hidden: [], shown: [] });
    expect(foldComments([1, 2, 3], false)).toEqual({ hidden: [1], shown: [2, 3] });
  });
});

describe('words', () => {
  it('says how many are folded', () => {
    expect(earlierLabel(2)).toBe('Show 2 earlier comments');
    expect(earlierLabel(1)).toBe('Show 1 earlier comment');
  });
  it('heads the thread with its count', () => {
    expect(commentsHeading(4)).toBe('Comments · 4');
    expect(commentsHeading(0)).toBe('Comments');
  });
  it('makes initials', () => {
    expect(initialsOf('Maria Lopez')).toBe('ML');
    expect(initialsOf('Krish (you)')).toBe('K');
    expect(initialsOf('Dan van der Berg')).toBe('DB');
    expect(initialsOf('  ')).toBe('?');
    expect(initialsOf(undefined)).toBe('?');
  });
});

describe('legacyCommentFields', () => {
  it('turns an old box into a comment written by Manager / Headquarters', () => {
    expect(legacyCommentFields('manager', ' Call back ')).toEqual({ legacy: 'manager', authorName: 'Manager', authorRole: LEGACY_ROLE_CHIP, text: 'Call back' });
    expect(legacyCommentFields('headquarters', 'x')).toMatchObject({ authorName: 'Headquarters' });
  });
  it('skips an empty box', () => {
    expect(legacyCommentFields('manager', '   ')).toBeNull();
    expect(legacyCommentFields('manager', undefined)).toBeNull();
  });
});

describe('commentTimeLabel', () => {
  const now = new Date(2026, 11, 16, 12, 0, 0);
  it('says day and time, leaving the year out for this year', () => {
    expect(commentTimeLabel({ createdAt: new Date(2026, 11, 15, 13, 22).toISOString() }, now)).toBe('Dec 15 · 1:22 PM');
  });
  it('adds the year for an earlier year and says edited', () => {
    expect(commentTimeLabel({ createdAt: new Date(2025, 0, 3, 9, 5).toISOString(), editedAt: new Date(2025, 0, 4).toISOString() }, now)).toBe('Jan 3, 2025 · 9:05 AM · edited');
  });
  it('has no time for a migrated comment or a bad date', () => {
    expect(commentTimeLabel({ createdAt: '1970-01-01T00:00:00.000Z', legacy: 'manager' }, now)).toBe('');
    expect(commentTimeLabel({ createdAt: 'nope' }, now)).toBe('');
  });
});
