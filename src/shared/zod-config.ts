/**
 * src/shared/zod-config.ts
 *
 * Configures global Zod behavior for HackerSync.
 * Sets jitless mode so Zod never attempts `new Function` under strict WebExtension CSP.
 * Must be imported as a side effect before any Zod schemas are constructed.
 */

import { z } from 'zod';

z.config({ jitless: true });
