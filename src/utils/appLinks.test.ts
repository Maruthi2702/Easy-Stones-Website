import { describe, expect, it } from 'vitest';
import { appSiteAssociation, linkAction, pathForLink, IOS_TEAM_ID, IOS_BUNDLE_ID } from './appLinks.ts';

const HOST = ['easystones.onrender.com'];

describe('universal links', () => {
  it('names the app by team and bundle id', () => {
    expect(appSiteAssociation().applinks.details[0].appIDs).toEqual([`${IOS_TEAM_ID}.${IOS_BUNDLE_ID}`]);
  });
  it('lists a bare path as well as its children, and never /api', () => {
    const paths = appSiteAssociation().applinks.details[0].components.map(c => c['/']);
    expect(paths).toContain('/supplier');
    expect(paths).toContain('/supplier/*');
    expect(paths).toContain('/set-password');
    expect(paths.some(p => p.startsWith('/api'))).toBe(false);
  });
  it('opens an invite link with its token', () => {
    expect(pathForLink('https://easystones.onrender.com/set-password?token=abc', HOST)).toBe('/set-password?token=abc');
  });
  it('opens a page under /sales and /supplier', () => {
    expect(pathForLink('https://easystones.onrender.com/sales/customers#x', HOST)).toBe('/sales/customers#x');
    expect(pathForLink('https://easystones.onrender.com/supplier', HOST)).toBe('/supplier');
  });
  it('leaves other hosts, other paths, http and junk alone', () => {
    expect(pathForLink('https://evil.example/set-password?token=abc', HOST)).toBeNull();
    expect(pathForLink('https://easystones.onrender.com/products', HOST)).toBeNull();
    expect(pathForLink('https://easystones.onrender.com/api/auth/me', HOST)).toBeNull();
    expect(pathForLink('http://easystones.onrender.com/sales', HOST)).toBeNull();
    expect(pathForLink('https://easystones.onrender.com/salesforce', HOST)).toBeNull();
    expect(pathForLink('not a url', HOST)).toBeNull();
  });
});

describe('what a tapped link does in the app', () => {
  it('a receipt reminder\'s button goes to Sales and asks for its tab', () => {
    expect(linkAction('https://easystones.onrender.com/sales?tab=card_receipts', HOST)).toEqual({ path: '/sales?tab=card_receipts', tab: 'card_receipts' });
  });
  it('a link with no tab has an empty one, and a foreign link nothing at all', () => {
    expect(linkAction('https://easystones.onrender.com/set-password?token=abc', HOST)).toEqual({ path: '/set-password?token=abc', tab: '' });
    expect(linkAction('https://evil.example/sales?tab=card_receipts', HOST)).toBeNull();
  });
});
