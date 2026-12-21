// remarkFacts (Build tab, Markdown pipeline, remark step 7; Content loading). Writes readingMinutes,
// excerpt and hasMath into the file's front matter data, which renderMarkdown returns.
import type { Nodes, Root } from 'mdast';
import { frontmatterOf, type VFileLike } from './shared.js';

const SKIP_FOR_WORDS = new Set(['code', 'inlineCode', 'math', 'inlineMath', 'html']);
const SKIP_FOR_EXCERPT = new Set([...SKIP_FOR_WORDS, 'footnoteReference', 'footnoteDefinition']);
const CJK = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu;
const WORD = /[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu;
const EXCERPT_LENGTH = 155;

export function remarkFacts() {
  return (tree: Root, file: VFileLike): void => {
    const data = frontmatterOf(file);
    data.readingMinutes = readingMinutes(tree);
    data.excerpt = excerptOf(tree);
    data.hasMath = hasMath(tree);
  };
}

export function readingMinutes(tree: Root): number {
  const text = collectText(tree, SKIP_FOR_WORDS);
  const cjk = text.match(CJK)?.length ?? 0;
  const words = text.replace(CJK, ' ').match(WORD)?.length ?? 0;
  return Math.max(1, Math.round(words / 230 + cjk / 500));
}

/**
 * The body's paragraph text with whitespace collapsed, excluding code, math and footnotes, cut at
 * the last space at or before 154 characters, with … added when cut.
 */
function excerptOf(tree: Root): string {
  const parts: string[] = [];
  const walk = (node: Nodes): void => {
    if (SKIP_FOR_EXCERPT.has(node.type)) return;
    if (node.type === 'paragraph') {
      parts.push(collectText(node, SKIP_FOR_EXCERPT));
      return;
    }
    if ('children' in node) for (const child of node.children) walk(child);
  };
  walk(tree);
  return cutAtWord(parts.join(' ').replace(/\s+/g, ' ').trim());
}

export function cutAtWord(text: string, max = EXCERPT_LENGTH): string {
  if (text.length <= max) return text;
  const cut = text.lastIndexOf(' ', max - 1);
  return `${(cut > 0 ? text.slice(0, cut) : text.slice(0, max - 1)).trimEnd()}…`;
}

export function hasMath(tree: Root): boolean {
  let found = false;
  const walk = (node: Nodes): void => {
    if (found) return;
    if (node.type === 'math' || node.type === 'inlineMath') {
      found = true;
      return;
    }
    if ('children' in node) for (const child of node.children) walk(child);
  };
  walk(tree);
  return found;
}

function collectText(node: Nodes, skip: ReadonlySet<string>): string {
  if (skip.has(node.type)) return ' ';
  if (node.type === 'text') return node.value;
  if ('children' in node) return node.children.map((child) => collectText(child, skip)).join('');
  if (node.type === 'break') return ' ';
  return '';
}
