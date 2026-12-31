// A sealed block's document (CP-0008, tier 2): one HTML file with its maker's own code, which runs
// only in the frame CP-0007 seals (csp/config.ts, FRAME_HEADERS). This file finds the one data
// element the document reads its values from, and fills it in for one use. The values go in as JSON
// without a single <, > or &, so no value can end the element, open a comment or become code.
// Browser-safe, and it only ever reads the document as text.
import type { BlockField, Values } from './block-file.js';

export const SETTINGS_ID = 'shell-settings';
const SLOT = `<script type="application/json" id="${SETTINGS_ID}"></script>`;

interface Tag {
  name: string;
  attributes: Map<string, string>;
  /** Where the tag ends and, for an element that holds raw text, where that text ends. */
  end: number;
  textEnd: number;
}

/** Elements whose content is text until their own end tag, as a browser with scripts on reads them. */
const RAW = new Set(
  'script style title textarea xmp iframe noembed noframes noscript plaintext'.split(' '),
);
const SPACE = /[\t\n\f\r ]/;

/**
 * Every start tag of a document, in order, found as a browser's tokenizer finds them
 * (https://html.spec.whatwg.org/multipage/parsing.html#tokenization): not in comments, scripts or
 * other raw text. One pass, so a file built to be slow isn't.
 */
export function* startTags(html: string): Generator<Tag> {
  let at = 0;
  const find = (text: string, from: number): number => {
    const found = html.indexOf(text, from);
    return found === -1 ? html.length : found;
  };
  while ((at = find('<', at)) < html.length) {
    const next = html[at + 1] ?? '';
    if (html.startsWith('<!--', at)) {
      const start = at + 4;
      if (html[start] === '>') at = start + 1;
      else if (html.startsWith('->', start)) at = start + 2;
      else {
        const close = /--!?>/g;
        close.lastIndex = start;
        at = close.exec(html) === null ? html.length : close.lastIndex;
      }
      continue;
    }
    if (next === '!' || next === '?' || (next === '/' && !/[a-z]/i.test(html[at + 2] ?? ''))) {
      at = find('>', at) + 1;
      continue;
    }
    const closing = next === '/';
    if (!closing && !/[a-z]/i.test(next)) {
      at += 1;
      continue;
    }
    // The tag's name, then its attributes.
    let i = at + (closing ? 2 : 1);
    const from = i;
    while (i < html.length && !/[\t\n\f\r />]/.test(html[i] ?? '')) i++;
    const name = html.slice(from, i).toLowerCase();
    const attributes = new Map<string, string>();
    let ended = false;
    while (i < html.length) {
      const c = html[i] ?? '';
      if (c === '>') {
        ended = true;
        i++;
        break;
      }
      if (c === '/' || SPACE.test(c)) {
        i++;
        continue;
      }
      const keyFrom = i++;
      while (i < html.length && !/[\t\n\f\r />=]/.test(html[i] ?? '')) i++;
      const key = html.slice(keyFrom, i).toLowerCase();
      let j = i;
      while (SPACE.test(html[j] ?? '')) j++;
      let value = '';
      if (html[j] === '=') {
        i = j + 1;
        while (SPACE.test(html[i] ?? '')) i++;
        const quote = html[i] ?? '';
        if (quote === '"' || quote === "'") {
          const close = find(quote, i + 1);
          value = html.slice(i + 1, close);
          i = close + 1;
        } else {
          const valueFrom = i;
          while (i < html.length && !/[\t\n\f\r >]/.test(html[i] ?? '')) i++;
          value = html.slice(valueFrom, i);
        }
      }
      if (!attributes.has(key)) attributes.set(key, value);
    }
    if (!ended) return; // the file ends inside a tag, which a browser drops
    at = i;
    if (closing) continue;
    const textEnd = RAW.has(name) ? rawEnd(html, name, i) : i;
    yield { name, attributes, end: i, textEnd };
    at = textEnd;
  }
}

