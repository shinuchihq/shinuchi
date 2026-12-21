// Shared types for core's remark and rehype plugins. Plugins report problems through
// `file.data.shellWarnings`; `rehypeReport` hands them to the loader through the front matter that
// Astro's renderMarkdown returns (Build tab, Content loading, step 4).
import type { Position } from 'unist';

interface ShellWarning {
  /** Line in the Markdown body, 1-based; the loader adds the front matter's lines. */
  line: number | null;
  message: string;
}

export interface VFileLike {
  value: unknown;
  path?: string;
  data: {
    astro?: { frontmatter?: Record<string, unknown> };
    shellWarnings?: ShellWarning[];
    [key: string]: unknown;
  };
  messages?: { message: string; line?: number | null; reason?: string }[];
}

export function warn(file: VFileLike, line: number | undefined | null, message: string): void {
  (file.data.shellWarnings ??= []).push({ line: line ?? null, message });
}

export function frontmatterOf(file: VFileLike): Record<string, unknown> {
  file.data.astro ??= {};
  return (file.data.astro.frontmatter ??= {});
}

export function sourceText(file: VFileLike): string {
  if (typeof file.value === 'string') return file.value;
  return file.value instanceof Uint8Array ? new TextDecoder().decode(file.value) : '';
}

export interface Positioned {
  position?: Position | undefined;
}

export const lineOf = (node: Positioned): number | null => node.position?.start.line ?? null;
