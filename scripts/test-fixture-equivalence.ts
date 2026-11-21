import * as fs from 'node:fs';
import * as path from 'node:path';
import {
  TARGET_FIXTURES,
  compareKeySetsAndTypes,
  sanitizeEntry,
  FORBIDDEN_PATTERNS,
} from './sanitize-fixtures.ts';

const privateDir = path.join(process.cwd(), 'private');
const fixtureDir = path.join(process.cwd(), 'tests', 'fixtures', 'hackerrank');

if (!fs.existsSync(privateDir)) {
  console.log('SKIPPED: private/ not present (local-only check)');
  process.exit(0);
}

console.log('Running Comprehensive Key-Set, Value-Type, and Leak Equivalence Suite...\n');

let overallSuccess = true;
let totalKeysVerified = 0;

for (const target of TARGET_FIXTURES) {
  const harPath = path.join(privateDir, target.harFile);
  if (!fs.existsSync(harPath)) {
    console.error(`HAR file missing: ${target.harFile}`);
    overallSuccess = false;
    continue;
  }

  const har = JSON.parse(fs.readFileSync(harPath, 'utf-8'));
  const entry = har.log.entries[target.harIndex];
  if (!entry) {
    console.error(`Entry ${target.harIndex} missing in ${target.harFile}`);
    overallSuccess = false;
    continue;
  }

  const { fixture, rawResBody } = sanitizeEntry(entry, {
    harFile: target.harFile,
    harIndex: target.harIndex,
    filename: target.filename,
    sourceType: target.sourceType,
    description: target.description,
    dateRecorded: '2026-10-31',
    schemaVersion: 1,
    customExtractor: target.customExtractor,
  });

  // Verify response structural and type equivalence
  const diffs = compareKeySetsAndTypes(rawResBody, fixture.response.body, 'response.body');

  // Verify on-disk fixture matches
  const fixturePath = path.join(fixtureDir, target.filename);
  let diskDiffs: string[] = [];
  let jsonString = JSON.stringify(fixture, null, 2);
  let provenanceMatch = true;
  let provenanceError = '';
  if (fs.existsSync(fixturePath)) {
    const onDisk = JSON.parse(fs.readFileSync(fixturePath, 'utf-8'));
    diskDiffs = compareKeySetsAndTypes(
      fixture.response.body,
      onDisk.response.body,
      'disk.response.body'
    );
    jsonString = fs.readFileSync(fixturePath, 'utf-8');

    // Provenance check: HAR entry at sourceHar/harEntryIndex must have the same method and URL as _meta.sourceEndpoint
    if (onDisk._meta) {
      const expectedMethod = onDisk._meta.method;
      const expectedUrl = onDisk._meta.sourceEndpoint;
      const actualMethod = entry.request.method;
      const actualUrl = entry.request.url;

      if (actualMethod !== expectedMethod || actualUrl !== expectedUrl) {
        provenanceMatch = false;
        provenanceError = `Provenance mismatch for ${target.filename}: expected ${expectedMethod} ${expectedUrl}, but ${target.harFile} entry #${target.harIndex} is ${actualMethod} ${actualUrl}`;
      }
    }
  }

  // Count keys
  let keyCount = 0;
  if (typeof rawResBody === 'object' && rawResBody !== null) {
    const m = (rawResBody as any).model || (rawResBody as any).models?.[0];
    if (m && typeof m === 'object') {
      keyCount = Object.keys(m).length;
    } else {
      keyCount = Object.keys(rawResBody).length;
    }
  }
  totalKeysVerified += keyCount;

  // Regex leak check
  const leaks: string[] = [];
  for (const pat of FORBIDDEN_PATTERNS) {
    if (pat.test(jsonString)) {
      leaks.push(pat.toString());
    }
  }

  console.log(`================================================================`);
  console.log(`Fixture: ${target.filename} (from ${target.harFile} Entry #${target.harIndex})`);
  console.log(`Keys in payload: ${keyCount}`);
  console.log(`Differences with raw HAR: ${diffs.length}`);
  console.log(`Differences with disk file: ${diskDiffs.length}`);
  console.log(`Forbidden leaks detected: ${leaks.length}`);
  console.log(`Provenance verified: ${provenanceMatch ? 'YES' : 'NO'}`);

  if (diffs.length > 0 || diskDiffs.length > 0 || leaks.length > 0 || !provenanceMatch) {
    overallSuccess = false;
    if (!provenanceMatch) console.error('Provenance error:', provenanceError);
    if (diffs.length > 0) console.error('HAR diffs:', diffs.slice(0, 5));
    if (diskDiffs.length > 0) console.error('Disk diffs:', diskDiffs.slice(0, 5));
    if (leaks.length > 0) console.error('Leaks:', leaks);
  } else {
    console.log('Status: 100% EQUIVALENT & LEAK-FREE (0 diffs, 0 leaks, provenance verified)');
  }
}

console.log(`\n================================================================`);
console.log(`Total fixtures verified: ${TARGET_FIXTURES.length}`);
console.log(`Total keys checked: ${totalKeysVerified}`);

if (overallSuccess) {
  console.log('TEST RESULT: ALL FIXTURES PASS EQUIVALENCE & LEAK CHECK');
  process.exit(0);
} else {
  console.error('TEST RESULT: FAILED');
  process.exit(1);
}
