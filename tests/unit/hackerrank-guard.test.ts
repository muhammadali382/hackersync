import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ErrorCode } from '../../src/shared/errors.ts';
import type {
  ChallengeDetail,
  HackerRankSubmissionModel,
  SubmissionListItem,
} from '../../src/adapters/hackerrank/schema.ts';
import {
  classifyHackerRankUrl,
  classifyListItemContext,
  classifySubmissionContext,
  evaluateAssessmentGuard,
} from '../../src/adapters/hackerrank/guard.ts';

function loadBody<T>(filename: string): T {
  const fullPath = path.resolve(process.cwd(), 'tests/fixtures/hackerrank', filename);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as {
    response: { body: T };
  };
  return raw.response.body;
}

describe('HackerRank Assessment Guard Classification & Fail-Closed Suite (P3-T7)', () => {
  describe('classifyHackerRankUrl', () => {
    it.each([
      'https://www.hackerrank.com/challenges/py-hello-world/problem',
      'https://www.hackerrank.com/challenges/cpp-hello-world/problem?isFullScreen=true',
      'https://www.hackerrank.com/rest/contests/master/challenges/py-hello-world/submissions',
      'https://www.hackerrank.com/rest/contests/master/challenges/py-if-else/',
      'https://www.hackerrank.com/rest/contests/master/submissions?offset=0&limit=10',
    ])('classifies practice URL %s as practice', (url) => {
      expect(classifyHackerRankUrl(url)).toBe('practice');
    });

    it.each([
      'https://www.hackerrank.com/contests/projecteuler/challenges/euler001/problem',
      'https://www.hackerrank.com/rest/contests/hiring-2026/challenges/q1/submissions',
    ])('classifies non-master contest URL %s as contest', (url) => {
      expect(classifyHackerRankUrl(url)).toBe('contest');
    });

    it.each([
      'https://www.hackerrank.com/test/abc123def/questions',
      'https://www.hackerrank.com/tests/12345',
      'https://www.hackerrank.com/recruit/candidates/123',
      'https://www.hackerrank.com/work/tests/abc',
      'https://www.hackerrank.com/interview/room-xyz',
      'https://www.hackerrank.com/assessment/123',
    ])('classifies assessment/interview URL %s as company_assessment', (url) => {
      expect(classifyHackerRankUrl(url)).toBe('company_assessment');
    });

    it.each([
      'https://www.hackerrank.com/some/unknown/new/route',
      'http://www.hackerrank.com/challenges/py-hello-world/problem',
      'https://evil.example.com/challenges/py-hello-world/problem',
      'not-a-valid-url',
      '',
    ])('classifies unclassifiable or insecure URL %s as unclassifiable (fail closed)', (url) => {
      expect(classifyHackerRankUrl(url)).toBe('unclassifiable');
    });
  });

  describe('classifySubmissionContext & evaluateAssessmentGuard (Fail Closed)', () => {
    it('allows verified practice fixtures (submission-accepted + challenge-details-rest + challenge-details)', () => {
      const sub = loadBody<{ model: HackerRankSubmissionModel }>('submission-accepted.json').model;
      const challengeRest = loadBody<{ model: ChallengeDetail }>(
        'challenge-details-rest.json'
      ).model;
      const challengeHtml = loadBody<ChallengeDetail>('challenge-details.json');

      expect(
        classifySubmissionContext({
          submission: sub,
          challenge: challengeRest,
          sourceUrl:
            'https://www.hackerrank.com/rest/contests/master/challenges/py-hello-world/submissions/486422465',
        })
      ).toEqual({
        allowed: true,
        classification: 'practice',
      });

      expect(
        evaluateAssessmentGuard({
          submission: sub,
          challenge: challengeHtml,
          assessmentGuardEnabled: true,
        })
      ).toEqual({ ok: true, value: 'practice' });
    });

    it('fails closed with SKIPPED_ASSESSMENT when contest_slug is not master or missing', () => {
      const base = loadBody<{ model: HackerRankSubmissionModel }>('submission-accepted.json').model;

      for (const badContest of ['projecteuler', 'acme-hiring-test', '', 'MASTER']) {
        const res = evaluateAssessmentGuard({
          submission: { ...base, contest_slug: badContest },
          assessmentGuardEnabled: true,
        });
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.error.code).toBe(ErrorCode.SKIPPED_ASSESSMENT);
      }
    });

    it('fails closed with SKIPPED_ASSESSMENT when company is non-null or undefined', () => {
      const base = loadBody<{ model: HackerRankSubmissionModel }>('submission-accepted.json').model;

      const withCompanyObj = evaluateAssessmentGuard({
        submission: { ...base, company: { id: 10, name: 'Acme' } },
        assessmentGuardEnabled: true,
      });
      expect(withCompanyObj.ok).toBe(false);
      if (!withCompanyObj.ok) expect(withCompanyObj.error.code).toBe(ErrorCode.SKIPPED_ASSESSMENT);

      const withCompanyUndef = evaluateAssessmentGuard({
        submission: { ...base, company: undefined },
        assessmentGuardEnabled: true,
      });
      expect(withCompanyUndef.ok).toBe(false);
      if (!withCompanyUndef.ok)
        expect(withCompanyUndef.error.code).toBe(ErrorCode.SKIPPED_ASSESSMENT);
    });

    it('fails closed with SKIPPED_ASSESSMENT when custom or is_custom is true or undefined', () => {
      const base = loadBody<{ model: HackerRankSubmissionModel }>('submission-accepted.json').model;

      for (const override of [
        { custom: true },
        { is_custom: true },
        { custom: undefined },
        { is_custom: undefined },
      ]) {
        const res = evaluateAssessmentGuard({
          submission: { ...base, ...override },
          assessmentGuardEnabled: true,
        });
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.error.code).toBe(ErrorCode.SKIPPED_ASSESSMENT);
      }
    });

    it('fails closed if linked ChallengeDetail carries non-null company_id or custom flags', () => {
      const sub = loadBody<{ model: HackerRankSubmissionModel }>('submission-accepted.json').model;
      const challenge = loadBody<ChallengeDetail>('challenge-details.json');

      const res = evaluateAssessmentGuard({
        submission: sub,
        challenge: { ...challenge, company_id: 777 },
        assessmentGuardEnabled: true,
      });
      expect(res.ok).toBe(false);
      if (!res.ok) expect(res.error.code).toBe(ErrorCode.SKIPPED_ASSESSMENT);
    });

    it('fails closed if sourceUrl is company_assessment or unclassifiable even when payload says master', () => {
      const sub = loadBody<{ model: HackerRankSubmissionModel }>('submission-accepted.json').model;

      for (const badUrl of [
        'https://www.hackerrank.com/test/company-round-1',
        'https://www.hackerrank.com/unrecognized/path',
      ]) {
        const res = evaluateAssessmentGuard({
          submission: sub,
          sourceUrl: badUrl,
          assessmentGuardEnabled: true,
        });
        expect(res.ok).toBe(false);
        if (!res.ok) expect(res.error.code).toBe(ErrorCode.SKIPPED_ASSESSMENT);
      }
    });

    it('permits contest/assessment submission ONLY when assessmentGuardEnabled is explicitly false', () => {
      const base = loadBody<{ model: HackerRankSubmissionModel }>('submission-accepted.json').model;

      const blockedDefault = evaluateAssessmentGuard({
        submission: { ...base, contest_slug: 'projecteuler' },
        assessmentGuardEnabled: true,
      });
      expect(blockedDefault.ok).toBe(false);

      const overrideAllowed = evaluateAssessmentGuard({
        submission: { ...base, contest_slug: 'projecteuler' },
        assessmentGuardEnabled: false,
      });
      expect(overrideAllowed).toEqual({ ok: true, value: 'override' });
    });
  });

  describe('classifyListItemContext (Bulk Import Global List Safety)', () => {
    it('accepts observed practice items from submissions-global-list.json and rejects non-practice contest_id/company', () => {
      const list = loadBody<{ models: SubmissionListItem[] }>('submissions-global-list.json');
      const item = list.models[0]!;

      expect(classifyListItemContext(item).allowed).toBe(true);
      expect(classifyListItemContext({ ...item, contest_id: 99999 }).allowed).toBe(false);
      expect(classifyListItemContext({ ...item, contest_slug: 'hiring-contest' }).allowed).toBe(
        false
      );
      expect(classifyListItemContext({ ...item, company: { name: 'Acme' } }).allowed).toBe(false);
      expect(classifyListItemContext({ ...item, is_custom: true }).allowed).toBe(false);
    });
  });
});
