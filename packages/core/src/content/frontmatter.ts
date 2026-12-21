// Reading a Markdown file's front matter (Build tab, Content loading, steps 1 and 2). The YAML 1.2
// core schema has no timestamp type, so dates stay text. A field the schema expects as a string
// takes the scalar's source text when YAML read it as a number or boolean, so `title: 2026` gives
// "2026" and an all-digit `id` keeps every digit.
import { isAlias, isMap, isPair, isScalar, isSeq, parseDocument, type Document } from 'yaml';

export type FrontMatterResult =
  | { ok: true; data: Record<string, unknown>; body: string; bodyLine: number }
  | { ok: false; reason: 'missing' }
  | { ok: false; reason: 'yaml'; line: number; message: string };

/** Paths whose values are strings in the content schemas; `[]` marks list items. */
const STRING_FIELDS: ReadonlySet<string> = new Set([
  'id',
  'title',
  'subtitle',
  'date',
  'updated',
  'visibility',
  'authors[]',
  'tags[]',
  'description',
  'cover',
  'coverAlt',
  'slug',
  'aliases[]',
  'canonical',
  'email.subject',
  'email.preheader',
  'import.source',
  'import.id',
  'import.url',
  'layout',
]);

export function readFrontMatter(source: string): FrontMatterResult {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (lines[0] !== '---') return { ok: false, reason: 'missing' };
  const end = lines.indexOf('---', 1);
  if (end === -1) return { ok: false, reason: 'missing' };

  const yamlText = lines.slice(1, end).join('\n');
  const doc = parseDocument(yamlText, {
    version: '1.2',
    schema: 'core',
    uniqueKeys: true,
    prettyErrors: false,
  });
  const firstError = doc.errors[0];
  if (firstError) {
    const yamlLine = yamlText.slice(0, firstError.pos[0]).split('\n').length;
    return {
      ok: false,
      reason: 'yaml',
      line: yamlLine + 1, // the opening --- is line 1 of the file
      message: cleanYamlMessage(firstError.message),
    };
  }
  const data = toData(doc);
  return { ok: true, data, body: lines.slice(end + 1).join('\n'), bodyLine: end + 2 };
}

function toData(doc: Document): Record<string, unknown> {
  const contents = doc.contents;
  if (contents === null) return {};
  const value = convert(contents, '', doc);
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : { __notAMap: value };
}

function convert(node: unknown, path: string, doc: Document): unknown {
  if (isAlias(node)) return convert(node.resolve(doc), path, doc);
  if (isMap(node)) {
    const out: Record<string, unknown> = {};
    for (const pair of node.items) {
      if (!isPair(pair)) continue;
      const key = isScalar(pair.key) ? String(pair.key.value) : String(pair.key);
      out[key] = convert(pair.value, path === '' ? key : `${path}.${key}`, doc);
    }
    return out;
  }
  if (isSeq(node)) return node.items.map((item) => convert(item, `${path}[]`, doc));
  if (isScalar(node)) {
    const value = node.value;
    if ((typeof value === 'number' || typeof value === 'boolean') && STRING_FIELDS.has(path)) {
      return node.source ?? String(value);
    }
    return value;
  }
  return node ?? null;
}

/** The parser's own words, without the position it appends (we give the line ourselves). */
function cleanYamlMessage(message: string): string {
  return message.replace(/ at line \d+, column \d+:?[\s\S]*$/, '').trim();
}
