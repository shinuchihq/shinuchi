// The Lighthouse check (Tooling and release tab, Tests): @lhci/cli autorun on the page types, mobile
// preset, 3 runs, median, asserting performance ≥ 0.95, accessibility 1, best practices ≥ 0.95, SEO 1,
// LCP ≤ 1,500 ms and CLS ≤ 0.02 (§10.4), in the browser chrome.ts finds.
import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pageTypes } from './browser.js';
import { chromePath, NO_CHROME } from './chrome.js';
import type { Build } from './files.js';

const require = createRequire(import.meta.url);

export function checkLighthouse(build: Build): string[] {
  const chrome = chromePath();
  if (chrome === null) return [NO_CHROME];
  const out = join(build.root, '.shell/lighthouse');
  mkdirSync(out, { recursive: true });
  // The four pages page weight measures: three runs each keeps the check near two minutes.
  const types = pageTypes(build);
  const urls = ['home', 'post', 'archive', 'subscribe']
    .flatMap((t) => (types[t] === undefined ? [] : [types[t]]))
    .map((path) => `http://localhost${path}`);
  const config = {
    ci: {
      collect: {
        staticDistDir: build.dist,
        url: urls,
        numberOfRuns: 3,
        chromePath: chrome,
        settings: {
          chromeFlags: '--headless=new --no-sandbox',
          // Lighthouse 12's robots.txt audit predates the Content-Signal directive (§8.3) and calls it
          // unknown. Skipping the audit leaves it out of the SEO score; robots.txt has its own test.
          skipAudits: ['robots-txt'],
        },
      },
      assert: {
        aggregationMethod: 'median',
        assertions: {
          'categories:performance': ['error', { minScore: 0.95 }],
          'categories:accessibility': ['error', { minScore: 1 }],
          'categories:best-practices': ['error', { minScore: 0.95 }],
          'categories:seo': ['error', { minScore: 1 }],
          'largest-contentful-paint': ['error', { maxNumericValue: 1500 }],
          'cumulative-layout-shift': ['error', { maxNumericValue: 0.02 }],
        },
      },
      upload: { target: 'filesystem', outputDir: out },
    },
  };
  const configFile = join(out, 'lighthouserc.json');
  writeFileSync(configFile, JSON.stringify(config, null, 2));
  const cli = require.resolve('@lhci/cli/src/cli.js');
  const run = spawnSync(process.execPath, [cli, 'autorun', `--config=${configFile}`], {
    cwd: build.root,
    encoding: 'utf8',
    env: {
      ...process.env,
      LHCI_BUILD_CONTEXT__CURRENT_HASH: 'local',
      LHCI_BUILD_CONTEXT__COMMIT_TIME: new Date().toISOString(),
    },
  });
  if (run.status === 0) return [];
  const output = `${run.stdout}\n${run.stderr}`;
  // LHCI prints each failed assertion with its URL above it; keep those lines.
  const lines = output
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /failure for|expected|found|http:\/\/localhost/i.test(l));
  return lines.length > 0
    ? lines.slice(0, 40)
    : [`Lighthouse CI failed: ${output.trim().split('\n').slice(-5).join(' ')}`];
}
