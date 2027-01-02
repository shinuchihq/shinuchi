// Only cache Core's own renderer. An integration can supply a processor or plugins with inputs
// outside the Astro config, so Astro's serialized config digest alone cannot identify the renderer.
import { unified } from '@astrojs/markdown-remark';
import type { AstroConfig } from 'astro';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { webPipeline, type PipelineOptions } from './pipeline.js';

const fingerprint = Symbol.for('@shinuchi/core:markdown-fingerprint');

function signature(value: unknown, functionId: (fn: unknown) => number = () => -1): string | null {
  try {
    return JSON.stringify(value, (_key, entry: unknown) => {
      if (typeof entry === 'function') {
        const id = functionId(entry);
        if (id >= 0) return { functionId: id };
        throw new Error('Custom Markdown callback');
      }
      if (entry !== null && typeof entry === 'object' && !Array.isArray(entry)) {
        const prototype: unknown = Object.getPrototypeOf(entry);
        if (prototype !== Object.prototype && prototype !== null)
          throw new Error('Custom Markdown option');
      }
      return entry;
    });
  } catch {
    return null;
  }
}

export function coreMarkdown(options: PipelineOptions): ReturnType<typeof unified> {
  const processor = unified(webPipeline(options));
  const functions: unknown[] = [];
  const original = signature(processor.options, (fn) => {
    const existing = functions.indexOf(fn);
    return existing >= 0 ? existing : functions.push(fn) - 1;
  });
  const identifiesCore = (current: unknown) =>
    original !== null && original === signature(current, (fn) => functions.indexOf(fn));
  const createRenderer = processor.createRenderer.bind(processor);
  Object.defineProperty(createRenderer, fingerprint, { value: identifiesCore });
  return { ...processor, createRenderer };
}

function dependencyLock(root: string): string | undefined {
  for (let dir = root; ; dir = dirname(dir)) {
    // pnpm's virtual store lock describes the installed dependency tree, including transitive
    // renderer packages. If we cannot identify the installation, render afresh.
    const lock = join(dir, 'node_modules/.pnpm/lock.yaml');
    if (existsSync(lock)) return lock;
    if (dirname(dir) === dir) return undefined;
  }
}

export function markdownFingerprint(config: AstroConfig, options: PipelineOptions): string | null {
  const { processor, gfm, smartypants, shikiConfig, syntaxHighlight } = config.markdown;
  const identifiesCore = Reflect.get(processor.createRenderer, fingerprint) as
    ((current: unknown) => boolean) | undefined;
  if (identifiesCore?.(processor.options) !== true) return null;
  const inputs = signature([
    options,
    gfm,
    smartypants,
    shikiConfig,
    syntaxHighlight,
    config.image,
    process.version,
    Boolean(process.env.ASTRO_PERFORMANCE_BENCHMARK),
  ]);
  const lock = dependencyLock(fileURLToPath(config.root));
  if (inputs === null || lock === undefined) return null;

  const hash = createHash('sha256').update(inputs).update(readFileSync(lock));
  const code = import.meta.dirname;
  for (const name of readdirSync(code).sort()) {
    if (name.endsWith('.js') || (name.endsWith('.ts') && !name.endsWith('.d.ts')))
      hash.update(name).update(readFileSync(join(code, name)));
  }
  return hash.digest('hex');
}
