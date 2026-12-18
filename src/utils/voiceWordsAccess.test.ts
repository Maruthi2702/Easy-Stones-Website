import { describe, it, expect } from 'vitest';
import { canManageVoiceWords } from './voiceWordsAccess.ts';

describe('canManageVoiceWords', () => {
  it('opens for the switch, whatever the role is called', () => {
    expect(canManageVoiceWords({ role: 'staff', permissions: ['manage_voice_words'] })).toBe(true);
  });
  it('a role called admin with no switch gets nothing — the name decides nothing', () => {
    expect(canManageVoiceWords({ role: 'admin', permissions: ['manage_users'] })).toBe(false);
  });
  it('nobody gets nothing', () => {
    expect(canManageVoiceWords(null)).toBe(false);
    expect(canManageVoiceWords({ role: 'x' })).toBe(false);
  });
});
