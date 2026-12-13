/**
 * The naming contract between `seeder:create` and the seeder runner.
 *
 * The runner imports each `prisma/seeder/<folder>/seed.ts` and runs the exported class whose name
 * ends in `Seeder`. The generator must therefore always produce such a name — when it did not
 * (`auto_<timestamp>`), the seeder was reported as failed on every run while the process still
 * exited 0. Both tools use this file so the rule lives in one place.
 */

/** What the runner needs from a seeder class: build it, then call `seed()`. */
export type SeederClass = new () => { seed(): Promise<void> };

const SUFFIX = 'Seeder';

/**
 * Turns the name given to `seeder:create` into the class name written in the new `seed.ts`.
 *
 * Characters that cannot appear in an identifier become `_`, a leading digit gets a `_` prefix,
 * and `Seeder` is appended unless the name already ends with it.
 *
 * @param name - The seeder name from the command line, or the generated `auto_<timestamp>`.
 * @returns A valid TypeScript class name ending in `Seeder`.
 *
 * @example
 * seederClassName('GeneralRulesConfig'); // 'GeneralRulesConfigSeeder'
 * seederClassName('auto_1789463925905'); // 'auto_1789463925905Seeder'
 * seederClassName('pay-tool codes');     // 'pay_tool_codesSeeder'
 */
export function seederClassName(name: string): string {
  let identifier = name.replace(/[^a-zA-Z0-9_]/g, '_');
  if (/^[0-9]/.test(identifier)) {
    identifier = `_${identifier}`;
  }
  return identifier.endsWith(SUFFIX) ? identifier : `${identifier}${SUFFIX}`;
}

/**
 * Picks the seeder class out of an imported `seed.ts` module.
 *
 * @param mod - The module namespace returned by `import(seed.ts)`.
 * @returns The first exported function whose name ends in `Seeder`.
 * @throws When no such export exists — the runner then records the seeder as failed.
 *
 * @example
 * const mod = await import(pathToFileURL(seedFile).href);
 * const SeederClass = findSeederClass(mod);
 * await new SeederClass().seed();
 */
export function findSeederClass(mod: Record<string, unknown>): SeederClass {
  const exportedName = Object.keys(mod).find(
    (key) => key.endsWith(SUFFIX) && typeof mod[key] === 'function',
  );
  if (!exportedName) {
    throw new Error('no seeder class found in seed.ts');
  }
  return mod[exportedName] as SeederClass;
}
