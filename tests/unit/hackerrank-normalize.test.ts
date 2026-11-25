import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import type {
  ChallengeDetail,
  HackerRankSubmissionModel,
  SubmissionListItem,
} from '../../src/adapters/hackerrank/schema.ts';
import {
  normalizeChallenge,
  normalizeSubmission,
  normalizeSubmissionSummary,
} from '../../src/adapters/hackerrank/normalize.ts';

function loadJsonBody<T>(filename: string): T {
  const fullPath = path.resolve(process.cwd(), 'tests/fixtures/hackerrank', filename);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as {
    response: { body: T };
  };
  return raw.response.body;
}

describe('HackerRank Normalization to Core Domain Types (P3-T6)', () => {
  it('normalizes accepted submission fixture with real language mapping and track domain', () => {
    const body = loadJsonBody<{ model: HackerRankSubmissionModel }>('submission-accepted.json');
    const res = normalizeSubmission(body.model);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.submissionId).toBe(486422465);
      expect(res.value.slug).toBe('py-hello-world');
      expect(res.value.contestSlug).toBe('master');
      expect(res.value.title).toBe('Say "Hello, World!" With Python');
      expect(res.value.languageId).toBe('pypy3');
      expect(res.value.languageExt).toBe('py');
      expect(res.value.languageLabel).toBe('PyPy 3');
      expect(res.value.languageKnown).toBe(true);
      expect(res.value.verdictStatus).toBe('Accepted');
      expect(res.value.solved).toBe(true);
      expect(res.value.domain).toBe('Python');
      expect(res.value.subdomain).toBe('Introduction');
      expect(res.value.submittedAtMs).toBe(1793501533 * 1000);
      expect(res.value.submittedAtIso).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    }
  });

  it('normalizes cpp20 submission and falls back gracefully on unknown language IDs', () => {
    const cppBody = loadJsonBody<{ model: HackerRankSubmissionModel }>('submission-cpp20.json');
    const rCpp = normalizeSubmission(cppBody.model);
    expect(rCpp.ok).toBe(true);
    if (rCpp.ok) {
      expect(rCpp.value.languageExt).toBe('cpp');
      expect(rCpp.value.languageLabel).toBe('C++20');
      expect(rCpp.value.languageKnown).toBe(true);
      expect(rCpp.value.solved).toBe(false);
    }

    const unknownModel: HackerRankSubmissionModel = {
      ...cppBody.model,
      language: 'mystery_dialect_9',
    };
    const rUnknown = normalizeSubmission(unknownModel);
    expect(rUnknown.ok).toBe(true);
    if (rUnknown.ok) {
      expect(rUnknown.value.languageExt).toBe('txt');
      expect(rUnknown.value.languageLabel).toBe('mystery_dialect_9');
      expect(rUnknown.value.languageKnown).toBe(false);
    }
  });

  it('normalizes both HTML initial-state and REST challenge detail payloads', () => {
    const htmlDetail = loadJsonBody<ChallengeDetail>('challenge-details.json');
    const htmlNorm = normalizeChallenge(htmlDetail);
    expect(htmlNorm.ok).toBe(true);
    if (htmlNorm.ok) {
      expect(htmlNorm.value.challengeId).toBe(8038);
      expect(htmlNorm.value.slug).toBe('cpp-hello-world');
      expect(htmlNorm.value.contestSlug).toBe('master');
      expect(htmlNorm.value.difficulty).toBe('Easy');
      expect(htmlNorm.value.domain).toBe('C++');
      expect(htmlNorm.value.subdomain).toBe('Introduction');
      expect(htmlNorm.value.url).toBe(
        'https://www.hackerrank.com/challenges/cpp-hello-world/problem'
      );
      expect(htmlNorm.value.languages).toEqual(['cpp', 'cpp14', 'cpp20']);
    }

    const restBody = loadJsonBody<{ model: ChallengeDetail }>('challenge-details-rest.json');
    const restNorm = normalizeChallenge(restBody.model);
    expect(restNorm.ok).toBe(true);
    if (restNorm.ok) {
      expect(restNorm.value.challengeId).toBe(22447);
      expect(restNorm.value.slug).toBe('py-if-else');
      expect(restNorm.value.url).toBe('https://www.hackerrank.com/challenges/py-if-else/problem');
      expect(restNorm.value.domain).toBe('Python');
    }
  });

  it('builds contest-scoped problem URLs when contestSlug is not master', () => {
    const htmlDetail = loadJsonBody<ChallengeDetail>('challenge-details.json');
    const contestChallenge: ChallengeDetail = {
      ...htmlDetail,
      contest_slug: 'projecteuler',
      slug: 'euler001',
    };
    const res = normalizeChallenge(contestChallenge);
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.url).toBe(
        'https://www.hackerrank.com/contests/projecteuler/challenges/euler001/problem'
      );
    }
  });

  it('normalizes global submission history items for bulk import', () => {
    const listBody = loadJsonBody<{ models: SubmissionListItem[] }>('submissions-global-list.json');
    const first = listBody.models[0];
    expect(first).toBeDefined();
    const res = normalizeSubmissionSummary(first!);

    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.submissionId).toBe(486422667);
      expect(res.value.slug).toBe('py-if-else');
      expect(res.value.title).toBe('Python If-Else');
      expect(res.value.contestId).toBe(1);
      expect(res.value.languageExt).toBe('py');
      expect(res.value.verdictStatus).toBe('Accepted');
      expect(res.value.submittedAtMs).toBe(1793502270 * 1000);
    }
  });
});
