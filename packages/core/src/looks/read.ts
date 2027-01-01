// design.json → edition, read into the look a build uses (CP-0023; Interfaces tab, design.json). A
// word this release doesn't know is a warning and never stops a post from publishing (D17); a
// number or a colour outside its limits is an error, as in every other setting (§7.5). No Node
// imports: the Design screen checks what it saves with this.
import type { FontChoice, Palette } from '../types.js';
import {
  isLookName,
  isStartingPoint,
  LIMITS,
  MARKS,
  MISSING,
  OPENINGS,
  PARTS,
  STARTING_POINTS,
  type LimitName,
  type Look,
  type LookParts,
  type Mode,
  type PartName,
} from './looks.js';

/** design.json → edition.look, for a site that keeps Shinuchi's original design. */
export const NO_LOOK = 'default';

export interface ChosenLook {
  /** The name design.json gives. */
  name: string;
  look: Look;
  mode: Mode;
}

export interface EditionReport {
  chosen: ChosenLook | null;
  errors: string[];
  warnings: string[];
}

type Values = Record<string, unknown>;
const isValues = (value: unknown): value is Values =>
  typeof value === 'object' && value !== null && !Array.isArray(value);
const shown = (value: unknown): string => {
  const text = JSON.stringify(value);
  return text.length > 60 ? `${text.slice(0, 60)}…` : text;
};
const HEX = /^#[0-9a-f]{6}$/i;
const ROLES = ['background', 'text', 'muted', 'accent', 'border'] as const;

class Report {
  readonly errors: string[] = [];
  readonly warnings: string[] = [];
  constructor(readonly at: string) {}
  error(field: string, expected: string): void {
    this.errors.push(`${this.at}${field}: ${expected}`);
  }
  warn(field: string, message: string): void {
    this.warnings.push(`${this.at}${field}: ${message}`);
  }
}

/** One saved look, complete: a missing key takes its value from MISSING. */
export function readLook(
  raw: unknown,
  at: string,
): { look: Look; errors: string[]; warnings: string[] } {
  const report = new Report(at);
  const values = isValues(raw) ? raw : {};
  if (!isValues(raw)) report.error('', 'expected a look, with its settings in curly brackets');
  const inside = (key: string): Values => {
    const value = key
      .split('.')
      .reduce<unknown>((v, k) => (isValues(v) ? v[k] : undefined), values);
    if (value !== undefined && !isValues(value))
      report.error(`.${key}`, 'expected settings in curly brackets');
    return isValues(value) ? value : {};
  };
  function word<T extends string>(field: string, value: unknown, known: readonly T[], miss: T): T {
    if (value === undefined) return miss;
    if (known.includes(value as T)) return value as T;
    const first = known[0] as T;
    report.warn(
      `.${field}`,
      `${shown(value)} isn't a choice here, so the look uses ${first}. Choose ${known.join(', ')}`,
    );
    return first;
  }
  function number(field: LimitName, value: unknown, miss: number): number {
    if (value === undefined) return miss;
    const [least, most, expected, fraction]: readonly [number, number, string, boolean?] =
      LIMITS[field];
    const fine =
      typeof value === 'number' &&
      value >= least &&
      value <= most &&
      (fraction === true || Number.isInteger(value));
    if (!fine) report.error(`.${field}`, `expected ${expected}`);
    return fine ? value : miss;
  }
  function palette(scheme: 'light' | 'dark'): Palette {
    const given = inside(`colors.${scheme}`);
    const out = { ...MISSING.colors[scheme] };
    for (const role of ROLES) {
      const value = given[role];
      if (value === undefined) continue;
      if (typeof value === 'string' && HEX.test(value)) out[role] = value;
      else report.error(`.colors.${scheme}.${role}`, 'expected a hex colour such as #b4232c');
    }
    return out;
  }
  const parts = Object.fromEntries(
    (Object.keys(PARTS) as PartName[]).map((part) => [
      part,
      word<string>(part, values[part], PARTS[part], MISSING[part]),
    ]),
  ) as unknown as LookParts;
  const fonts = inside('fonts');
  inside('colors');
  const [headline, covers, size, count] = [
    inside('size.headline'),
    inside('covers'),
    inside('size'),
    inside('count'),
  ];
  const look: Look = {
    ...parts,
    mark: word('mark', values.mark, MARKS, MISSING.mark),
    fonts: {
      body: font(fonts.body, '.fonts.body', report),
      heading: font(fonts.heading, '.fonts.heading', report),
    },
    colors: { light: palette('light'), dark: palette('dark') },
    measure: number('measure', values.measure, MISSING.measure),
    radius: number('radius', values.radius, MISSING.radius),
    size: {
      headline: {
        min: number('size.headline.min', headline.min, MISSING.size.headline.min),
        max: number('size.headline.max', headline.max, MISSING.size.headline.max),
      },
      text: number('size.text', size.text, MISSING.size.text),
      width: number('size.width', size.width, MISSING.size.width),
      gap: number('size.gap', size.gap, MISSING.size.gap),
    },
    covers: {
      wide: word('covers.wide', covers.wide, OPENINGS, MISSING.covers.wide),
      square: word('covers.square', covers.square, OPENINGS, MISSING.covers.square),
      tall: word('covers.tall', covers.tall, OPENINGS, MISSING.covers.tall),
      fixed: word('covers.fixed', covers.fixed, OPENINGS, MISSING.covers.fixed),
      first: word('covers.first', covers.first, ['picture', 'title'], MISSING.covers.first),
      phone: number('covers.phone', covers.phone, MISSING.covers.phone),
    },
    count: {
      beside: number('count.beside', count.beside, MISSING.count.beside),
      row: number('count.row', count.row, MISSING.count.row),
    },
  };
  return { look, errors: report.errors, warnings: report.warnings };
}

