// The post-deploy ping (§13.2; Tooling and release tab). Reads site.url from
// src/settings/site.json and the build's builtAt from dist/_shell/build.json, and sends
// POST <url>/api/internal/deployed with { builtAt } and a 10-second timeout. While the Worker answers
// from an older build (503) or can't be reached, it tries again every 10 seconds, 7 times in all
// over about a minute. It always exits with 0, because a missed ping only delays a send until the
// next 15-minute run.
import { readFile } from 'node:fs/promises';

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function readJson(path) {
  try {
    return JSON.parse(await readFile(new URL(path, import.meta.url), 'utf8'));
  } catch {
    return null;
  }
}

const site = await readJson('../src/settings/site.json');
const url = typeof site?.url === 'string' ? site.url.replace(/\/$/, '') : null;
const build = await readJson('../dist/_shell/build.json');
const builtAt = typeof build?.builtAt === 'string' ? build.builtAt : null;

if (url === null || url === 'https://example.com') {
  console.log('[shinuchi] ping skipped: set site.url in src/settings/site.json');
} else {
  const attempts = 7;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(`${url}/api/internal/deployed`, {
        method: 'POST',
        ...(builtAt === null
          ? {}
          : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ builtAt }) }),
        signal: AbortSignal.timeout(10_000),
      });
      console.log(
        `[shinuchi] ping: ${response.status}${response.status === 503 ? ' (the new version is still rolling out)' : ''}`,
      );
      if (response.ok) break;
    } catch (error) {
      console.log(
        `[shinuchi] ping failed (${error instanceof Error ? error.message : String(error)})`,
      );
    }
    if (attempt < attempts) await wait(10_000);
  }
}
