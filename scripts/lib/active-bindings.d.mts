/** Types for scripts/lib/active-bindings.mjs, which runs under plain Node. */
export type Binding = { name: string; type: string };
export type Declared = Record<string, { type: string } | undefined>;
export type CfJson = (args: string[]) => unknown;

export const cfBin: string;
export function bindingConflicts(
  active: readonly Binding[],
  declared: Declared,
): { removed: string[]; overwritten: string[] };
export function activeBindings(worker: string, cf: CfJson): Binding[] | null;
export function cfJson(cwd: string, mode: string): CfJson;
export function activeBindingProblems(
  worker: string,
  declared: Declared,
  read: (worker: string) => Binding[] | null,
): string[];
