// Build errors and warnings (Build tab, Build errors and warnings; §7.5, §17.1, §20.2).
// Core collects every problem in one pass and stops with a single error listing up to 50 of them,
// so a writer fixes them all in one round. Each line reads `<file> → <field>: <what>. <what to do>.`
import { AstroError } from 'astro/errors';

const MAX_LISTED_ERRORS = 50;

export class Problems {
  readonly errors: string[] = [];
  readonly warnings: string[] = [];

  error(message: string): void {
    this.errors.push(sentence(message));
  }

  warn(message: string): void {
    this.warnings.push(sentence(message));
  }

  get hasErrors(): boolean {
    return this.errors.length > 0;
  }

  absorb(other: Problems): void {
    this.errors.push(...other.errors);
    this.warnings.push(...other.warnings);
  }

  /** Throws one AstroError listing up to 50 errors; does nothing when there are none. */
  throwIfErrors(): void {
    if (!this.hasErrors) return;
    throw problemsError(this.errors);
  }
}

export function problemsError(errors: readonly string[]): AstroError {
  const shown = errors.slice(0, MAX_LISTED_ERRORS);
  const more = errors.length - shown.length;
  const lines = shown.map((line) => `- ${line}`);
  if (more > 0) lines.push(`- …and ${countOf(more, 'more problem')}.`);
  return new AstroError(
    `Shinuchi found ${countOf(errors.length, 'problem')} to fix:\n${lines.join('\n')}`,
    'Each line names the file and what to change. Fix them, then build again.',
  );
}

/** `1 problem`, `2 problems`. */
export function countOf(n: number, noun: string): string {
  return `${n.toLocaleString('en')} ${noun}${n === 1 ? '' : 's'}`;
}

/** Ends a message with a full stop unless it already ends with punctuation. */
function sentence(message: string): string {
  const trimmed = message.trim();
  return /[.!?…]$/.test(trimmed) ? trimmed : `${trimmed}.`;
}

/** `rules[3].to` from a path such as `['rules', 3, 'to']`. */
export function fieldPath(path: readonly PropertyKey[]): string {
  let out = '';
  for (const part of path) {
    if (typeof part === 'number') out += `[${String(part)}]`;
    else out += out === '' ? String(part) : `.${String(part)}`;
  }
  return out;
}
