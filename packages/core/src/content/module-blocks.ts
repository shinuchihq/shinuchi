// The blocks a site's modules add (CP-0008, tier 3; §14.1): `block <module name>/<kind>`. A module
// is a package the site's developer chose and passed to shell(), so its components run in the build
// like any other dependency. What a post may name is this registry and nothing else: no setting and
// no word of a post ever becomes an import.
import { existsSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { BLOCK_NAME, readModuleFields, type BlockInfo } from '../markdown/block-file.js';
import type { BlockKind, ShellModule } from '../types.js';

/** A module's script for one kind, at its address on the site. */
export interface ModuleScript {
  name: string;
  src: string;
  entry: string;
  maxBytes: number;
}

export interface ModuleBlocks {
  /** Every module's kinds, the ones switched off included: their plain lists take these labels. */
  kinds: BlockInfo[];
  /** The kinds of modules that are on: their components, by the block's name. */
  components: Record<string, string>;
  emails: Record<string, string>;
  scripts: ModuleScript[];
  errors: string[];
}

/** A file's own path, or the package specifier as written, for Vite to resolve from the site. */
const located = (root: string, path: string): string =>
  path.startsWith('.') ? join(root, path) : path;

export function readModuleBlocks(
  root: string,
  modules: readonly ShellModule[],
  modulesOn: readonly ShellModule[],
  files: readonly string[],
): ModuleBlocks {
  const found: ModuleBlocks = { kinds: [], components: {}, emails: {}, scripts: [], errors: [] };
  const seen = new Set<string>();
  for (const module of modules) {
    for (const block of module.blocks ?? []) {
      const name = `${module.name}/${block.kind}`;
      const errors: string[] = [];
      if (!BLOCK_NAME.test(name))
        errors.push('the module’s name and the kind may each have up to 40 characters');
      if (seen.has(name)) errors.push('the module names two blocks this. Rename one of them');
      else if (files.includes(name))
        errors.push(
          `src/blocks/${name}.block.html has the same name. Remove that file, or the module`,
        );
      seen.add(name);
      const { fields, problems } = readModuleFields(block.fields);
      errors.push(...problems, ...missingFiles(root, block));
      found.errors.push(...errors.map((error) => `The block ${name}: ${error}`));
      if (errors.length > 0) continue;
      const on = modulesOn.includes(module);
      found.kinds.push({
        name,
        title: block.title,
        description: block.description,
        author: module.name,
        license: '',
        tier: 'module',
        fields,
        ...(on ? {} : { off: true }),
      });
      if (!on) continue;
      found.components[name] = located(root, block.component);
      if (block.email !== undefined) found.emails[name] = located(root, block.email);
      if (block.clientJs !== undefined)
        found.scripts.push({
          name,
          src: `/_shell/blocks/${name}.js`,
          entry: located(root, block.clientJs.entry),
          maxBytes: block.clientJs.maxBytes,
        });
    }
  }
  return found;
}

function missingFiles(root: string, block: BlockKind): string[] {
  const paths = [
    ['component', block.component],
    ['email', block.email],
    ['clientJs.entry', block.clientJs?.entry],
  ] as const;
  return paths.flatMap(([key, path]) => {
    if (path === undefined) return [];
    const file = located(root, path);
    return isAbsolute(file) && !existsSync(file)
      ? [`its ${key}, ${path}, is not a file of the site`]
      : [];
  });
}
