// What a look changes in a post's text (CP-0023, What else changes on the page): each footnote sits
// just after the paragraph that first mentions it, and neighbouring pictures become a group. It works
// on the finished HTML, so a new look never renders a post's Markdown again. Pure: the editor's
// previews share it.
import type { BodySegment } from '../content/body.js';
import type { Translation } from '../content/translation.js';

const VOID = /^(?:area|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/;
const TAG = /<(\/?)([a-z][a-z0-9-]*)\b(?:"[^"]*"|'[^']*'|[^>"'])*?(\/?)>/gi;

/** The elements at the top of a piece of core's own HTML, each with the text around it kept. */
export function topLevel(html: string): string[] | null {
  const out: string[] = [];
  const open: string[] = [];
  let from = 0;
  for (const match of html.matchAll(TAG)) {
    const [tag, closing, name = '', selfClosing] = match;
    const end = match.index + tag.length;
    if (closing === '/') {
      if (open.pop() !== name.toLowerCase()) return null;
    } else if (selfClosing !== '/' && !VOID.test(name.toLowerCase())) open.push(name.toLowerCase());
    if (open.length === 0) {
      out.push(html.slice(from, end));
      from = end;
    }
  }
  if (open.length > 0) return null;
  if (html.slice(from).trim() !== '') out.push(html.slice(from));
  return out;
}

const textOf = (html: string): string =>
  html
    .replace(/<a\b[^>]*data-footnote-backref[\s\S]*?<\/a>/g, '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:#x?[0-9a-f]+|[a-z]+);/gi, 'x');

/** How many lines a text takes at so many characters a line; wide scripts count double. */
function lines(text: string, perLine: number): number {
  let count = 1;
  let used = 0;
  for (const word of text.trim().split(/\s+/u)) {
    const width = Array.from(word).reduce(
      (sum, c) =>
        sum +
        (/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u.test(c)
          ? 2
          : 1),
      0,
    );
    if (used > 0 && used + 1 + width > perLine) {
      count += 1;
      used = 0;
    }
    used += (used > 0 ? 1 : 0) + width;
    while (used > perLine) {
      count += 1;
      used -= perLine;
    }
  }
  return count;
}

/** Whether notes are too long for the margin beside their paragraph, so they go below it instead. */
function tooLong(notes: readonly string[], block: string, measure: number): boolean {
  const texts = notes.map(textOf);
  const all = texts.join(' ').trim();
  const beside = texts.reduce((sum, text) => sum + lines(`${text} ↩`, 24) * 0.75 + 0.35, 0.45);
  return (
    beside > lines(textOf(block), Math.max(1, Math.round(measure * 1.24))) + 2 ||
    all.split(/\s+/u).length > 50 ||
    Array.from(all.replace(/\s/gu, '')).length > 300 ||
    notes.some((note) => /<(?:pre|table|img|shell-img|shell-figure|ul|ol)\b/.test(note)) ||
    notes.some((note) => (note.match(/<p\b/g) ?? []).length > 1)
  );
}

const REFERENCE = /<a\b[^>]*\bdata-footnote-ref\b[^>]*>/g;
const hrefOf = (tag: string): string => /\bhref="#([^"]*)"/.exec(tag)?.[1] ?? '';

/**
 * Moves each footnote to just after the block that first mentions it, once, in reading order, with
 * its number and its links as they were. If anything doesn't match, the notes stay at the end.
 */
export function moveNotes(html: string, measure: number): { html: string; margin: boolean } {
  const as = { html, margin: false };
  if (!html.includes('data-footnotes')) return as;
  const blocks = topLevel(html);
  const at = blocks?.findIndex((b) => /^\s*<section\b[^>]*\bdata-footnotes\b/.test(b)) ?? -1;
  const section = blocks?.[at];
  if (blocks === null || section === undefined) return as;
  const list = /<ol\b[^>]*>([\s\S]*)<\/ol>/.exec(section)?.[1];
  const items = list === undefined ? null : topLevel(list);
  const heading = /<h2\b[^>]*\bid="([^"]*footnote-label)"[^>]*>([\s\S]*?)<\/h2>/.exec(section);
  if (items === null) return as;
  const notes = new Map<string, string>();
  items.forEach((item, index) => {
    const id = /^\s*<li\b[^>]*\bid="([^"]*)"/.exec(item)?.[1];
    if (id !== undefined)
      notes.set(id, item.trim().replace(/^<li\b/, `<li value="${String(index + 1)}"`));
  });
  const text = blocks.filter((_, index) => index !== at);
  const mentioned = text.flatMap((block) => (block.match(REFERENCE) ?? []).map(hrefOf));
  if (
    notes.size !== items.length ||
    mentioned.some((id) => !notes.has(id)) ||
    [...notes.keys()].some((id) => !mentioned.includes(id))
  )
    return as;

  let margin = false;
  const out = text.map((block) => {
    const own: string[] = [];
    for (const tag of block.match(REFERENCE) ?? []) {
      const id = hrefOf(tag);
      const note = notes.get(id);
      if (note === undefined) continue;
      own.push(note);
      notes.delete(id);
    }
    if (own.length === 0) return block;
    const list = `<ol class="shell-notes" aria-label="Notes">${own.join('')}</ol>`;
    // A picture, video or callout is drawn by its own component, so nothing may be put around it.
    if (/^\s*<shell-(?!img)/.test(block))
      return `${block}<div class="shell-noted shell-noted-below">${list}</div>`;
    const below = tooLong(own, block, measure);
    if (!below) margin = true;
    return `<div class="shell-noted${below ? ' shell-noted-below' : ''}">${block}${list}</div>`;
  });
  // The references are described by the heading's id, so it stays, for screen readers only.
  if (heading !== null)
    out.push(`<span class="sr-only" id="${heading[1] ?? ''}">${heading[2] ?? ''}</span>`);
  return { html: out.join('\n'), margin };
}

