import type { Plugin } from 'vite';

export const EXPECTED_ZOD_VERSION = '4.6.7';

export const ALLOWS_EVAL_TARGET = `    try {
        const F = Function;
        new F("");
        return true;
    }
    catch (_) {
        return false;
    }`;

export const ALLOWS_EVAL_REPLACEMENT = `    // Patched by zodEvalPatchPlugin (dynamic code evaluation disabled in WebExtension build)
    return false;`;

export const DOC_COMPILE_TARGET = `    compile() {
        const F = Function;
        const content = this?.content ?? [\`\`];
        const factory = new F(...Object.keys(this.closed), \`return function (\${this.args.join(", ")}) {\\n\${content.join("\\n")}\\n};\`);
        return factory(...Object.values(this.closed));
    }`;

export const DOC_COMPILE_REPLACEMENT = `    compile() {
        // Patched by zodEvalPatchPlugin (dynamic code evaluation disabled in WebExtension build)
        throw new Error("Doc.prototype.compile disabled in WebExtension build");
    }`;

export interface ZodEvalPatchPluginOptions {
  enforce?: boolean;
}

/**
 * Build-time Vite/Rollup plugin that eliminates the Function constructor paths in pinned zod@4.6.7.
 * Replaces the allowsEval probe with an immediate false and Doc.compile with a throwing stub.
 * Asserts exact match counts so any upstream zod version bump fails the build until re-verified.
 */
export function zodEvalPatchPlugin(options?: ZodEvalPatchPluginOptions): Plugin {
  let utilPatchCount = 0;
  let docPatchCount = 0;

  return {
    name: 'hackersync-zod-eval-patch',
    enforce: 'pre',
    transform(code: string, id: string) {
      const normalizedId = id.replace(/\\/g, '/');

      if (normalizedId.includes('node_modules/zod/v4/core/util.js')) {
        const escaped = ALLOWS_EVAL_TARGET.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const matches = code.match(new RegExp(escaped, 'g'));
        const occurrences = matches ? matches.length : 0;
        if (occurrences !== 1) {
          throw new Error(
            `zodEvalPatchPlugin: Expected allowsEval probe target to match exactly 1 time in zod@${EXPECTED_ZOD_VERSION}, but found ${occurrences}. A zod version bump requires re-verifying the replacement pattern in ADR-0005.`
          );
        }
        utilPatchCount++;
        return {
          code: code.replace(ALLOWS_EVAL_TARGET, ALLOWS_EVAL_REPLACEMENT),
          map: null,
        };
      }

      if (normalizedId.includes('node_modules/zod/v4/core/doc.js')) {
        const escaped = DOC_COMPILE_TARGET.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const matches = code.match(new RegExp(escaped, 'g'));
        const occurrences = matches ? matches.length : 0;
        if (occurrences !== 1) {
          throw new Error(
            `zodEvalPatchPlugin: Expected Doc.compile target to match exactly 1 time in zod@${EXPECTED_ZOD_VERSION}, but found ${occurrences}. A zod version bump requires re-verifying the replacement pattern in ADR-0005.`
          );
        }
        docPatchCount++;
        return {
          code: code.replace(DOC_COMPILE_TARGET, DOC_COMPILE_REPLACEMENT),
          map: null,
        };
      }

      return null;
    },
    buildEnd() {
      if (options?.enforce) {
        if (utilPatchCount !== 1) {
          throw new Error(
            `zodEvalPatchPlugin: enforce was set, but util.js allowsEval patch was applied ${utilPatchCount} times (expected 1 in zod@${EXPECTED_ZOD_VERSION}).`
          );
        }
        if (docPatchCount !== 1) {
          throw new Error(
            `zodEvalPatchPlugin: enforce was set, but doc.js Doc.compile patch was applied ${docPatchCount} times (expected 1 in zod@${EXPECTED_ZOD_VERSION}).`
          );
        }
      }
    },
  };
}