/** Where an element's raw text ends: at its own end tag, or for a script, at the one that counts. */
function rawEnd(html: string, name: string, from: number): number {
  if (name === 'plaintext') return html.length;
  if (name !== 'script') {
    const close = new RegExp(`</${name}(?=[\\t\\n\\f\\r />])`, 'gi');
    close.lastIndex = from;
    return close.exec(html)?.index ?? html.length;
  }
  // Inside <!-- in a script, <script> … </script> is text ("script data double escaped").
  const mark = /<!--|-->|<(\/?)script(?=[\t\n\f\r />])/gi;
  mark.lastIndex = from;
  let escaped = false;
  let doubled = false;
  for (let match = mark.exec(html); match !== null; match = mark.exec(html)) {
    const [text, slash] = match;
    if (text === '<!--') {
      escaped = true;
      mark.lastIndex = match.index + 2; // <!--> opens and closes
    } else if (text === '-->') escaped = doubled = false;
    else if (slash === '') doubled = escaped;
    else if (doubled) doubled = false;
    else return match.index;
  }
  return html.length;
}

/** Attributes that make an element fetch an address, which the frame's policy blocks. */
const LOADS: Record<string, string> = {
  script: 'src',
  img: 'src',
  iframe: 'src',
  audio: 'src',
  video: 'src',
  source: 'src',
  embed: 'src',
  object: 'data',
  link: 'href',
};

export interface SealedDocument {
  /** Where the values go, or null for a block that takes none and has no place for them. */
  slot: { from: number; to: number } | null;
  /** The first address it tries to load, for a warning. */
  loads: string | null;
}

/** What core needs to know of a sealed document, or why it can't be used. */
export function readSealed(body: string, hasFields: boolean): SealedDocument | { problem: string } {
  if (body.includes('\0') || !/<[a-z!]/i.test(body))
    return { problem: 'the document holds no HTML that can be read' };
  let slot: SealedDocument['slot'] = null;
  let loads: string | null = null;
  let named = 0;
  for (const { name, attributes, end, textEnd } of startTags(body)) {
    if (attributes.get('id') === SETTINGS_ID) {
      named += 1;
      if (
        name !== 'script' ||
        attributes.get('type')?.toLowerCase() !== 'application/json' ||
        attributes.has('src') ||
        textEnd === body.length
      )
        return { problem: `${SETTINGS_ID} must be the id of one empty ${SLOT}` };
      slot = { from: end, to: textEnd };
    }
    const address = attributes.get(LOADS[name] ?? '')?.trim() ?? '';
    if (loads === null && address !== '' && !/^(?:data:|blob:|#)/i.test(address))
      loads = address.slice(0, 200);
  }
  if (named > 1) return { problem: `the document has ${SLOT} twice. Keep one` };
  if (slot === null && hasFields)
    return { problem: `the document needs ${SLOT}, which is where its values go` };
  return { slot, loads };
}

type Json = string | number | boolean | Json[] | { [name: string]: Json };

function typed(fields: readonly BlockField[], values: Values): Record<string, Json> {
  const out: Record<string, Json> = {};
  for (const field of fields) {
    const value = values[field.name];
    if (value === undefined) continue;
    if (Array.isArray(value)) out[field.name] = value.map((v) => typed(field.fields ?? [], v));
    else if (typeof value === 'object') out[field.name] = typed(field.fields ?? [], value);
    else out[field.name] = field.widget === 'number' ? Number(value) : value;
  }
  return out;
}

const ESCAPES: Record<string, string> = {
  '<': '\\u003c',
  '>': '\\u003e',
  '&': '\\u0026',
  '\u2028': '\\u2028',
  '\u2029': '\\u2029',
};

/** One use's values as the document reads them: its own fields alone, nothing of the post or site. */
export const sealedSettings = (fields: readonly BlockField[], values: Values): string =>
  JSON.stringify(typed(fields, values)).replace(/[<>&\u2028\u2029]/g, (c) => ESCAPES[c] ?? c);

/** The document with one use's values in it. */
export function fillSealed(body: string, { slot }: SealedDocument, settings: string): string {
  return slot === null ? body : body.slice(0, slot.from) + settings + body.slice(slot.to);
}
