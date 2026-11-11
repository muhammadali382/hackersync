import * as fs from 'node:fs';
import * as path from 'node:path';
import * as crypto from 'node:crypto';

/**
 * Broadened list of keys treated as identity attributes when auditing raw HARs.
 */
export const IDENTITY_KEYS: string[] = [
  'hacker_id',
  'user_id',
  'hackerid',
  'userid',
  'hacker_username',
  'username',
  'hacker',
  'email',
  'first_name',
  'last_name',
  'display_name',
  'country',
  'country_from_ip',
  'avatar',
  'author_avatar',
  'author_name',
  'profile_url',
  'rank',
  'leaderboard_rank',
  'user_score',
  'points',
  'csrftoken',
  'x-csrf-token',
  'cookie',
  'set-cookie',
  '_hrank_session',
];

const GENERIC_EXCLUSIONS = new Set([
  '0',
  '0.0',
  '1',
  '1.0',
  '2',
  '3',
  '4',
  '5',
  'true',
  'false',
  'null',
  'undefined',
  'code',
  'master',
  'default',
  'none',
  'easy',
  'medium',
  'hard',
  'success',
  'accepted',
]);

export interface IdentityDescriptor {
  sourceKey: string;
  sourceHar: string;
  length: number;
  sha256Hash: string;
}

export interface AllowlistEntry {
  sha256Prefix: string;
  reason: string;
  source: string;
}

export const FORBIDDEN_ALLOWLIST_KEYS = new Set([
  'hacker_id',
  'user_id',
  'hackerid',
  'userid',
  'email',
  'first_name',
  'last_name',
  'display_name',
]);

export function hashValue(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex').slice(0, 8);
}

export function extractForbiddenAllowlistValues(
  privateDir: string
): Array<{ value: string; key: string; sourceHar: string }> {
  const forbidden: Array<{ value: string; key: string; sourceHar: string }> = [];
  if (!fs.existsSync(privateDir)) return forbidden;

  const harFiles = fs.readdirSync(privateDir).filter((f) => f.endsWith('.har'));

  for (const harFile of harFiles) {
    const filePath = path.join(privateDir, harFile);
    const content = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(content);
    const entries = data.log?.entries || [];

    const rawEmails = content.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const em of rawEmails) {
      forbidden.push({ value: em, key: 'email', sourceHar: harFile });
    }

    for (const entry of entries) {
      const url = entry.request?.url || '';
      const mParam = url.match(/[?&]username=([a-zA-Z0-9_-]+)/);
      if (mParam && mParam[1]) {
        forbidden.push({ value: mParam[1], key: 'url_param:username', sourceHar: harFile });
      }

      const inspectJson = (obj: unknown) => {
        if (!obj || typeof obj !== 'object') return;
        for (const [k, v] of Object.entries(obj)) {
          if (FORBIDDEN_ALLOWLIST_KEYS.has(k.toLowerCase())) {
            if (typeof v === 'string' || typeof v === 'number') {
              const strVal = String(v).trim();
              if (strVal.length > 0) {
                forbidden.push({ value: strVal, key: k, sourceHar: harFile });
              }
            }
          }
          if (typeof v === 'object') {
            inspectJson(v);
          }
        }
      };

      if (entry.request?.postData?.text) {
        try {
          inspectJson(JSON.parse(entry.request.postData.text));
        } catch {
          /* ignore non-JSON */
        }
      }
      if (entry.response?.content?.text) {
        try {
          inspectJson(JSON.parse(entry.response.content.text));
        } catch {
          /* ignore non-JSON */
        }
      }
    }
  }

  return forbidden;
}

export function assertAllowlistRules(
  allowlist: AllowlistEntry[],
  forbiddenItems: Array<{ value: string; key: string; sourceHar: string }>
): void {
  for (const entry of allowlist) {
    if (!entry.sha256Prefix || !entry.reason || !entry.source) {
      throw new Error(
        `Invalid allowlist entry: missing required fields (sha256Prefix, reason, source)`
      );
    }
    for (const item of forbiddenItems) {
      if (item.value && hashValue(item.value) === entry.sha256Prefix) {
        throw new Error(
          `FORBIDDEN ALLOWLIST ENTRY: sha256Prefix "${entry.sha256Prefix}" matches protected private identity key "${item.key}" in ${item.sourceHar}!`
        );
      }
    }
  }
}

