import { describe, it, expect } from 'vitest';
import { splitLevel, headsUp } from './detailsRules';

describe('splitLevel', () => {
    it('separates the level from its margin', () => {
        expect(splitLevel('Level 2 (20% Margin)')).toEqual({ level: 'Level 2', margin: '20% Margin' });
        expect(splitLevel('Level 3')).toEqual({ level: 'Level 3', margin: '' });
        expect(splitLevel(undefined)).toEqual({ level: '', margin: '' });
    });
});

describe('headsUp', () => {
    const base = { receiveMarketing: true, resources: 2, resourcesLoaded: true, canAddResource: true };
    it('is empty when nothing needs a look', () => {
        expect(headsUp(base)).toEqual([]);
    });
    it('says so when marketing email is off, and only when it is explicitly off', () => {
        expect(headsUp({ ...base, receiveMarketing: false }).map((h) => h.id)).toEqual(['marketing']);
        expect(headsUp({ ...base, receiveMarketing: undefined })).toEqual([]);
    });
    it('says no resources, with the button only for someone who may add one', () => {
        expect(headsUp({ ...base, resources: 0 })).toEqual([{ id: 'resources', tone: 'info', text: 'No resources placed yet.', action: 'add-resource' }]);
        expect(headsUp({ ...base, resources: 0, canAddResource: false })[0].action).toBeUndefined();
    });
    it('waits for the resources before claiming there are none', () => {
        expect(headsUp({ ...base, resources: 0, resourcesLoaded: false })).toEqual([]);
    });
});
