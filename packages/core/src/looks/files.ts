// The looks' stylesheets as the package ships them (CP-0023).
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const folder = new URL('../../src/looks/styles/', import.meta.url);

/** One stylesheet of LOOK_STYLES, by its name. */
export const lookStyle = (name: string): string =>
  readFileSync(fileURLToPath(new URL(`${name}.css`, folder)), 'utf8');
