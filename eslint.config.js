import js from '@eslint/js';
import tseslint from 'typescript-eslint';

// Common pattern restricting imports from test and script directories in production source
const forbiddenTestsAndScripts = [
  {
    regex: '(^|[\\/\\\\])tests([\\/\\\\]|$)',
    message: 'Importing from tests/ is strictly forbidden in production source code.',
  },
  {
    regex: '(^|[\\/\\\\])scripts([\\/\\\\]|$)',
    message: 'Importing from scripts/ is strictly forbidden in production source code.',
  },
];

export default tseslint.config(
  {
    ignores: [
      'node_modules/**',
      'dist/**',
      'build/**',
      'web-ext-artifacts/**',
      'spikes/**',
      'private/**',
      '**/*.har',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: {
      ecmaVersion: 'latest',
      sourceType: 'module',
    },
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },

  // ---------------------------------------------------------------------------
  // Global rules for all production source code under src/
  // ---------------------------------------------------------------------------
  {
    files: ['src/**/*.{ts,tsx,js,jsx,mts,cts}'],
    linterOptions: {
      // Reason: Disable inline disable comments in src/ so import boundaries and security invariants cannot be bypassed.
      noInlineConfig: true,
    },
    rules: {
      // Reason: Strictest type safety in production source; any is prohibited.
      '@typescript-eslint/no-explicit-any': 'error',

      // Reason: WebExtension security policies forbid dynamic code evaluation (eval / Function constructor)
      // and strict XSS prevention rules forbid direct assignments to innerHTML/outerHTML or insertAdjacentHTML.
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'CallExpression[callee.name="eval"], CallExpression[callee.property.name="eval"]',
          message: 'eval() is strictly forbidden in src/ (security guardrail).',
        },
        {
          selector: 'NewExpression[callee.name="Function"], CallExpression[callee.name="Function"]',
          message:
            'Function constructor (new Function) is strictly forbidden in src/ (security guardrail).',
        },
        {
          selector:
            'AssignmentExpression[left.property.name=/^(innerHTML|outerHTML|insertAdjacentHTML)$/], AssignmentExpression[left.property.value=/^(innerHTML|outerHTML|insertAdjacentHTML)$/]',
          message:
            'Assignments to innerHTML/outerHTML/insertAdjacentHTML are strictly forbidden in src/ (XSS prevention).',
        },
        {
          selector:
            'CallExpression[callee.property.name="insertAdjacentHTML"], CallExpression[callee.property.value="insertAdjacentHTML"]',
          message: 'Calls to insertAdjacentHTML are strictly forbidden in src/ (XSS prevention).',
        },
      ],
      // Reason: Production source code must never import from test fixtures or automation scripts.
      'no-restricted-imports': [
        'error',
        {
          patterns: forbiddenTestsAndScripts,
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // Scripts and tests exceptions
  // ---------------------------------------------------------------------------
  {
    files: ['scripts/**/*.{ts,tsx,js,jsx,mts,cts}', 'tests/**/*.{ts,tsx,js,jsx,mts,cts}'],
    rules: {
      // Reason: Testing and tooling scripts may use any where inspecting dynamic or raw untrusted fixtures.
      '@typescript-eslint/no-explicit-any': 'off',
    },
  },

  // ---------------------------------------------------------------------------
  // Layer: src/core/**
  // Reason: Core is pure, deterministic business logic with zero platform, network, or UI dependencies.
  // Time and randomness must be injected so that core logic is completely testable and reproducible.
  // ---------------------------------------------------------------------------
  {
    files: ['src/core/**/*.{ts,tsx,js,jsx,mts,cts}'],
    rules: {
      // Reason: Core may only import from core and shared; imports from adapters, platform, background, content, or ui are forbidden.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbiddenTestsAndScripts,
            {
              regex: '(^|[\\/\\\\])adapters([\\/\\\\]|$)',
              message:
                'Core may not import from adapters. Core must have zero external or I/O dependencies.',
            },
            {
              regex: '(^|[\\/\\\\])platform([\\/\\\\]|$)',
              message:
                'Core may not import from platform. Core must have zero browser or WebExtension platform dependencies.',
            },
            {
              regex: '(^|[\\/\\\\])background([\\/\\\\]|$)',
              message:
                'Core may not import from background. Core is the innermost business logic layer.',
            },
            {
              regex: '(^|[\\/\\\\])content([\\/\\\\]|$)',
              message: 'Core may not import from content scripts.',
            },
            {
              regex: '(^|[\\/\\\\])ui([\\/\\\\]|$)',
              message: 'Core may not import from UI layer.',
            },
          ],
        },
      ],
      // Reason: Core must be pure and headless; browser globals, DOM, networking, and asynchronous timer globals are forbidden.
      'no-restricted-globals': [
        'error',
        {
          name: 'browser',
          message: 'Core may not use browser global; platform APIs must be decoupled.',
        },
        {
          name: 'window',
          message: 'Core may not use window global; core must run in pure, headless environments.',
        },
        {
          name: 'document',
          message: 'Core may not use document global; DOM manipulation is forbidden in core.',
        },
        {
          name: 'fetch',
          message: 'Core may not use fetch global; network I/O is restricted to adapters.',
        },
        {
          name: 'localStorage',
          message: 'Core may not use localStorage global; state is persisted via platform storage.',
        },
        {
          name: 'XMLHttpRequest',
          message: 'Core may not use XMLHttpRequest global; network I/O is restricted to adapters.',
        },
        {
          name: 'setTimeout',
          message:
            'Core may not use setTimeout global; timers must be injected or managed via scheduler.',
        },
        {
          name: 'setInterval',
          message:
            'Core may not use setInterval global; timers must be injected or managed via scheduler.',
        },
      ],
      // Reason: Core must be deterministic; non-deterministic properties like Date.now and Math.random must be injected.
      'no-restricted-properties': [
        'error',
        {
          object: 'Date',
          property: 'now',
          message: 'Date.now is forbidden in core. Core must be deterministic; inject clock/time.',
        },
        {
          object: 'Math',
          property: 'random',
          message: 'Math.random is forbidden in core. Core must be deterministic; inject RNG.',
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // Layer: src/adapters/**
  // Reason: Adapters handle external network communications (HackerRank and GitHub) and data normalization.
  // Adapters are the only place permitted to use fetch directly. They may not access platform APIs or UI.
  // ---------------------------------------------------------------------------
  {
    files: ['src/adapters/**/*.{ts,tsx,js,jsx,mts,cts}'],
    rules: {
      // Reason: Adapters may import core and shared; may not import platform, background, content, or ui.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbiddenTestsAndScripts,
            {
              regex: '(^|[\\/\\\\])platform([\\/\\\\]|$)',
              message:
                'Adapters may not import from platform. Adapters perform network I/O and data normalization only.',
            },
            {
              regex: '(^|[\\/\\\\])background([\\/\\\\]|$)',
              message:
                'Adapters may not import from background. Background orchestrates adapters, not vice-versa.',
            },
            {
              regex: '(^|[\\/\\\\])content([\\/\\\\]|$)',
              message: 'Adapters may not import from content scripts.',
            },
            {
              regex: '(^|[\\/\\\\])ui([\\/\\\\]|$)',
              message: 'Adapters may not import from UI layer.',
            },
          ],
        },
      ],
      // Reason: Adapters must use standard HTTP (fetch) and not WebExtension browser APIs directly.
      'no-restricted-globals': [
        'error',
        {
          name: 'browser',
          message:
            'Adapters may not use browser global; only platform may access WebExtension APIs directly.',
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // Layer: src/platform/**
  // Reason: Platform is the thin abstraction layer over browser.* APIs. It is the only layer allowed
  // to reference the browser global directly. It may only import from shared.
  // ---------------------------------------------------------------------------
  {
    files: ['src/platform/**/*.{ts,tsx,js,jsx,mts,cts}'],
    rules: {
      // Reason: Platform may import shared only; may not import core, adapters, background, content, or ui.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbiddenTestsAndScripts,
            {
              regex: '(^|[\\/\\\\])core([\\/\\\\]|$)',
              message:
                'Platform may not import from core. Platform provides raw browser wrappers and depends only on shared.',
            },
            {
              regex: '(^|[\\/\\\\])adapters([\\/\\\\]|$)',
              message: 'Platform may not import from adapters.',
            },
            {
              regex: '(^|[\\/\\\\])background([\\/\\\\]|$)',
              message: 'Platform may not import from background.',
            },
            {
              regex: '(^|[\\/\\\\])content([\\/\\\\]|$)',
              message: 'Platform may not import from content scripts.',
            },
            {
              regex: '(^|[\\/\\\\])ui([\\/\\\\]|$)',
              message: 'Platform may not import from UI layer.',
            },
          ],
        },
      ],
      // Reason: Platform abstracts WebExtension APIs and does not perform network requests.
      'no-restricted-globals': [
        'error',
        {
          name: 'fetch',
          message: 'Platform may not use fetch global; network I/O is restricted to adapters.',
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // Layer: src/background/**
  // Reason: Background coordinates pipelines across core, adapters, and platform. It must not touch UI or content.
  // Background must access browser APIs through platform wrappers, not raw browser globals.
  // Timers are restricted because event pages must use browser.alarms for persistence (ADR-0003).
  // ---------------------------------------------------------------------------
  {
    files: ['src/background/**/*.{ts,tsx,js,jsx,mts,cts}'],
    rules: {
      // Reason: Background may import core, adapters, platform, shared; not ui, not content.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbiddenTestsAndScripts,
            {
              regex: '(^|[\\/\\\\])ui([\\/\\\\]|$)',
              message: 'Background may not import from UI layer.',
            },
            {
              regex: '(^|[\\/\\\\])content([\\/\\\\]|$)',
              message: 'Background may not import from content scripts.',
            },
          ],
        },
      ],
      // Reason: Background must access browser APIs via platform wrappers (e.g. src/platform/alarms.ts) and network via adapters.
      // Timers in background must use browser.alarms via platform; raw setTimeout/setInterval break on background unload.
      'no-restricted-globals': [
        'error',
        {
          name: 'browser',
          message:
            'Background may not use browser global directly; use platform wrappers (e.g. src/platform/alarms.ts).',
        },
        {
          name: 'fetch',
          message: 'Background may not use fetch global; network I/O is restricted to adapters.',
        },
        {
          name: 'setTimeout',
          message: 'Use browser.alarms via platform; see ADR-0003',
        },
        {
          name: 'setInterval',
          message: 'Use browser.alarms via platform; see ADR-0003',
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // Layer: src/ui/**
  // Reason: UI communicates with the background page exclusively through messages and shared settings/storage.
  // Direct access to core, adapters, raw browser globals, or fetch is forbidden.
  // ---------------------------------------------------------------------------
  {
    files: ['src/ui/**/*.{ts,tsx,js,jsx,mts,cts}'],
    rules: {
      // Reason: UI may import only shared, platform/messaging, and platform/storage.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbiddenTestsAndScripts,
            {
              regex: '(^|[\\/\\\\])core([\\/\\\\]|$)',
              message: 'UI may not import from core directly.',
            },
            {
              regex: '(^|[\\/\\\\])adapters([\\/\\\\]|$)',
              message:
                'UI may not import from adapters. UI communicates with background via messages.',
            },
            {
              regex: '(^|[\\/\\\\])background([\\/\\\\]|$)',
              message: 'UI may not import from background directly.',
            },
            {
              regex: '(^|[\\/\\\\])content([\\/\\\\]|$)',
              message: 'UI may not import from content scripts.',
            },
            {
              regex: '(^|[\\/\\\\])platform([\\/\\\\](?!(messaging|storage)(\\.|\\/|$))|$)',
              message: 'UI may only import platform/messaging and platform/storage from platform.',
            },
          ],
        },
      ],
      // Reason: UI reaches the background via platform messages and storage, not raw globals.
      'no-restricted-globals': [
        'error',
        {
          name: 'browser',
          message: 'UI may not use browser global directly; use platform messaging/storage.',
        },
        {
          name: 'fetch',
          message: 'UI may not use fetch global; UI reaches the background via messages.',
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // Layer: src/content/**
  // Reason: Content scripts run in the context of web pages. They must not use raw fetch or browser globals directly,
  // and may only import from shared.
  // ---------------------------------------------------------------------------
  {
    files: ['src/content/**/*.{ts,tsx,js,jsx,mts,cts}'],
    rules: {
      // Reason: Content scripts may import shared only.
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbiddenTestsAndScripts,
            {
              regex: '(^|[\\/\\\\])core([\\/\\\\]|$)',
              message: 'Content scripts may not import from core.',
            },
            {
              regex: '(^|[\\/\\\\])adapters([\\/\\\\]|$)',
              message: 'Content scripts may not import from adapters.',
            },
            {
              regex: '(^|[\\/\\\\])platform([\\/\\\\]|$)',
              message:
                'Content scripts may not import from platform directly; content scripts may import shared only.',
            },
            {
              regex: '(^|[\\/\\\\])background([\\/\\\\]|$)',
              message: 'Content scripts may not import from background.',
            },
            {
              regex: '(^|[\\/\\\\])ui([\\/\\\\]|$)',
              message: 'Content scripts may not import from UI layer.',
            },
          ],
        },
      ],
      // Reason: Content scripts must not use fetch or raw browser globals directly.
      'no-restricted-globals': [
        'error',
        { name: 'browser', message: 'Content scripts may not use browser global directly.' },
        {
          name: 'fetch',
          message:
            'Content scripts may not use fetch global; network requests are restricted to adapters.',
        },
      ],
    },
  },

  // ---------------------------------------------------------------------------
  // Layer: src/shared/**
  // Reason: Shared is a leaf layer containing pure types, contracts, constants, and utilities.
  // It may not import from any other layer in src.
  // ---------------------------------------------------------------------------
  {
    files: ['src/shared/**/*.{ts,tsx,js,jsx,mts,cts}'],
    rules: {
      // Reason: Shared may import nothing else from src (leaf layer).
      'no-restricted-imports': [
        'error',
        {
          patterns: [
            ...forbiddenTestsAndScripts,
            {
              regex: '(^|[\\/\\\\])core([\\/\\\\]|$)',
              message: 'Shared layer is a leaf layer and may not import from core.',
            },
            {
              regex: '(^|[\\/\\\\])adapters([\\/\\\\]|$)',
              message: 'Shared layer is a leaf layer and may not import from adapters.',
            },
            {
              regex: '(^|[\\/\\\\])platform([\\/\\\\]|$)',
              message: 'Shared layer is a leaf layer and may not import from platform.',
            },
            {
              regex: '(^|[\\/\\\\])background([\\/\\\\]|$)',
              message: 'Shared layer is a leaf layer and may not import from background.',
            },
            {
              regex: '(^|[\\/\\\\])content([\\/\\\\]|$)',
              message: 'Shared layer is a leaf layer and may not import from content scripts.',
            },
            {
              regex: '(^|[\\/\\\\])ui([\\/\\\\]|$)',
              message: 'Shared layer is a leaf layer and may not import from UI layer.',
            },
          ],
        },
      ],
      // Reason: Shared layer contains pure contracts and utilities without browser or network globals.
      'no-restricted-globals': [
        'error',
        { name: 'browser', message: 'Shared layer may not use browser global.' },
        { name: 'fetch', message: 'Shared layer may not use fetch global.' },
      ],
    },
  }
);
