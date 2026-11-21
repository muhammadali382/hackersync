import { describe, it, expect } from 'vitest';
import { ESLint } from 'eslint';
import * as path from 'node:path';

describe('ESLint Architecture and Import Boundary Rules', () => {
  const eslint = new ESLint();

  async function lintSnippet(code: string, relativePath: string) {
    const filePath = path.resolve(relativePath);
    const results = await eslint.lintText(code, { filePath });
    const errors = results[0]?.messages.filter((m) => m.severity === 2) ?? [];
    return { results, errors };
  }

  describe('Negative cases: boundary violations must fail with error', () => {
    it('fails when core imports from adapters', async () => {
      const code =
        "import { client } from '../adapters/hackerrank/client.ts';\nconsole.log(client);\n";
      const { errors } = await lintSnippet(code, 'src/core/domain.ts');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('adapters'))
      ).toBe(true);
    });

    it('fails when core uses fetch global', async () => {
      const code = "export const request = () => fetch('https://api.hackerrank.com');\n";
      const { errors } = await lintSnippet(code, 'src/core/pathing.ts');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-globals' && m.message.includes('fetch'))
      ).toBe(true);
    });

    it('fails when core uses Date.now or Math.random (non-deterministic properties)', async () => {
      const codeDate = 'export const getTimestamp = () => Date.now();\n';
      const { errors: dateErrors } = await lintSnippet(codeDate, 'src/core/jobs.ts');
      expect(dateErrors.length).toBeGreaterThan(0);
      expect(
        dateErrors.some(
          (m) => m.ruleId === 'no-restricted-properties' && m.message.includes('Date.now')
        )
      ).toBe(true);

      const codeMath = 'export const getRandom = () => Math.random();\n';
      const { errors: mathErrors } = await lintSnippet(codeMath, 'src/core/retry.ts');
      expect(mathErrors.length).toBeGreaterThan(0);
      expect(
        mathErrors.some(
          (m) => m.ruleId === 'no-restricted-properties' && m.message.includes('Math.random')
        )
      ).toBe(true);
    });

    it('fails when ui uses browser global directly (including .tsx files)', async () => {
      const codeTs = 'export const getActiveTab = () => browser.tabs.query({ active: true });\n';
      const { errors: tsErrors } = await lintSnippet(codeTs, 'src/ui/popup/view.ts');
      expect(tsErrors.length).toBeGreaterThan(0);
      expect(
        tsErrors.some((m) => m.ruleId === 'no-restricted-globals' && m.message.includes('browser'))
      ).toBe(true);

      const codeTsx = 'export function TabView() { const t = browser.tabs; return null; }\n';
      const { errors: tsxErrors } = await lintSnippet(codeTsx, 'src/ui/popup/view.tsx');
      expect(tsxErrors.length).toBeGreaterThan(0);
      expect(
        tsxErrors.some((m) => m.ruleId === 'no-restricted-globals' && m.message.includes('browser'))
      ).toBe(true);
    });

    it('fails when ui uses fetch global in a .tsx file', async () => {
      const codeTsx =
        "export function UserList() { fetch('https://api.github.com'); return null; }\n";
      const { errors } = await lintSnippet(codeTsx, 'src/ui/options/UserList.tsx');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-globals' && m.message.includes('fetch'))
      ).toBe(true);
    });

    it('fails when ui imports from adapters', async () => {
      const code =
        "import { hrClient } from '../../adapters/hackerrank/client.ts';\nconsole.log(hrClient);\n";
      const { errors } = await lintSnippet(code, 'src/ui/options/view.ts');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('adapters'))
      ).toBe(true);
    });

    it('fails when ui imports forbidden platform modules (e.g. platform/alarms or platform/messaging-evil)', async () => {
      const codeAlarms =
        "import { addAlarmListener } from '../../platform/alarms.ts';\nconsole.log(addAlarmListener);\n";
      const { errors: alarmsErrors } = await lintSnippet(codeAlarms, 'src/ui/popup/index.ts');
      expect(alarmsErrors.length).toBeGreaterThan(0);
      expect(
        alarmsErrors.some(
          (m) =>
            m.ruleId === 'no-restricted-imports' &&
            m.message.includes('platform/messaging and platform/storage')
        )
      ).toBe(true);

      const codeEvil =
        "import { evil } from '../../platform/messaging-evil.ts';\nconsole.log(evil);\n";
      const { errors: evilErrors } = await lintSnippet(codeEvil, 'src/ui/popup/index.ts');
      expect(evilErrors.length).toBeGreaterThan(0);
      expect(
        evilErrors.some(
          (m) =>
            m.ruleId === 'no-restricted-imports' &&
            m.message.includes('platform/messaging and platform/storage')
        )
      ).toBe(true);
    });

    it('fails when adapters import from platform', async () => {
      const code =
        "import { addAlarmListener } from '../../platform/alarms.ts';\nconsole.log(addAlarmListener);\n";
      const { errors } = await lintSnippet(code, 'src/adapters/github/committer.ts');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('platform'))
      ).toBe(true);
    });

    it('fails when background imports from ui', async () => {
      const code =
        "import { PopupComponent } from '../ui/popup/index.ts';\nconsole.log(PopupComponent);\n";
      const { errors } = await lintSnippet(code, 'src/background/orchestrator.ts');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('ui'))
      ).toBe(true);
    });

    it('fails when background uses fetch global', async () => {
      const code = "export const loadData = () => fetch('https://api.github.com');\n";
      const { errors } = await lintSnippet(code, 'src/background/orchestrator.ts');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-globals' && m.message.includes('fetch'))
      ).toBe(true);
    });

    it('fails when background uses setTimeout or setInterval (ADR-0003 alarm requirement)', async () => {
      const codeTimeout = 'setTimeout(() => {}, 1000);\n';
      const { errors: timeoutErrors } = await lintSnippet(
        codeTimeout,
        'src/background/scheduler.ts'
      );
      expect(timeoutErrors.length).toBeGreaterThan(0);
      expect(
        timeoutErrors.some(
          (m) =>
            m.ruleId === 'no-restricted-globals' &&
            m.message.includes('Use browser.alarms via platform; see ADR-0003')
        )
      ).toBe(true);

      const codeInterval = 'setInterval(() => {}, 1000);\n';
      const { errors: intervalErrors } = await lintSnippet(
        codeInterval,
        'src/background/scheduler.ts'
      );
      expect(intervalErrors.length).toBeGreaterThan(0);
      expect(
        intervalErrors.some(
          (m) =>
            m.ruleId === 'no-restricted-globals' &&
            m.message.includes('Use browser.alarms via platform; see ADR-0003')
        )
      ).toBe(true);
    });

    it('fails when platform imports from core', async () => {
      const code = "import { domain } from '../core/domain.ts';\nconsole.log(domain);\n";
      const { errors } = await lintSnippet(code, 'src/platform/alarms.ts');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('core'))
      ).toBe(true);
    });

    it('fails when content imports from platform', async () => {
      const code =
        "import { addAlarmListener } from '../platform/alarms.ts';\nconsole.log(addAlarmListener);\n";
      const { errors } = await lintSnippet(code, 'src/content/toast.ts');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('platform'))
      ).toBe(true);
    });

    it('fails when shared imports from core', async () => {
      const code = "import { domain } from '../core/domain.ts';\nconsole.log(domain);\n";
      const { errors } = await lintSnippet(code, 'src/shared/messages.ts');
      expect(errors.length).toBeGreaterThan(0);
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('core'))
      ).toBe(true);
    });

    it('fails when any layer in src imports tests/ or scripts/', async () => {
      const layers = [
        'src/core/test.ts',
        'src/adapters/hackerrank/test.ts',
        'src/platform/test.ts',
        'src/background/test.ts',
        'src/ui/popup/test.ts',
        'src/content/test.ts',
        'src/shared/test.ts',
      ];

      for (const layerPath of layers) {
        const codeTests =
          "import { fixture } from '../../tests/fixtures/data.json';\nconsole.log(fixture);\n";
        const { errors: testErrors } = await lintSnippet(codeTests, layerPath);
        expect(
          testErrors.some(
            (m) => m.ruleId === 'no-restricted-imports' && m.message.includes('tests/')
          )
        ).toBe(true);

        const codeScripts =
          "import { helper } from '../../scripts/build.ts';\nconsole.log(helper);\n";
        const { errors: scriptErrors } = await lintSnippet(codeScripts, layerPath);
        expect(
          scriptErrors.some(
            (m) => m.ruleId === 'no-restricted-imports' && m.message.includes('scripts/')
          )
        ).toBe(true);
      }
    });

    it('fails on innerHTML assignment anywhere in src', async () => {
      const code = "const el = document.createElement('div');\nel.innerHTML = '<p>unsafe</p>';\n";
      const uiResult = await lintSnippet(code, 'src/ui/components/modal.ts');
      const contentResult = await lintSnippet(code, 'src/content/render.ts');

      expect(uiResult.errors.length).toBeGreaterThan(0);
      expect(
        uiResult.errors.some(
          (m) => m.ruleId === 'no-restricted-syntax' && m.message.includes('innerHTML')
        )
      ).toBe(true);

      expect(contentResult.errors.length).toBeGreaterThan(0);
      expect(
        contentResult.errors.some(
          (m) => m.ruleId === 'no-restricted-syntax' && m.message.includes('innerHTML')
        )
      ).toBe(true);
    });

    it('fails on eval anywhere in src', async () => {
      const code = "const result = eval('2 + 2');\nconsole.log(result);\n";
      const platformResult = await lintSnippet(code, 'src/platform/parser.ts');
      const bgResult = await lintSnippet(code, 'src/background/worker.ts');

      expect(platformResult.errors.length).toBeGreaterThan(0);
      expect(
        platformResult.errors.some(
          (m) => m.ruleId === 'no-restricted-syntax' && m.message.includes('eval')
        )
      ).toBe(true);

      expect(bgResult.errors.length).toBeGreaterThan(0);
      expect(
        bgResult.errors.some(
          (m) => m.ruleId === 'no-restricted-syntax' && m.message.includes('eval')
        )
      ).toBe(true);
    });

    it('still fails when an inline disable directive is placed above a forbidden import (noInlineConfig active in src/)', async () => {
      const codeWithDisable =
        "// eslint-disable-next-line no-restricted-imports\nimport { client } from '../adapters/hackerrank/client.ts';\nconsole.log(client);\n";
      const { errors } = await lintSnippet(codeWithDisable, 'src/core/domain.ts');

      // Must still report no-restricted-imports despite the inline disable comment
      expect(
        errors.some((m) => m.ruleId === 'no-restricted-imports' && m.message.includes('adapters'))
      ).toBe(true);
    });
  });

  describe('Positive cases: permitted cross-layer imports must pass cleanly', () => {
    it('allows adapters to import from core', async () => {
      const code =
        "import type { Submission } from '../../core/domain.ts';\nexport const sub: Submission | null = null;\n";
      const { errors } = await lintSnippet(code, 'src/adapters/hackerrank/normalize.ts');
      expect(errors).toEqual([]);
    });

    it('allows background to import from platform', async () => {
      const code =
        "import { addAlarmListener } from '../platform/alarms.ts';\naddAlarmListener(() => {});\n";
      const { errors } = await lintSnippet(code, 'src/background/scheduler.ts');
      expect(errors).toEqual([]);
    });

    it('allows ui to import from platform/messaging and platform/storage', async () => {
      const codeMessaging =
        "import {} from '../../platform/messaging.ts';\nexport const hasMessaging = true;\n";
      const { errors: msgErrors } = await lintSnippet(codeMessaging, 'src/ui/popup/view.ts');
      expect(msgErrors).toEqual([]);

      const codeStorage =
        "import {} from '../../platform/storage.ts';\nexport const hasStorage = true;\n";
      const { errors: storageErrors } = await lintSnippet(codeStorage, 'src/ui/options/view.ts');
      expect(storageErrors).toEqual([]);
    });

    it('allows core to import from shared', async () => {
      const code =
        "import type { MessageContract } from '../shared/messages.ts';\nexport const contract: MessageContract | null = null;\n";
      const { errors } = await lintSnippet(code, 'src/core/domain.ts');
      expect(errors).toEqual([]);
    });
  });
});
