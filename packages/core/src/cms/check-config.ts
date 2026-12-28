// What the editor's configuration must hold once shell({ cms: { extend } }) and the modules have had
// their say (Writer and CMS tab, Configuration). Sveltia finds most of these only when a writer opens
// /admin, and then refuses to start, so the build finds them first, while the last good site and
// editor stay up. Its published schema, which cms.test.ts holds the whole file against, can't express
// them: they are about names that must be unique or must point at each other.
import type { CmsConfig } from '../types.js';

type Item = Record<string, unknown>;

/** The components Sveltia brings itself (sveltiacms.app/docs/fields/richtext). */
const BUILT_IN = ['image', 'linked-image', 'code-block', 'table', 'hr'];

const items = (value: unknown): Item[] =>
  Array.isArray(value)
    ? value.filter((v): v is Item => typeof v === 'object' && v !== null && !Array.isArray(v))
    : [];
const named = (item: Item): string => (typeof item.name === 'string' ? item.name : '(no name)');

/** Every name that appears more than once. */
function repeated(names: readonly unknown[]): string[] {
  const texts = names.filter((n) => n !== undefined).map(String);
  return [...new Set(texts.filter((n, i) => texts.indexOf(n) !== i))];
}

export interface ConfigFacts {
  /** The repository and branch the build found, which Publish Changes and the status line use. */
  repo: string | null;
  branch: string | null;
  /** The IDs shell-admin.js registers with Sveltia, for the Insert menu. */
  components: readonly string[];
}

/** One message for each problem, none when the editor can start. */
export function cmsConfigProblems(config: CmsConfig, facts: ConfigFacts): string[] {
  const problems: string[] = [];
  const at = (where: string, what: string) => {
    problems.push(`The editor's configuration → ${where}: ${what}`);
  };

  const backend = (config.backend ?? {}) as Item;
  if (facts.repo !== null && backend.repo !== facts.repo)
    at(
      'backend.repo',
      `it is ${String(backend.repo)}, but the site is built from ${facts.repo}. Leave it out of cms.extend and set the build variable SHELL_REPO instead`,
    );
  if (facts.repo !== null && backend.branch !== (facts.branch ?? 'main'))
    at(
      'backend.branch',
      `it is ${String(backend.branch)}, but Publish Changes publishes ${facts.branch ?? 'main'}, so saves would never go live. Leave it out of cms.extend`,
    );

  const collections = items(config.collections).filter((c) => !('divider' in c));
  for (const name of repeated(collections.map((c) => c.name)))
    at('collections', `two are named ${name}. Give each its own name`);
  const byName = new Map(collections.map((c) => [named(c), c]));
  const components = new Set([...BUILT_IN, ...facts.components]);

  const checkFields = (fields: unknown, where: string): void => {
    const list = items(fields);
    for (const name of repeated(list.map((f) => f.name)))
      at(where, `two fields are named ${name}. Give each its own name`);
    for (const field of list) checkField(field, `${where}.${named(field)}`);
  };

  const checkField = (field: Item, where: string): void => {
    if (field.widget === 'select') {
      const options = Array.isArray(field.options) ? (field.options as unknown[]) : [];
      if (options.length === 0)
        at(where, 'it has no options, and the editor would not start. Add one or drop the field');
      const values = options.map((o) =>
        typeof o === 'object' && o !== null ? (o as Item).value : o,
      );
      for (const value of repeated(values)) at(where, `it offers ${value} twice. Keep one`);
    }
    if (field.widget === 'relation') checkRelation(field, where);
    if (Array.isArray(field.editor_components)) {
      const ids = field.editor_components as unknown[];
      for (const id of repeated(ids)) at(where, `editor_components lists ${id} twice. Keep one`);
      for (const id of new Set(ids.map(String)))
        if (!components.has(id))
          at(where, `editor_components lists ${id}, which this editor doesn't have. Remove it`);
    }
    checkFields(field.fields, where);
    if (typeof field.field === 'object' && field.field !== null)
      checkField(field.field as Item, `${where}.${named(field.field as Item)}`);
    const types = items(field.types);
    for (const name of repeated(types.map((t) => t.name)))
      at(where, `two types are named ${name}. Give each its own name`);
    for (const type of types) checkFields(type.fields, `${where}.${named(type)}`);
  };

  const checkRelation = (field: Item, where: string): void => {
    const target = byName.get(String(field.collection));
    if (target === undefined) {
      at(where, `it looks in ${String(field.collection)}, which is not a collection. Correct it`);
      return;
    }
    const file = items(target.files).find((f) => f.name === field.file);
    if (field.file !== undefined && file === undefined) {
      at(where, `${named(target)} has no file named ${JSON.stringify(field.file)}. Correct it`);
      return;
    }
    const key = field.value_field;
    // A template such as {{slug}} names no field; a path such as list.*.key starts with one.
    if (typeof key !== 'string' || key.includes('{{')) return;
    const first = key.split('.')[0];
    if (!items((file ?? target).fields).some((f) => f.name === first))
      at(
        where,
        `${named(file ?? target)} has no field named ${String(first)}. Correct value_field`,
      );
  };

  for (const collection of collections) {
    const where = named(collection);
    checkFields(collection.fields, where);
    const files = items(collection.files);
    for (const name of repeated(files.map((f) => f.name)))
      at(where, `two files are named ${name}. Give each its own name`);
    for (const file of files) checkFields(file.fields, `${where}.${named(file)}`);
  }
  return problems;
}
