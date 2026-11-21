import { describe, expect, it, vi } from 'vitest';
import {
  CIRCULAR_MARKER,
  DEPTH_EXCEEDED_MARKER,
  REDACTED_MARKER,
  UNSERIALIZABLE_MARKER,
  createLogger,
  isBase64OrToken,
  isRedactedKey,
  isSecretKey,
  normalizeKey,
  redactString,
  type LogEntry,
} from '../../src/shared/logger.ts';
import { FakeClock } from '../fakes/FakeClock.ts';

describe('createLogger and Redaction Engine', () => {
  const clock = new FakeClock(1700000000000);

  // Helper factory
  function createTestLogger(additionalKeys?: string[], additionalPatterns?: RegExp[]) {
    const entries: LogEntry[] = [];
    const logger = createLogger({
      clock,
      sink: (entry) => entries.push(entry),
      redact: { additionalKeys, additionalPatterns },
    });
    return { logger, entries };
  }

  // ==========================================================================
  // 1. ReDoS Defense Tests
  // ==========================================================================

  describe('ReDoS mitigation', () => {
    it('processes a 5 MB string of "a" in under 100 ms', () => {
      // ReDoS rationale: Pre-capping strings at 2,000 chars before regex prevents
      // polynomial or exponential backtracking on massive non-matching inputs.
      const hugeString = 'a'.repeat(5 * 1024 * 1024);
      const start = performance.now();
      const redacted = redactString(hugeString);
      const duration = performance.now() - start;

      expect(duration).toBeLessThan(100);
      expect(redacted.length).toBeLessThanOrEqual(500);
    });

    it('processes a 5 MB string of "a@" in under 100 ms', () => {
      const hugeString = 'a@'.repeat(2.5 * 1024 * 1024);
      const start = performance.now();
      const redacted = redactString(hugeString);
      const duration = performance.now() - start;

      expect(duration).toBeLessThan(100);
      expect(redacted.length).toBeLessThanOrEqual(500);
    });

    it('processes a 5 MB string of "a." in under 100 ms', () => {
      const hugeString = 'a.'.repeat(2.5 * 1024 * 1024);
      const start = performance.now();
      const redacted = redactString(hugeString);
      const duration = performance.now() - start;

      expect(duration).toBeLessThan(100);
      expect(redacted.length).toBeLessThanOrEqual(500);
    });
  });

  // ==========================================================================
  // 2. Key Matching Tests (Substring vs Exact, Normalization)
  // ==========================================================================

  describe('Key normalization and matching', () => {
    it('normalizes keys correctly by lowercasing and stripping non-alphanumerics', () => {
      expect(normalizeKey('accessToken')).toBe('accesstoken');
      expect(normalizeKey('refresh-token')).toBe('refreshtoken');
      expect(normalizeKey('X_CSRF_Token')).toBe('xcsrftoken');
      expect(normalizeKey('hackerId')).toBe('hackerid');
      expect(normalizeKey('user_id')).toBe('userid');
      expect(normalizeKey('deviceCode')).toBe('devicecode');
      expect(normalizeKey('sessionId')).toBe('sessionid');
      expect(normalizeKey('authorizationHeader')).toBe('authorizationheader');
      expect(normalizeKey('githubToken')).toBe('githubtoken');
      expect(normalizeKey('errorCode')).toBe('errorcode');
      expect(normalizeKey('statusCode')).toBe('statuscode');
    });

    it('redacts all specified sensitive key variants', () => {
      const sensitiveKeys = [
        'accessToken',
        'refresh-token',
        'X_CSRF_Token',
        'hackerId',
        'user_id',
        'deviceCode',
        'sessionId',
        'authorizationHeader',
        'githubToken',
      ];

      for (const k of sensitiveKeys) {
        expect(isSecretKey(k)).toBe(true);
        expect(isRedactedKey(k)).toBe(true);
      }
    });

    it('NEGATIVE TEST: does NOT redact errorCode or statusCode', () => {
      // 'code' requires exact match on normalized key; 'errorcode' and 'statuscode' do not match
      expect(isSecretKey('errorCode')).toBe(false);
      expect(isSecretKey('statusCode')).toBe(false);

      const { logger, entries } = createTestLogger();
      logger.info('Request failed', { errorCode: 'ERR_TIMEOUT', statusCode: 504 });

      expect(entries[0]!.data).toEqual({
        errorCode: 'ERR_TIMEOUT',
        statusCode: 504,
      });
    });

    it('redacts values under normalized sensitive keys in logger data', () => {
      const { logger, entries } = createTestLogger();
      logger.info('Test sensitive fields', {
        accessToken: 'valid-token-123',
        'refresh-token': 'refresh-secret-456',
        X_CSRF_Token: 'csrf-xyz',
        hackerId: 98765,
        user_id: 'user_42',
        deviceCode: 'DEV-1234',
        sessionId: 'sess_9999',
        authorizationHeader: 'Basic dXNlcjpwYXNz',
        githubToken: 'gh_secret',
      });

      const data = entries[0]!.data!;
      expect(data['accessToken']).toBe(REDACTED_MARKER);
      expect(data['refresh-token']).toBe(REDACTED_MARKER);
      expect(data['X_CSRF_Token']).toBe(REDACTED_MARKER);
      expect(data['hackerId']).toBe(REDACTED_MARKER);
      expect(data['user_id']).toBe(REDACTED_MARKER);
      expect(data['deviceCode']).toBe(REDACTED_MARKER);
      expect(data['sessionId']).toBe(REDACTED_MARKER);
      expect(data['authorizationHeader']).toBe(REDACTED_MARKER);
      expect(data['githubToken']).toBe(REDACTED_MARKER);
    });
  });

  // ==========================================================================
  // 3. Useful Diagnostics Survival: SHAs & URL Paths vs Base64
  // ==========================================================================

  describe('Diagnostic survival (SHAs and URL paths)', () => {
    const sha40 = '4b825dc642cb6eb9a060e54bf8d69288fbee4904';
    const sha64 = 'ba8a0684f09d56934c9c2794c4897286a07675f92ff81e053db47f9754b2d6a5';

    it('allows 40-hex and 64-hex commit/tree SHAs under allowed SHA keys', () => {
      const { logger, entries } = createTestLogger();
      logger.info('Git references', {
        sha: sha40,
        oid: sha40,
        commitSha: sha40,
        commit_sha: sha40,
        treeSha: sha40,
        headSha: sha64,
        baseTreeSha: sha40,
      });

      const data = entries[0]!.data!;
      expect(data['sha']).toBe(sha40);
      expect(data['oid']).toBe(sha40);
      expect(data['commitSha']).toBe(sha40);
      expect(data['commit_sha']).toBe(sha40);
      expect(data['treeSha']).toBe(sha40);
      expect(data['headSha']).toBe(sha64);
      expect(data['baseTreeSha']).toBe(sha40);
    });

    it('redacts 40-hex strings under non-SHA keys (e.g. note) or inside messages', () => {
      const { logger, entries } = createTestLogger();
      logger.info(`Pushed commit ${sha40}`, {
        note: sha40,
      });

      expect(entries[0]!.msg).toBe(`Pushed commit ${REDACTED_MARKER}`);
      expect(entries[0]!.data!['note']).toBe(REDACTED_MARKER);
    });

    it('redacts non-40/64 hex strings (e.g. 32-hex MD5/API key) even under allowed keys', () => {
      const hex32 = '5ebe2294ecd0e0f08eab7690d2a6ee69';
      const { logger, entries } = createTestLogger();
      logger.info('MD5 hash', {
        sha: hex32,
      });

      expect(entries[0]!.data!['sha']).toBe(REDACTED_MARKER);
    });

    it('preserves URL paths like HackerRank REST endpoints untouched', () => {
      const urlPath = 'GET /rest/contests/master/challenges/py-hello-world/submissions/486422465';
      const { logger, entries } = createTestLogger();
      logger.info(urlPath, { endpoint: urlPath });

      expect(entries[0]!.msg).toBe(urlPath);
      expect(entries[0]!.data!['endpoint']).toBe(urlPath);
    });

    it('redacts query string parameter values containing tokens while preserving URL paths', () => {
      const fakeToken = 'gh' + 'p_123456789012345678901234567890123456';
      const urlWithToken = `GET /rest/contests/master/submissions?token=${fakeToken}`;

      const { logger, entries } = createTestLogger();
      logger.info(urlWithToken, { request: urlWithToken });

      expect(entries[0]!.msg).toBe(
        `GET /rest/contests/master/submissions?token=${REDACTED_MARKER}`
      );
      expect(entries[0]!.data!['request']).toBe(
        `GET /rest/contests/master/submissions?token=${REDACTED_MARKER}`
      );
    });

    it('correctly evaluates isBase64OrToken vs paths', () => {
      // 4 or more slashes (path): not base64
      expect(
        isBase64OrToken('/rest/contests/master/challenges/py-hello-world/submissions/486422465')
      ).toBe(false);

      // Base64 with padding: is base64
      expect(isBase64OrToken('dGVzdCt2YWx1ZStleGFtcGxlK2Jhc2U2NA==')).toBe(true);

      // High-entropy token with uppercase, lowercase, and digits: is token
      expect(isBase64OrToken('VGhpcyBpcyBhIHNhbXBsZSBiYXNlNjQgc3RyaW5n')).toBe(true);

      // Simple identifier without digits or +/=: not token
      expect(isBase64OrToken('JustSomeVeryLongIdentifierWithoutAnyDigits')).toBe(false);
    });
  });

  // ==========================================================================
  // 4. Value Pattern Redaction (Secrets built via concatenation)
  // ==========================================================================

  describe('Value pattern redaction', () => {
    it('redacts GitHub token prefixes in message and under innocent keys', () => {
      const fakeTokens = [
        'gh' + 'p_123456789012345678901234567890123456',
        'gh' + 'o_123456789012345678901234567890123456',
        'gh' + 'u_123456789012345678901234567890123456',
        'gh' + 's_123456789012345678901234567890123456',
        'gh' + 'r_123456789012345678901234567890123456',
        'github_' + 'pat_123456789012345678901234567890123456',
      ];

      for (const tok of fakeTokens) {
        const { logger, entries } = createTestLogger();
        logger.info(`Found token ${tok}`, { debugField: tok });
        expect(entries[0]!.msg).toBe(`Found token ${REDACTED_MARKER}`);
        expect(entries[0]!.data!['debugField']).toBe(REDACTED_MARKER);
      }
    });

    it('redacts Bearer tokens in message and innocent keys', () => {
      const { logger, entries } = createTestLogger();
      const bearerVal = 'Bearer' + ' ' + 'super-secret-auth-string-12345';
      logger.info(`Auth header: ${bearerVal}`, { header: bearerVal });

      expect(entries[0]!.msg).toBe(`Auth header: ${REDACTED_MARKER}`);
      expect(entries[0]!.data!['header']).toBe(REDACTED_MARKER);
    });

    it('redacts JWT-like strings (three base64url parts)', () => {
      const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozGzSXmlPdReElc123456789';
      const { logger, entries } = createTestLogger();
      logger.info(`Session token ${jwt}`, { tokenInfo: jwt });

      expect(entries[0]!.msg).toBe(`Session token ${REDACTED_MARKER}`);
      expect(entries[0]!.data!['tokenInfo']).toBe(REDACTED_MARKER);
    });

    it('redacts email addresses in message and innocent keys', () => {
      const email = 'developer' + '@' + 'example.org';
      const { logger, entries } = createTestLogger();
      logger.info(`Contact: ${email}`, { target: email });

      expect(entries[0]!.msg).toBe(`Contact: ${REDACTED_MARKER}`);
      expect(entries[0]!.data!['target']).toBe(REDACTED_MARKER);
    });
  });

  // ==========================================================================
  // 5. Structure, Depth, and Truncation Limits
  // ==========================================================================

  describe('Structure and size limits', () => {
    it('recursively redacts nested objects and arrays up to depth 5', () => {
      const { logger, entries } = createTestLogger();
      const nested = {
        lvl1: {
          lvl2: {
            lvl3: {
              lvl4: {
                lvl5: {
                  token: 'secret-token-nested',
                },
              },
            },
          },
        },
      };

      logger.info('Nested object', nested);
      const l1 = entries[0]!.data!['lvl1'] as Record<string, unknown>;
      const l2 = l1['lvl2'] as Record<string, unknown>;
      const l3 = l2['lvl3'] as Record<string, unknown>;
      const l4 = l3['lvl4'] as Record<string, unknown>;
      const l5 = l4['lvl5'] as Record<string, unknown>;
      expect(l5['token']).toBe(REDACTED_MARKER);
    });

    it('enforces depth limit: replaces depth > 5 with [DEPTH_EXCEEDED]', () => {
      const { logger, entries } = createTestLogger();
      const deep = {
        d1: {
          d2: {
            d3: {
              d4: {
                d5: {
                  d6: {
                    tooDeep: 'value',
                  },
                },
              },
            },
          },
        },
      };

      logger.info('Deep object', deep);
      const d1 = entries[0]!.data!['d1'] as Record<string, unknown>;
      const d2 = d1['d2'] as Record<string, unknown>;
      const d3 = d2['d3'] as Record<string, unknown>;
      const d4 = d3['d4'] as Record<string, unknown>;
      const d5 = d4['d5'] as Record<string, unknown>;
      expect(d5['d6']).toBe(DEPTH_EXCEEDED_MARKER);
    });

    it('truncates strings exceeding 500 characters', () => {
      const longSentence = 'The quick brown fox jumps over the lazy dog. '.repeat(20);
      expect(longSentence.length).toBeGreaterThan(500);

      const { logger, entries } = createTestLogger();
      logger.info(longSentence, { longProp: longSentence });

      expect(entries[0]!.msg.length).toBe(500);
      expect((entries[0]!.data!['longProp'] as string).length).toBe(500);
    });

    it('truncates arrays exceeding 20 items', () => {
      const items = Array.from({ length: 50 }, (_, i) => `item_${i}`);
      const { logger, entries } = createTestLogger();
      logger.info('Array truncate', { list: items });

      const list = entries[0]!.data!['list'] as unknown[];
      expect(list.length).toBe(20);
      expect(list[0]).toBe('item_0');
      expect(list[19]).toBe('item_19');
    });

    it('truncates object keys exceeding 30 keys', () => {
      const obj: Record<string, string> = {};
      for (let i = 0; i < 60; i++) {
        obj[`key_${i}`] = `val_${i}`;
      }

      const { logger, entries } = createTestLogger();
      logger.info('Object truncate', obj);

      const keys = Object.keys(entries[0]!.data!);
      expect(keys.length).toBe(30);
    });

    it('safely handles non-JSON values: functions, symbols, bigint, errors', () => {
      const err = new Error('Database connection failed with key: ' + 'secret12345');
      err.stack = 'Secret stack trace that should never appear';

      const { logger, entries } = createTestLogger();
      logger.error('Special types', {
        fn: () => 'do something',
        sym: Symbol('customSymbol'),
        big: 9007199254740993n,
        err,
      });

      const data = entries[0]!.data!;
      expect(data['fn']).toBe('[Function]');
      expect(data['sym']).toBe('Symbol(customSymbol)');
      expect(data['big']).toBe('9007199254740993n');
      expect(data['err']).toContain('[Error: Database connection failed');
      expect(JSON.stringify(data)).not.toContain('Secret stack trace');
    });
  });

  // ==========================================================================
  // 6. Path Stack Cycle Detection & DAG Support
  // ==========================================================================

  describe('Path stack cycle detection and DAG support', () => {
    it('handles cyclic structures without throwing and marks cycles [CIRCULAR]', () => {
      const cyclicObj: Record<string, unknown> = { name: 'cyclicRoot' };
      cyclicObj['self'] = cyclicObj;

      const { logger, entries } = createTestLogger();
      expect(() => logger.info('Logging cyclic', cyclicObj)).not.toThrow();

      expect(entries[0]!.data!['name']).toBe('cyclicRoot');
      expect(entries[0]!.data!['self']).toBe(CIRCULAR_MARKER);
    });

    it('supports shared non-cyclic (DAG) objects without false [CIRCULAR] markers', () => {
      const sharedNode = { sharedId: 'shared_123', label: 'common' };
      const dag = {
        firstRef: sharedNode,
        secondRef: sharedNode,
      };

      const { logger, entries } = createTestLogger();
      logger.info('Logging DAG', dag);

      const data = entries[0]!.data!;
      expect(data['firstRef']).toEqual({ sharedId: 'shared_123', label: 'common' });
      expect(data['secondRef']).toEqual({ sharedId: 'shared_123', label: 'common' });
      expect(data['secondRef']).not.toBe(CIRCULAR_MARKER);
    });
  });

  // ==========================================================================
  // 7. Logger Invariants (Never Throw, No Console Calls)
  // ==========================================================================

  describe('Never throw invariant', () => {
    it('catches throwing getters and emits [UNSERIALIZABLE]', () => {
      const badObj = {
        name: 'test',
        get evilGetter(): never {
          throw new Error('Getter explosion!');
        },
      };

      const { logger, entries } = createTestLogger();
      expect(() => logger.warn('Logging bad getter', badObj)).not.toThrow();

      expect(entries[0]!.msg).toBe('Logging bad getter');
      expect(entries[0]!.data).toEqual({ _logError: UNSERIALIZABLE_MARKER });
    });

    it('catches Proxies that throw on ownKeys and emits [UNSERIALIZABLE]', () => {
      const badProxy = new Proxy(
        {},
        {
          ownKeys() {
            throw new Error('Proxy ownKeys failed!');
          },
        }
      );

      const { logger, entries } = createTestLogger();
      expect(() =>
        logger.warn('Logging bad proxy', badProxy as Record<string, unknown>)
      ).not.toThrow();

      expect(entries[0]!.data).toEqual({ _logError: UNSERIALIZABLE_MARKER });
    });

    it('INVARIANT: logger never invokes any console.* method', () => {
      const consoleSpies = {
        log: vi.spyOn(console, 'log'),
        debug: vi.spyOn(console, 'debug'),
        info: vi.spyOn(console, 'info'),
        warn: vi.spyOn(console, 'warn'),
        error: vi.spyOn(console, 'error'),
        trace: vi.spyOn(console, 'trace'),
      };

      const { logger } = createTestLogger();
      logger.debug('debug message', { k: 1 });
      logger.info('info message', { k: 2 });
      logger.warn('warn message', { k: 3 });
      logger.error('error message', { k: 4 });

      for (const [name, spy] of Object.entries(consoleSpies)) {
        expect(spy, `console.${name} was called!`).not.toHaveBeenCalled();
        spy.mockRestore();
      }
    });
  });

  // ==========================================================================
  // 8. Secret Samples & Fuzzing
  // ==========================================================================

  describe('Realistic secret samples and fuzzing', () => {
    it('redacts 20 realistic fake secret samples completely from sink JSON output', () => {
      const samples: Array<{ label: string; value: string }> = [
        { label: 'ghpToken', value: 'gh' + 'p_abcdef1234567890abcdef1234567890abcd' },
        { label: 'ghoOAuth', value: 'gh' + 'o_1234567890abcdef1234567890abcdef1234' },
        { label: 'ghuUser', value: 'gh' + 'u_1234567890abcdef1234567890abcdef1234' },
        { label: 'ghsServer', value: 'gh' + 's_1234567890abcdef1234567890abcdef1234' },
        { label: 'ghrRefresh', value: 'gh' + 'r_1234567890abcdef1234567890abcdef1234' },
        { label: 'githubPat', value: 'github_' + 'pat_11AAAAAAA0123456789abcdef123456789' },
        { label: 'bearerJwt', value: 'Bearer' + ' ' + 'eyJhbGciOiJIUzI1NiJ9.abc.def' },
        { label: 'bearerCustom', value: 'Bearer' + ' ' + 'my_custom_secret_bearer_token' },
        {
          label: 'jwtHs256',
          value: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.signature123',
        },
        {
          label: 'jwtRs256',
          value: 'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJleHAiOjE3MDAwMDAwMDB9.signature456',
        },
        { label: 'cookieHeader', value: 'Cookie: _hrank_session=0123456789abcdef0123456789abcdef' },
        {
          label: 'setCookieHeader',
          value: 'Set-Cookie: token=0123456789abcdef0123456789abcdef; Path=/',
        },
        { label: 'hrankSession', value: '_hrank_session=0123456789abcdef0123456789abcdef' },
        { label: 'csrfPaddedBase64', value: 'dGVzdCt2YWx1ZStleGFtcGxlK2Jhc2U2NA==' },
        { label: 'base64HighEntropy', value: 'VGhpcyBpcyBhIHNhbXBsZSBiYXNlNjQgc3RyaW5n' },
        { label: 'emailSimple', value: 'developer' + '@' + 'example.org' },
        { label: 'emailTagged', value: 'user.name+tag' + '@' + 'subdomain.example.com' },
        {
          label: 'sha256Hex',
          value: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
        },
        { label: 'md5Hex', value: '5ebe2294ecd0e0f08eab7690d2a6ee69' },
        { label: 'queryToken', value: '?token=secret1234567890abcdef1234567890' },
      ];

      expect(samples.length).toBe(20);

      for (const sample of samples) {
        const { logger, entries } = createTestLogger();
        logger.info(`Processing sample ${sample.label}: ${sample.value}`, {
          innocentField: `Value is ${sample.value}`,
        });

        const entryJson = JSON.stringify(entries[0]);
        expect(entryJson, `Secret leaked for sample ${sample.label}!`).not.toContain(sample.value);
        expect(entryJson).toContain(REDACTED_MARKER);
      }
    });

    it('fuzzes 200 deterministic pseudo-random messages mixing secrets into text', () => {
      let seed = 42;
      function nextRandom() {
        seed = (seed * 1664525 + 1013904223) % 4294967296;
        return seed / 4294967296;
      }

      const secretPool = [
        'gh' + 'p_123456789012345678901234567890123456',
        'Bearer' + ' ' + 'secret_token_val_1234',
        'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.sig12345678',
        'fuzzer' + '@' + 'fuzztest.domain.com',
        'dGVzdCt2YWx1ZStleGFtcGxlK2Jhc2U2NA==',
        'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      ];

      const words = ['request', 'response', 'status', 'user', 'action', 'sync', 'job', 'timer'];

      for (let i = 0; i < 200; i++) {
        const secretIndex = Math.floor(nextRandom() * secretPool.length);
        const secret = secretPool[secretIndex]!;
        const word = words[Math.floor(nextRandom() * words.length)]!;
        const fuzzedMsg = `${word} prefix [${secret}] suffix ${i}`;

        const { logger, entries } = createTestLogger();
        logger.info(fuzzedMsg, { meta: fuzzedMsg });

        const jsonOut = JSON.stringify(entries[0]);
        expect(jsonOut).not.toContain(secret);
      }
    });
  });
});
