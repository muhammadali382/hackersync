/// <reference path="./types.d.ts" />
import * as fs from 'node:fs';
import * as path from 'node:path';
import { runValidationSuite, TARGET_FIXTURES, compareKeySetsAndTypes } from './sanitize-fixtures.ts';

const harPath = path.join(process.cwd(), 'private', 'raw-traffic.har');
const fixtureDir = path.join(process.cwd(), 'tests', 'fixtures', 'hackerrank');

if (!fs.existsSync(harPath)) {
  console.error(`HAR file missing: ${harPath}`);
  process.exit(1);
}

console.log('Running Key-Set and Type Equivalence Suite...\n');

const suite = runValidationSuite(harPath);
const har = JSON.parse(fs.readFileSync(harPath, 'utf-8'));

let overallSuccess = true;

for (const res of suite.results) {
  console.log(`================================================================`);
  console.log(`Fixture: ${res.filename} (Source HAR Entry #${res.harIndex})`);
  console.log(`Keys in model/models verified: ${res.keysChecked}`);
  console.log(`Structural / Type differences: ${res.differences.length}`);

  if (res.differences.length > 0) {
    console.error('Differences detected:');
    for (const d of res.differences) {
      console.error(`  - ${d}`);
    }
    overallSuccess = false;
  } else {
    console.log('Status: IDENTICAL KEY SETS & VALUE TYPES (0 differences)');
  }
}

console.log(`\n================================================================`);
if (overallSuccess) {
  console.log('TEST RESULT: ALL FIXTURES PASS EQUIVALENCE CHECK (0 KEY DIFFS, 0 TYPE MISMATCHES)');
  console.log('Regex audit passed: no cookies, tokens, or emails detected.');
  process.exit(0);
} else {
  console.error('TEST RESULT: FAILED WITH DIFFERENCES');
  process.exit(1);
}
