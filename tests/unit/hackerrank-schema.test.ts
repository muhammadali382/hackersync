import { describe, it, expect } from 'vitest';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { ErrorCode } from '../../src/shared/errors.ts';
import {
  SubmitResponseSchema,
  SubmissionResponseSchema,
  SubmissionsListResponseSchema,
  ChallengeDetailSchema,
  ChallengeRestResponseSchema,
  EmbeddedInitialStateSchema,
  parseHackerRankPayload,
} from '../../src/adapters/hackerrank/schema.ts';

function loadFixtureBody(filename: string): unknown {
  const fullPath = path.resolve(process.cwd(), 'tests/fixtures/hackerrank', filename);
  const raw = JSON.parse(fs.readFileSync(fullPath, 'utf-8')) as {
    response: { body: unknown };
  };
  return raw.response.body;
}

describe('HackerRank Adapter Zod Schemas (P3-T1)', () => {
  it('validates submission-submit.json (POST submit initial Processing response)', () => {
    const body = loadFixtureBody('submission-submit.json');
    const res = parseHackerRankPayload(
      'POST /rest/contests/{contest}/challenges/{slug}/submissions',
      SubmitResponseSchema,
      body
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.status).toBe(true);
      expect(res.value.model.id).toBe(486422449);
      expect(res.value.model.status).toBe('Processing');
      expect(res.value.model.slug).toBe('py-hello-world');
      expect(res.value.model.contest_slug).toBe('master');
      expect(res.value.model.language).toBe('pypy3');
    }
  });

  it.each([
    ['submission-accepted.json', 'Accepted', 1, 'pypy3'],
    ['submission-wrong-answer.json', 'Wrong Answer', 0, 'pypy3'],
    ['submission-compilation-error.json', 'Compilation error', 0, 'cpp'],
    ['submission-timeout.json', 'Terminated due to timeout', 0, 'cpp'],
    ['submission-runtime-error.json', 'Runtime Error', 0, 'cpp'],
    ['submission-partial-score.json', 'Wrong Answer', 0, 'cpp'],
    ['submission-cpp20.json', 'Wrong Answer', 0, 'cpp20'],
  ])(
    'validates single submission fixture %s (status: %s)',
    (filename, expectedStatus, expectedSolved, expectedLang) => {
      const body = loadFixtureBody(filename);
      const res = parseHackerRankPayload(
        'GET /rest/contests/{contest}/challenges/{slug}/submissions/{id}',
        SubmissionResponseSchema,
        body
      );
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.value.model.status).toBe(expectedStatus);
        expect(res.value.model.solved).toBe(expectedSolved);
        expect(res.value.model.language).toBe(expectedLang);
        expect(res.value.model.contest_slug).toBe('master');
      }
    }
  );

  it('validates per-challenge and global submissions lists', () => {
    const listBody = loadFixtureBody('submissions-list.json');
    const listRes = parseHackerRankPayload(
      'GET /rest/contests/{contest}/challenges/{slug}/submissions/',
      SubmissionsListResponseSchema,
      listBody
    );
    expect(listRes.ok).toBe(true);
    if (listRes.ok) {
      expect(listRes.value.total).toBe(3);
      expect(listRes.value.models).toHaveLength(3);
      expect(listRes.value.models[0]?.challenge.slug).toBe('py-hello-world');
    }

    const globalBody = loadFixtureBody('submissions-global-list.json');
    const globalRes = parseHackerRankPayload(
      'GET /rest/contests/master/submissions',
      SubmissionsListResponseSchema,
      globalBody
    );
    expect(globalRes.ok).toBe(true);
    if (globalRes.ok) {
      expect(globalRes.value.total).toBe(5);
      expect(globalRes.value.models).toHaveLength(5);
      expect(globalRes.value.models[0]?.status).toBe('Accepted');
    }
  });

  it('validates challenge-details.json (HTML initial state detail object) and challenge-details-rest.json (REST endpoint)', () => {
    const htmlDetailBody = loadFixtureBody('challenge-details.json');
    const htmlRes = parseHackerRankPayload(
      'HTML initial state challenge.detail',
      ChallengeDetailSchema,
      htmlDetailBody
    );
    expect(htmlRes.ok).toBe(true);
    if (htmlRes.ok) {
      expect(htmlRes.value.slug).toBe('cpp-hello-world');
      expect(htmlRes.value.difficulty_name).toBe('Easy');
      expect(htmlRes.value.track?.track_name).toBe('C++');
    }

    const wrappedStateRes = parseHackerRankPayload(
      'HTML initial state wrapper',
      EmbeddedInitialStateSchema,
      {
        community: {
          challenges: {
            challenge: {
              'master/cpp-hello-world': { detail: htmlDetailBody },
            },
          },
        },
      }
    );
    expect(wrappedStateRes.ok).toBe(true);

    const restBody = loadFixtureBody('challenge-details-rest.json');
    const restRes = parseHackerRankPayload(
      'GET /rest/contests/master/challenges/{slug}/',
      ChallengeRestResponseSchema,
      restBody
    );
    expect(restRes.ok).toBe(true);
    if (restRes.ok) {
      expect(restRes.value.status).toBe(true);
      expect(restRes.value.model.slug).toBe('py-if-else');
      expect(restRes.value.model.difficulty_name).toBe('Easy');
      expect(restRes.value.model.track?.track_name).toBe('Python');
    }
  });

  it('allows non-practice assessment fields (company object, non-master contest_slug) without throwing schema error so assessment guard handles them', () => {
    const body = structuredClone(loadFixtureBody('submission-accepted.json')) as {
      model: Record<string, unknown>;
    };
    body.model['contest_slug'] = 'acme-hiring-assessment-2026';
    body.model['company'] = { id: 42, name: 'Acme Corp' };
    body.model['is_custom'] = true;

    const res = parseHackerRankPayload(
      'GET /rest/contests/{contest}/challenges/{slug}/submissions/{id}',
      SubmissionResponseSchema,
      body
    );
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.value.model.contest_slug).toBe('acme-hiring-assessment-2026');
      expect(res.value.model.company).toEqual({ id: 42, name: 'Acme Corp' });
      expect(res.value.model.is_custom).toBe(true);
    }
  });

  describe('Schema Drift -> ADAPTER_SCHEMA_MISMATCH with endpoint name and no partial output', () => {
    it('fails closed when a required field is missing or renamed on submission verdict', () => {
      const drifted = structuredClone(loadFixtureBody('submission-accepted.json')) as {
        model: Record<string, unknown>;
      };
      delete drifted.model['status'];
      drifted.model['verdict_renamed'] = 'Accepted';

      const endpoint = 'GET /rest/contests/master/challenges/py-hello-world/submissions/486422465';
      const res = parseHackerRankPayload(endpoint, SubmissionResponseSchema, drifted);

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
        expect(res.error.endpoint).toBe(endpoint);
        expect(res.error.message).toContain(endpoint);
        expect(res.error.message).toContain('model.status');
        expect(res.error.message).not.toContain('Neutral test solution');
        expect('value' in res).toBe(false);
      }
    });

    it('fails closed when code field changes type or disappears', () => {
      const drifted = structuredClone(loadFixtureBody('submission-accepted.json')) as {
        model: Record<string, unknown>;
      };
      drifted.model['code'] = { secret: 'should_not_leak_value' };

      const endpoint = 'GET /rest/contests/master/challenges/py-hello-world/submissions/486422465';
      const res = parseHackerRankPayload(endpoint, SubmissionResponseSchema, drifted);

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
        expect(res.error.message).toContain('model.code');
        expect(res.error.message).not.toContain('should_not_leak_value');
      }
    });

    it('fails closed on drifted submissions list wrapper', () => {
      const drifted = { items: [], count: 0 };
      const endpoint = 'GET /rest/contests/master/submissions';
      const res = parseHackerRankPayload(endpoint, SubmissionsListResponseSchema, drifted);

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
        expect(res.error.endpoint).toBe(endpoint);
        expect(res.error.message).toContain('models');
      }
    });

    it('fails closed on drifted challenge details REST wrapper', () => {
      const drifted = { status: true, challenge: { slug: 'py-if-else' } };
      const endpoint = 'GET /rest/contests/master/challenges/py-if-else/';
      const res = parseHackerRankPayload(endpoint, ChallengeRestResponseSchema, drifted);

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe(ErrorCode.ADAPTER_SCHEMA_MISMATCH);
        expect(res.error.endpoint).toBe(endpoint);
        expect(res.error.message).toContain('model');
      }
    });
  });
});