export function extractIdentityEntries(privateDir: string): {
  values: string[];
  descriptors: IdentityDescriptor[];
} {
  const valueMap = new Map<string, IdentityDescriptor>();

  const harFiles = fs.readdirSync(privateDir).filter((f) => f.endsWith('.har'));
  const knownIdentifiers = new Set<string>();

  // Pass 1: Collect known usernames and hacker IDs
  for (const harFile of harFiles) {
    const filePath = path.join(privateDir, harFile);
    const content = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(content);
    const entries = data.log?.entries || [];

    for (const entry of entries) {
      const url = entry.request?.url || '';
      const mUser = url.match(/\/rest\/hackers\/([a-zA-Z0-9_-]+)/);
      if (mUser && mUser[1] && mUser[1] !== 'undefined') {
        knownIdentifiers.add(mUser[1]);
      }
      const mParam = url.match(/[?&]username=([a-zA-Z0-9_-]+)/);
      if (mParam && mParam[1]) {
        knownIdentifiers.add(mParam[1]);
      }
    }
  }

  // Pass 2: Comprehensive extraction of all identity values
  for (const harFile of harFiles) {
    const filePath = path.join(privateDir, harFile);
    const content = fs.readFileSync(filePath, 'utf-8');
    const data = JSON.parse(content);
    const entries = data.log?.entries || [];

    // Search for all raw email addresses in the file
    const rawEmails = content.match(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g) || [];
    for (const em of rawEmails) {
      const l = em.toLowerCase();
      if (
        !l.includes('example.com') &&
        !l.includes('w3.org') &&
        !l.endsWith('.png') &&
        !l.endsWith('.js') &&
        !l.endsWith('.svg')
      ) {
        valueMap.set(em, {
          sourceKey: 'email_address',
          sourceHar: harFile,
          length: em.length,
          sha256Hash: hashValue(em),
        });
      }
    }

    for (const entry of entries) {
      // Headers
      const headers = (entry.request?.headers || []).concat(entry.response?.headers || []);
      for (const h of headers) {
        const lower = h.name.toLowerCase();
        if (lower === 'cookie' || lower === 'set-cookie') {
          const m = h.value.match(/_hrank_session=([a-zA-Z0-9%_-]+)/);
          if (m && m[1] && m[1].length > 10) {
            valueMap.set(m[1], {
              sourceKey: '_hrank_session',
              sourceHar: harFile,
              length: m[1].length,
              sha256Hash: hashValue(m[1]),
            });
          }
        }
        if (lower === 'x-csrf-token') {
          if (h.value && h.value.length > 5) {
            valueMap.set(h.value, {
              sourceKey: 'x-csrf-token',
              sourceHar: harFile,
              length: h.value.length,
              sha256Hash: hashValue(h.value),
            });
          }
        }
      }

      // JSON body inspection
      const inspectObj = (obj: unknown) => {
        if (!obj || typeof obj !== 'object') return;
        for (const [k, v] of Object.entries(obj)) {
          const lk = k.toLowerCase();
          if (v !== null && v !== undefined && v !== false && v !== true) {
            const strVal = String(v).trim();
            const lowerStr = strVal.toLowerCase();
            const isIdentityKey = IDENTITY_KEYS.includes(lk);
            const isKnownIdentifier = knownIdentifiers.has(strVal);

            if (
              (isIdentityKey || isKnownIdentifier) &&
              strVal.length > 2 &&
              !GENERIC_EXCLUSIONS.has(lowerStr)
            ) {
              valueMap.set(strVal, {
                sourceKey: isKnownIdentifier ? `match_known_id(${k})` : k,
                sourceHar: harFile,
                length: strVal.length,
                sha256Hash: hashValue(strVal),
              });
            }
          }
          if (typeof v === 'object') {
            inspectObj(v);
          }
        }
      };

      if (entry.request?.postData?.text) {
        try {
          inspectObj(JSON.parse(entry.request.postData.text));
        } catch {
          /* ignore non-JSON */
        }
      }
      if (entry.response?.content?.text) {
        try {
          inspectObj(JSON.parse(entry.response.content.text));
        } catch {
          /* ignore non-JSON */
        }
      }
    }
  }

  return {
    values: Array.from(valueMap.keys()),
    descriptors: Array.from(valueMap.values()),
  };
}

