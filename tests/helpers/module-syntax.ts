/**
 * Detects whether a JavaScript script contains top-level ES module syntax
 * (such as `import` or `export` statements).
 */
export function hasTopLevelModuleSyntax(code: string): boolean {
  return /^\s*(import|export)\s/m.test(code);
}
