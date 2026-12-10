/** Types for scripts/lib/release-project.mjs, which runs under plain Node. */
export function releaseProject(source: string): { project: string; dispose: () => void };
