/**
 * Rules for the profile's Details tab (design: claude.ai artifact "Customer Details Tab Redesign", option C).
 * Plain functions so the screen only lays them out.
 */

/** "Level 2 (20% Margin)" → { level: 'Level 2', margin: '20% Margin' }; a label with no brackets is all level. */
export function splitLevel(label: unknown): { level: string; margin: string } {
    const text = String(label ?? '').trim();
    const m = /^(.*?)\s*\((.*)\)\s*$/.exec(text);
    return m ? { level: m[1].trim(), margin: m[2].trim() } : { level: text, margin: '' };
}

export type HeadsUp = { id: 'marketing' | 'resources'; tone: 'warn' | 'info'; text: string; action?: 'add-resource' };

/**
 * The short "worth a look" row under the visit card. Only things already on the customer's record, and only while
 * they are true: unsubscribed from marketing email, and no resources placed (not before the resources have loaded —
 * "none" would flash for a customer who has some).
 */
export function headsUp(input: { receiveMarketing: unknown; resources: number; resourcesLoaded: boolean; canAddResource: boolean }): HeadsUp[] {
    const items: HeadsUp[] = [];
    if (input.receiveMarketing === false) items.push({ id: 'marketing', tone: 'warn', text: 'Unsubscribed from marketing email.' });
    if (input.resourcesLoaded && input.resources === 0) {
        items.push({ id: 'resources', tone: 'info', text: 'No resources placed yet.', ...(input.canAddResource ? { action: 'add-resource' as const } : {}) });
    }
    return items;
}