// ---- Translations and direction ----

/** Marks each quotation of two paragraphs as an original and its translation. */
export function pairTranslations(html: string, translation: Translation | null): string {
  if (translation === null || translation.show === 'hidden') return html;
  const { show, from } = translation;
  return (
    topLevel(html)
      ?.map((block) => {
        const [, before = '', inside = ''] =
          /^(\s*)<blockquote>([\s\S]*)<\/blockquote>$/.exec(block) ?? [];
        const parts = topLevel(inside);
        if (parts?.length !== 2 || !parts.every((part) => /^\s*<p>/.test(part))) return block;
        const [original = '', translated = ''] = parts;
        const lang = from === null ? '' : ` lang="${from}"`;
        const own = original.replace('<p>', `<p${lang}${dirOf(original)}>`);
        const theirs = translated.replace('<p>', `<p${dirOf(translated)}>`);
        return `${before}<blockquote class="shell-pair shell-pair-${show}">${own}${theirs}</blockquote>`;
      })
      .join('') ?? html
  );
}

const RTL =
  /[\p{Script=Arabic}\p{Script=Hebrew}\p{Script=Syriac}\p{Script=Thaana}\p{Script=Nko}\p{Script=Adlam}]/u;

/** Whether most letters of a text, or of a page's HTML, belong to a script read from the right. */
export function isRtl(html: string): boolean {
  if (!RTL.test(html)) return false; // almost every text, so it is asked first
  const letters = html.replace(/<[^>]*>/g, '').match(/\p{L}/gu) ?? [];
  return letters.filter((c) => RTL.test(c)).length * 2 > letters.length;
}

const dirOf = (html: string): string => (isRtl(html) ? ' dir="rtl"' : ' dir="ltr"');

// ---- Groups of pictures ----

export type FigureSegment = Extract<BodySegment, { type: 'figure' }>;
export type FlowSegment = BodySegment | { type: 'plates'; figures: FigureSegment[] };

/** Two or more pictures with nothing between them become one group. */
export function groupFigures(segments: readonly BodySegment[]): FlowSegment[] {
  const out: FlowSegment[] = [];
  let run: FigureSegment[] = [];
  const flush = () => {
    if (run.length > 1) out.push({ type: 'plates', figures: run });
    else out.push(...run);
    run = [];
  };
  for (const segment of segments) {
    if (segment.type === 'figure') run.push(segment);
    else {
      flush();
      out.push(segment);
    }
  }
  flush();
  return out;
}

export interface Strip<T> {
  figures: { item: T; ratio: number }[];
  /** The widest the row may be, in rem, so its pictures stay near 30 rem high at most. */
  span: number;
}

/** Rows of equal height: each picture takes a share of its row by its own proportions. */
export function photoRows<T>(
  items: readonly { item: T; width: number; height: number }[],
  perRow: number,
): (Strip<T> | { alone: T })[] {
  const out: (Strip<T> | { alone: T })[] = [];
  let row: Strip<T>['figures'] = [];
  let sum = 0;
  const flush = () => {
    if (row.length > 0)
      out.push({
        figures: row,
        span: Math.round(sum * 3000 + (row.length - 1) * 160) / 100,
      });
    row = [];
    sum = 0;
  };
  for (const { item, width, height } of items) {
    if (!(width > 0 && height > 0)) {
      flush();
      out.push({ alone: item });
      continue;
    }
    const ratio = width / height;
    if (ratio >= 2.4 || sum + ratio > 5) flush();
    row.push({ item, ratio: Math.max(1, Math.round(10_000 * ratio)) });
    sum += ratio;
    if (row.length === perRow || ratio >= 2.4) flush();
  }
  flush();
  return out;
}
