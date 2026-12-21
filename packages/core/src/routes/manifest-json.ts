// /_shell/manifest.json (Interfaces tab, Machine files): every live post, newest first, unlisted posts
// as urlHash only (D28); live page URLs; the redirect rules, except those aimed at unlisted posts.
import { manifestJson } from '@shinuchi/core/internal';

export async function GET(): Promise<Response> {
  return new Response(`${JSON.stringify(await manifestJson(), null, 2)}\n`, {
    headers: { 'Content-Type': 'application/json' },
  });
}
