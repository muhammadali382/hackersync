import { describe, it, expect } from 'vitest';
import { generateManifest } from '../../src/manifest.ts';

describe('Manifest Invariants (MV2)', () => {
  const manifest = generateManifest();

  it('declares MV2 with non-persistent background script', () => {
    expect(manifest.manifest_version).toBe(2);
    expect(manifest.name).toBe('HackerSync');
    expect(manifest.background.persistent).toBe(false);
    expect(manifest.background.scripts).toEqual(['background.js']);
  });

  it('names extension HackerSync (DEV) in dev mode and HackerSync in prod (0.6)', () => {
    expect(generateManifest({ isDev: true }).name).toBe('HackerSync (DEV)');
    expect(generateManifest({ isDev: false }).name).toBe('HackerSync');
    expect(generateManifest().name).toBe('HackerSync');
  });

  it('registers the HackerSync toolbar and add-on artwork', () => {
    expect(manifest.browser_action.default_icon[16]).toBe('brand/hackersync-16.png');
    expect(manifest.icons[96]).toBe('brand/hackersync-96.png');
  });

  it('declares the data sent to GitHub and requires desktop Firefox with built-in consent', () => {
    const gecko = manifest.browser_specific_settings.gecko;
    expect(manifest.browser_specific_settings.gecko_android.strict_min_version).toBe('142.0');
    expect(gecko.strict_min_version).toBe('140.0');
    expect(gecko.data_collection_permissions).toEqual({
      required: ['authenticationInfo', 'websiteContent'],
    });
  });

  it('matches the exact allowed permissions list', () => {
    const expectedPermissions = [
      'storage',
      'alarms',
      'notifications',
      'webRequest',
      'webRequestBlocking',
      'https://www.hackerrank.com/*',
      'https://api.github.com/*',
      'https://github.com/*',
    ];
    expect(manifest.permissions).toEqual(expectedPermissions);
  });

  it('does not contain broad <all_urls> or unapproved hosts', () => {
    expect(manifest.permissions).not.toContain('<all_urls>');
    const hostPatterns = manifest.permissions.filter((p) => p.includes('://'));
    for (const pattern of hostPatterns) {
      const isAllowed =
        pattern === 'https://www.hackerrank.com/*' ||
        pattern === 'https://api.github.com/*' ||
        pattern === 'https://github.com/*';
      expect(isAllowed).toBe(true);
    }
  });

  it('restricts content_scripts matches strictly to HackerRank', () => {
    expect(manifest.content_scripts).toBeDefined();
    expect(manifest.content_scripts.length).toBeGreaterThan(0);
    for (const cs of manifest.content_scripts) {
      for (const match of cs.matches) {
        expect(match).toBe('https://www.hackerrank.com/*');
      }
      expect(cs.js).toEqual(['content.js']);
    }
  });

  it('specifies the valid Gecko WebExtension ID', () => {
    expect(manifest.browser_specific_settings.gecko.id).toBe('hackersync@muhammadali.dev');
  });

  it('does not define inline-script or eval CSP exceptions', () => {
    const csp = manifest.content_security_policy ?? '';
    expect(csp).not.toContain("'unsafe-inline'");
    expect(csp).not.toContain("'unsafe-eval'");
  });
});
