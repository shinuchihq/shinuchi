// Warnings are printed after a successful build and never stop it (Build tab, Build errors and
// warnings). Each stage records its own; the integration prints them all at the end of the build,
// and in dev each stage prints its own at once.

// On globalThis: the content layer can load its own copy of this module, and the content pass's
// warnings must still reach the integration that prints them.
const byStage = ((globalThis as { [key: symbol]: unknown })[
  Symbol.for('@shinuchi/core:warnings')
] ??= new Map<string, string[]>()) as Map<string, string[]>;

export function recordWarnings(stage: string, warnings: readonly string[]): void {
  byStage.set(stage, [...warnings]);
}

export function allWarnings(): string[] {
  return [...byStage.values()].flat();
}
