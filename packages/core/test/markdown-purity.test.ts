// The Markdown cache reuses a post's HTML while its text, its file, the renderer's settings and the
// renderer's code are unchanged (markdown/processor.ts). That holds only while rendering reads
// nothing else: a plugin that read a file, fetched, or looked at the clock or the environment would
// leave stale HTML on the site after that input changed. And the fingerprint hashes the code in
// markdown/ only, so the renderer may not import core code from elsewhere.
import { readFileSync } from 'node:fs';
import { builtinModules } from 'node:module';
import { dirname, join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

const markdownDir = join(import.meta.dirname, '../src/markdown');
const builtins = new Set(builtinModules.flatMap((name) => [name, `node:${name}`]));

/** pipeline.ts and every module it reaches through relative imports, with their source. */
function rendererModules(): Map<string, string> {
  const modules = new Map<string, string>();
  const pending = [join(markdownDir, 'pipeline.ts')];
  for (let file = pending.pop(); file !== undefined; file = pending.pop()) {
    if (modules.has(file)) continue;
    const source = readFileSync(file, 'utf8');
    modules.set(file, source);
    for (const specifier of importsOf(source)) {
      if (specifier.startsWith('.'))
        pending.push(join(dirname(file), specifier.replace(/\.js$/, '.ts')));
    }
  }
  return modules;
}

function importsOf(source: string): string[] {
  return [
    ...source.matchAll(/\bfrom\s+'([^']+)'/g),
    ...source.matchAll(/\bimport\s+'([^']+)'/g),
    ...source.matchAll(/\bimport\(\s*'([^']+)'\s*\)/g),
  ].map((m) => m[1] ?? '');
}

describe('the Markdown renderer stays pure, so cached renders stay true', () => {
  const modules = rendererModules();

  it('finds the whole renderer', () => {
    expect(modules.size).toBeGreaterThan(5);
  });

  it('imports no Node built-in and no core code outside markdown/', () => {
    const problems = [...modules].flatMap(([file, source]) =>
      importsOf(source)
        .filter(
          (specifier) =>
            builtins.has(specifier) ||
            (specifier.startsWith('.') &&
              relative(markdownDir, join(dirname(file), specifier)).startsWith('..')),
        )
        .map((specifier) => `${relative(markdownDir, file)} imports ${specifier}`),
    );
    expect(problems).toEqual([]);
  });

  it('never fetches, reads the environment, the clock or chance', () => {
    // new Date(x) only converts a value it is given; new Date() reads the clock.
    const impure = /\bfetch\(|\bprocess\.|\bDate\.now\(|\bnew Date\(\)|\bMath\.random\(|\bimport\(/;
    const problems = [...modules].flatMap(([file, source]) =>
      source
        .split('\n')
        .map((line, index) => ({ line, index }))
        .filter(({ line }) => !/^\s*(\/\/|\*)/.test(line) && impure.test(line))
        .map(
          ({ line, index }) => `${relative(markdownDir, file)}:${String(index + 1)} ${line.trim()}`,
        ),
    );
    expect(problems).toEqual([]);
  });
});
