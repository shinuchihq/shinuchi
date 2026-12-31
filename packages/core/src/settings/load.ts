// Reads src/settings/*.json, applies defaults and validates (Build tab, Integration lifecycle, step
// 2; Build errors and warnings). Every problem is collected; the caller decides when to stop.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { z } from 'astro/zod';
import { fieldPath, Problems } from '../errors.js';
import {
  OPTIONAL_SETTINGS,
  SETTINGS_NAMES,
  settingsSchemas,
  type Settings,
  type SettingsName,
} from './schemas.js';

export interface LoadedSettings {
  settings: Settings;
  /** design.json as written, or {} when it has a problem: a theme's tokens go under it. */
  design: Record<string, unknown>;
  problems: Problems;
  /** Absolute paths of the seven files, for addWatchFile. */
  files: string[];
}

export interface LoadSettingsOptions {
  /** Absolute path of the site's root folder. */
  root: string;
  /** 'build' adds the production-only warnings. */
  command: 'dev' | 'build' | 'preview' | 'sync';
}

function settingsFile(name: SettingsName): string {
  return `src/settings/${name}.json`;
}

export function loadSettings({ root, command }: LoadSettingsOptions): LoadedSettings {
  const problems = new Problems();
  const files: string[] = [];
  const values: Partial<Record<SettingsName, unknown>> = {};
  let design: Record<string, unknown> = {};

  for (const name of SETTINGS_NAMES) {
    const relative = settingsFile(name);
    const absolute = join(root, relative);
    files.push(absolute);
    let raw: unknown = {};
    if (!existsSync(absolute)) {
      if (!OPTIONAL_SETTINGS.includes(name)) {
        problems.warn(`${relative} is missing, so every setting in it takes its default`);
      }
    } else {
      const source = readFileSync(absolute, 'utf8');
      try {
        raw = JSON.parse(source);
      } catch (error) {
        const where = jsonErrorLocation(source, error);
        problems.error(
          `${relative}: this file isn't valid JSON${where}. Undo the last change to it in the CMS or on GitHub`,
        );
        continue;
      }
    }
    const schema: z.ZodType = settingsSchemas[name];
    const parsed = schema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) {
        const field = fieldPath(issue.path);
        problems.error(`${relative}${field ? ` → ${field}` : ''}: ${issue.message}`);
      }
      continue;
    }
    values[name] = parsed.data;
    if (name === 'design') design = raw as Record<string, unknown>;
  }

  // Files that failed still need values, so later checks can run; their errors already stop the build.
  for (const name of SETTINGS_NAMES) {
    if (values[name] === undefined) values[name] = settingsSchemas[name].parse({});
  }
  const settings = values as Settings;
  crossChecks(settings, { root, command }, problems);
  return { settings, design, problems, files };
}

function crossChecks(
  settings: Settings,
  { root, command }: LoadSettingsOptions,
  problems: Problems,
): void {
  const { site, newsletter } = settings;
  const siteFile = settingsFile('site');
  const newsletterFile = settingsFile('newsletter');

  if (!existsSync(join(root, 'public', site.favicon))) {
    problems.error(
      `${siteFile} → favicon: ${site.favicon} isn't a file in public/. Upload it, or choose another file`,
    );
  }
  if (command === 'build' && site.url === 'https://example.com') {
    problems.warn(`${siteFile} → url is still https://example.com. Set it to your site's address`);
  }
  if (site.contactEmail === '') {
    problems.warn(
      `${siteFile} → contactEmail is empty. The privacy page and alerts need an address`,
    );
  }

  if (!newsletter.enabled) return;
  if (newsletter.fromEmail === '') {
    problems.error(
      `${newsletterFile} → fromEmail: required while the newsletter is on. Enter the address emails come from`,
    );
  } else if (!onSiteDomain(newsletter.fromEmail, site.url)) {
    problems.error(
      `${newsletterFile} → fromEmail: ${newsletter.fromEmail} isn't on the site's domain, ${new URL(site.url).hostname}. Use an address on that domain`,
    );
  }
  if (newsletter.startedAt === null) {
    problems.error(
      `${newsletterFile} → startedAt: required while the newsletter is on. Posts dated before it are never emailed`,
    );
  }
  // An empty Resend segmentId is allowed: the Worker uses the segment Get started made (CP-0004).
  if (newsletter.provider === 'kit' && newsletter.providerOptions.kit.formId === '') {
    problems.error(
      `${newsletterFile} → providerOptions.kit.formId: required for Kit. Copy the form's id from Kit`,
    );
  }
  if (site.postalAddress === '') {
    problems.warn(
      `${siteFile} → postalAddress is empty while the newsletter is on, so sends are held (§12.5)`,
    );
  }
}

/** The address's domain is the site's host (without www.) or a subdomain of it. */
function onSiteDomain(address: string, siteUrl: string): boolean {
  const domain = address.slice(address.lastIndexOf('@') + 1).toLowerCase();
  const host = new URL(siteUrl).hostname.toLowerCase().replace(/^www\./, '');
  return domain === host || domain.endsWith(`.${host}`);
}

/** ` (line 4, column 12)` from a JSON.parse error, or '' when it gives no position. */
export function jsonErrorLocation(source: string, error: unknown): string {
  const message = error instanceof Error ? error.message : '';
  const lineColumn = /line (\d+) column (\d+)/.exec(message);
  if (lineColumn) return ` (line ${lineColumn[1] ?? '?'}, column ${lineColumn[2] ?? '?'})`;
  const position = /position (\d+)/.exec(message);
  if (!position) return '';
  const offset = Number(position[1]);
  const before = source.slice(0, offset);
  const line = before.split('\n').length;
  const column = offset - before.lastIndexOf('\n');
  return ` (line ${String(line)}, column ${String(column)})`;
}