export function scanFilesForLeaks(
  targetDirs: string[],
  identityValues: string[],
  descriptors: IdentityDescriptor[],
  allowlist: AllowlistEntry[] = []
): {
  leaks: Array<{ file: string; descriptor: IdentityDescriptor }>;
  allowedHits: Array<{ file: string; descriptor: IdentityDescriptor; reason: string }>;
} {
  const leaks: Array<{ file: string; descriptor: IdentityDescriptor }> = [];
  const allowedHits: Array<{ file: string; descriptor: IdentityDescriptor; reason: string }> = [];

  const allowlistMap = new Map<string, AllowlistEntry>();
  for (const a of allowlist) {
    allowlistMap.set(a.sha256Prefix, a);
  }

  const walk = (targetPath: string) => {
    if (!fs.existsSync(targetPath)) return;
    const stat = fs.statSync(targetPath);
    if (stat.isDirectory()) {
      for (const child of fs.readdirSync(targetPath)) {
        walk(path.join(targetPath, child));
      }
    } else if (stat.isFile()) {
      const fileContent = fs.readFileSync(targetPath, 'utf-8');
      for (let i = 0; i < identityValues.length; i++) {
        const val = identityValues[i];
        const desc = descriptors[i];
        if (val && desc && fileContent.includes(val)) {
          const allowed = allowlistMap.get(desc.sha256Hash);
          if (allowed) {
            allowedHits.push({ file: targetPath, descriptor: desc, reason: allowed.reason });
          } else {
            leaks.push({ file: targetPath, descriptor: desc });
          }
        }
      }
    }
  };

  for (const dir of targetDirs) {
    walk(dir);
  }

  return { leaks, allowedHits };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const privateDir = path.join(process.cwd(), 'private');

  if (!fs.existsSync(privateDir)) {
    console.log(
      'NOTICE: private/ directory is not present; skipping local HAR identity extraction.'
    );
    process.exit(0);
  }

  console.log('Auditing identity privacy against local private/*.har recordings...');
  console.log('Identity keys checked:');
  console.log(IDENTITY_KEYS.join(', '));

  const { values, descriptors } = extractIdentityEntries(privateDir);
  console.log(
    `\nIdentified ${descriptors.length} identity values in raw HARs (printing descriptors only):`
  );
  for (const d of descriptors) {
    console.log(
      `  - Key: ${d.sourceKey} | HAR: ${d.sourceHar} | Length: ${d.length} | SHA256: ${d.sha256Hash}`
    );
  }

  // Load and validate allowlist
  const allowlistPath = path.join(process.cwd(), 'scripts', 'identity-allowlist.json');
  let allowlist: AllowlistEntry[] = [];
  if (fs.existsSync(allowlistPath)) {
    allowlist = JSON.parse(fs.readFileSync(allowlistPath, 'utf-8'));
    const forbiddenValues = extractForbiddenAllowlistValues(privateDir);
    assertAllowlistRules(allowlist, forbiddenValues);
    console.log(
      `\nLoaded ${allowlist.length} allowlist rule(s); verified 0 protected field conflicts.`
    );
  }

  const targetDirs = [
    path.join(process.cwd(), 'tests', 'fixtures'),
    path.join(process.cwd(), 'docs'),
  ];

  console.log('\nScanning tests/fixtures/ and docs/ for real identity leaks...');
  const { leaks, allowedHits } = scanFilesForLeaks(targetDirs, values, descriptors, allowlist);

  if (allowedHits.length > 0) {
    console.log(`\nAllowlisted non-identity matches (${allowedHits.length}):`);
    for (const h of allowedHits) {
      console.log(`  - allowed: ${h.reason} (file: ${h.file}, hash: ${h.descriptor.sha256Hash})`);
    }
  }

  if (leaks.length > 0) {
    console.error(`\nFAILED: Found ${leaks.length} identity leak(s)!`);
    for (const l of leaks) {
      console.error(`  - Leak in file: ${l.file}`);
      console.error(
        `    Key: ${l.descriptor.sourceKey} (HAR: ${l.descriptor.sourceHar}, SHA256: ${l.descriptor.sha256Hash})`
      );
    }
    process.exit(1);
  } else {
    console.log('\nPASSED: 0 identity leaks detected across all target directories.');
    process.exit(0);
  }
}
