import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';
import {
  assertAllowlistRules,
  extractForbiddenAllowlistValues,
  type AllowlistEntry,
} from '../../scripts/test-identity-leak.ts';

describe('Identity Allowlist Security Rules', () => {
  const allowlistPath = path.join(process.cwd(), 'scripts', 'identity-allowlist.json');
  const privateDir = path.join(process.cwd(), 'private');
  const hasPrivate = fs.existsSync(privateDir);

  it('validates that scripts/identity-allowlist.json exists and has valid shape', () => {
    expect(fs.existsSync(allowlistPath)).toBe(true);
    const content = JSON.parse(fs.readFileSync(allowlistPath, 'utf-8')) as AllowlistEntry[];
    expect(Array.isArray(content)).toBe(true);
    expect(content.length).toBeGreaterThan(0);
    for (const item of content) {
      expect(item.sha256Prefix).toMatch(/^[a-f0-9]{8}$/);
      expect(typeof item.reason).toBe('string');
      expect(item.reason.length).toBeGreaterThan(0);
      expect(typeof item.source).toBe('string');
      expect(item.source.length).toBeGreaterThan(0);
    }
  });

  describe.skipIf(!hasPrivate)('HAR-dependent audits (requires private/)', () => {
    it('enforces that committed allowlist does not contain any forbidden identity field from private HARs', () => {
      const allowlist = JSON.parse(fs.readFileSync(allowlistPath, 'utf-8')) as AllowlistEntry[];
      const forbidden = extractForbiddenAllowlistValues(privateDir);
      expect(() => assertAllowlistRules(allowlist, forbidden)).not.toThrow();
    }, 20000);
  });

  it('strictly rejects allowlist entries matching protected identity fields', () => {
    const forbidden = [
      { value: 'secret@user.com', key: 'email', sourceHar: 'test.har' },
      { value: '12345678', key: 'user_id', sourceHar: 'test.har' },
      { value: '87654321', key: 'hacker_id', sourceHar: 'test.har' },
      { value: 'Jane', key: 'first_name', sourceHar: 'test.har' },
      { value: 'Doe', key: 'last_name', sourceHar: 'test.har' },
      { value: 'Jane Doe', key: 'display_name', sourceHar: 'test.har' },
      { value: 'testuser', key: 'url_param:username', sourceHar: 'test.har' },
    ];

    const hash = (v: string) => crypto.createHash('sha256').update(v).digest('hex').slice(0, 8);

    for (const item of forbidden) {
      const badAllowlist: AllowlistEntry[] = [
        {
          sha256Prefix: hash(item.value),
          reason: `Attempt to allowlist forbidden ${item.key}`,
          source: item.sourceHar,
        },
      ];
      expect(() => assertAllowlistRules(badAllowlist, forbidden)).toThrow(
        /FORBIDDEN ALLOWLIST ENTRY/
      );
    }
  });
});
