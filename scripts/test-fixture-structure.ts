import * as fs from 'node:fs';
import * as path from 'node:path';
import { TARGET_FIXTURES, FORBIDDEN_PATTERNS } from './sanitize-fixtures.ts';

const fixtureDir = path.join(process.cwd(), 'tests', 'fixtures', 'hackerrank');

console.log('Running CI-Safe Fixture Structure & Leak Audit (no private/ access)...\n');

let overallSuccess = true;
let totalVerified = 0;

for (const target of TARGET_FIXTURES) {
  const fixturePath = path.join(fixtureDir, target.filename);
  if (!fs.existsSync(fixturePath)) {
    console.error(`ERROR: Missing fixture file: ${target.filename}`);
    overallSuccess = false;
    continue;
  }

  const rawText = fs.readFileSync(fixturePath, 'utf-8');
  let json: Record<string, unknown>;
  try {
    json = JSON.parse(rawText) as Record<string, unknown>;
  } catch (err) {
    console.error(`ERROR: Corrupted JSON in ${target.filename}:`, err);
    overallSuccess = false;
    continue;
  }

  const errors: string[] = [];

  // 1. Verify _meta block
  const meta = json._meta as Record<string, unknown> | undefined;
  if (!meta || typeof meta !== 'object') {
    errors.push('Missing or invalid _meta block');
  } else {
    if (meta.sourceHar !== target.harFile) {
      errors.push(`_meta.sourceHar mismatch: expected ${target.harFile}, got ${meta.sourceHar}`);
    }
    if (typeof meta.sourceEndpoint !== 'string' || !meta.sourceEndpoint.startsWith('https://')) {
      errors.push('_meta.sourceEndpoint must be a valid https URL');
    }
    if (meta.sourceType !== target.sourceType) {
      errors.push(
        `_meta.sourceType mismatch: expected ${target.sourceType}, got ${meta.sourceType}`
      );
    }
    if (meta.harEntryIndex !== target.harIndex) {
      errors.push(
        `_meta.harEntryIndex mismatch: expected ${target.harIndex}, got ${meta.harEntryIndex}`
      );
    }
    if (typeof meta.method !== 'string' || meta.method.length === 0) {
      errors.push('_meta.method must be a non-empty string');
    }
    if (typeof meta.status !== 'number' || meta.status < 100 || meta.status > 599) {
      errors.push('_meta.status must be a valid HTTP status code');
    }
    if (typeof meta.dateRecorded !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(meta.dateRecorded)) {
      errors.push('_meta.dateRecorded must be an ISO date string (YYYY-MM-DD)');
    }
    if (typeof meta.schemaVersion !== 'number' || meta.schemaVersion < 1) {
      errors.push('_meta.schemaVersion must be >= 1');
    }
    if (typeof meta.description !== 'string' || meta.description.length === 0) {
      errors.push('_meta.description must be a non-empty string');
    }
  }

  // 2. Verify request / response blocks
  const req = json.request as Record<string, unknown> | undefined;
  if (!req || typeof req !== 'object') {
    errors.push('Missing request block');
  } else {
    if (typeof req.method !== 'string' || typeof req.url !== 'string') {
      errors.push('request must have method and url strings');
    }
    if (!Array.isArray(req.headers)) {
      errors.push('request.headers must be an array');
    }
  }

  const res = json.response as Record<string, unknown> | undefined;
  if (!res || typeof res !== 'object') {
    errors.push('Missing response block');
  } else {
    if (typeof res.status !== 'number') {
      errors.push('response.status must be a number');
    }
    if (!Array.isArray(res.headers)) {
      errors.push('response.headers must be an array');
    }
    if (res.body === undefined) {
      errors.push('response.body is missing');
    }
  }

  // 3. Secret leak check
  const leaks: string[] = [];
  for (const pat of FORBIDDEN_PATTERNS) {
    if (pat.test(rawText)) {
      leaks.push(pat.toString());
    }
  }
  if (leaks.length > 0) {
    errors.push(`Secret leaks detected: ${leaks.join(', ')}`);
  }

  if (errors.length > 0) {
    console.error(`FAILED: ${target.filename}`);
    for (const e of errors) {
      console.error(`  - ${e}`);
    }
    overallSuccess = false;
  } else {
    console.log(`PASSED: ${target.filename} (structure valid, _meta fields present, leak-free)`);
    totalVerified++;
  }
}

console.log(`\n================================================================`);
console.log(`Total fixtures verified: ${totalVerified} / ${TARGET_FIXTURES.length}`);

if (overallSuccess && totalVerified === TARGET_FIXTURES.length) {
  console.log('CI RESULT: ALL FIXTURES PASS STRUCTURAL VALIDATION');
  process.exit(0);
} else {
  console.error('CI RESULT: FIXTURE STRUCTURAL VALIDATION FAILED');
  process.exit(1);
}
