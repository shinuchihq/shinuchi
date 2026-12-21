// /_shell/build.json (Interfaces tab, Machine files): build time, commit and branch.
import { buildJson } from '@shinuchi/core/internal';

export function GET(): Response {
  return new Response(`${JSON.stringify(buildJson())}\n`, {
    headers: { 'Content-Type': 'application/json' },
  });
}