/** A font of the writer's own, in the form design.json → fonts already has (§7.5). */
function font(value: unknown, field: string, report: Report): FontChoice | null {
  if (value === undefined || value === null) return null;
  const { family, provider, weights, styles } = isValues(value) ? value : {};
  const problem = !isValues(value)
    ? 'expected null, or a font with its family, provider, weights and styles'
    : typeof family !== 'string' || family === '' || family.length > 100
      ? 'expected family, the name of a font'
      : provider !== 'fontsource' && provider !== 'google'
        ? 'expected provider, fontsource or google'
        : !Array.isArray(weights) ||
            weights.length === 0 ||
            !weights.every((w) => typeof w === 'string' && /^[1-9]00(?: [1-9]00)?$/.test(w))
          ? 'expected weights, a list such as ["400"] or a range such as ["200 900"]'
          : !Array.isArray(styles) ||
              styles.length === 0 ||
              !styles.every((s) => s === 'normal' || s === 'italic')
            ? 'expected styles, a list of normal, italic or both'
            : null;
  if (problem === null) return value as unknown as FontChoice;
  report.error(field, problem);
  return null;
}

/**
 * The look design.json → edition chooses, or null for the original design. Every saved look is
 * checked, not only the one in use, so a mistake is found when it is made.
 */
export function readEdition(edition: unknown, file = 'src/settings/design.json'): EditionReport {
  const out: EditionReport = { chosen: null, errors: [], warnings: [] };
  if (edition === undefined || edition === null) return out;
  const at = `${file} → edition`;
  if (!isValues(edition)) {
    out.errors.push(`${at}: expected settings in curly brackets`);
    return out;
  }
  const saved = new Map<string, Look>();
  if (edition.looks !== undefined && !isValues(edition.looks))
    out.errors.push(`${at}.looks: expected the saved looks by name, in curly brackets`);
  for (const [name, raw] of Object.entries(isValues(edition.looks) ? edition.looks : {})) {
    if (!isLookName(name)) {
      out.errors.push(
        `${at}.looks: ${shown(name)} can't name a look. Use letters, digits, spaces and hyphens, up to 64, and not the name of a look that ships with Shinuchi`,
      );
      continue;
    }
    const { look, errors, warnings } = readLook(raw, `${at}.looks.${name}`);
    out.errors.push(...errors);
    out.warnings.push(...warnings);
    saved.set(name, look);
  }
  const name = edition.look ?? NO_LOOK;
  if (typeof name !== 'string') {
    out.errors.push(`${at}.look: expected the name of a look`);
    return out;
  }
  let mode: Mode = 'adaptive';
  if (edition.mode === 'fixed') mode = 'fixed';
  else if (edition.mode !== undefined && edition.mode !== 'adaptive')
    out.warnings.push(
      `${at}.mode: ${shown(edition.mode)} isn't a choice here, so each opening follows its cover. Choose adaptive or fixed`,
    );
  if (name === NO_LOOK) return out;
  const look = isStartingPoint(name) ? STARTING_POINTS[name] : saved.get(name);
  if (look === undefined)
    out.warnings.push(
      `${at}.look: there is no look named ${shown(name)}, so the site uses the original design. Choose another under Design`,
    );
  else out.chosen = { name, look, mode };
  return out;
}
