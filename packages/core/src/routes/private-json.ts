// /_shell/_private/<name>.json (Build tab, Machine files; D21): what only the page render can make
// for astro:build:done, one file per name in machine/handoff.ts. astro:build:done reads them back and
// deletes the folder before anything can upload it.
import type { GetStaticPaths } from 'astro';
import { HANDOFF_NAMES, handoffProducers, type HandoffName } from '@shinuchi/core/internal';

export const getStaticPaths = (() =>
  HANDOFF_NAMES.map((name) => ({ params: { name } }))) satisfies GetStaticPaths;

export async function GET({ params }: { params: { name: HandoffName } }): Promise<Response> {
  return new Response(`${JSON.stringify(await handoffProducers[params.name]())}\n`, {
    headers: { 'Content-Type': 'application/json' },
  });
}
