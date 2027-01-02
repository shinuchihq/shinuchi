// The post-deploy ping (§13.2; Tooling and release tab). Reads site.url from
// src/settings/site.json and the build's builtAt from dist/_shell/build.json, and sends
// POST <url>/api/internal/deployed with { builtAt } and a 10-second timeout. While the Worker answers
// from an older build (503) or can't be reached, it tries again every 10 seconds, 7 times in all
// over about a minute. It always exits with 0, because a missed ping only delays a send until the
// next 15-minute run.

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface JsonFile {
  default: { url?: unknown; builtAt?: unknown } | null;
}

async function readJson(path: string): Promise<JsonFile['default']> {
  try {
    const file = (await import(path, { with: { type: 'json' } })) as JsonFile;
    return file.default;
  } catch {
    return null;
  }
}

// What makes this file a module, where await can stand outside a function.
export {};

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
        `[shinuchi] ping: ${String(response.status)}${response.status === 503 ? ' (the new version is still rolling out)' : ''}`,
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
