// @ts-check
// Licence gate (G5 in §2, §17.2, D26). Every production dependency must carry an OSI-approved
// licence, judged by the SPDX licence list's `isOsiApproved`. CC0-1.0 is accepted only for the
// data packages named below.
//
// Usage: node scripts/licence-scan.mjs
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

const SPDX_VERSION = 'v3.29.0';
const SPDX_URL = `https://raw.githubusercontent.com/spdx/license-list-data/${SPDX_VERSION}/json/licenses.json`;

/** Data packages allowed to use CC0-1.0 (D26). Add one only with the reason. */
export const CC0_DATA_PACKAGES = new Map([
  ['mdn-data', "MDN's CSS data, in Astro's tree through css-tree"],
]);

/**
 * Packages whose metadata names no valid SPDX licence, though their licence file is OSI-approved.
 * Keyed by name and exact version, so a new release is judged again. Add one only after reading
 * the licence text, with what it says.
 */
export const LICENCE_CORRECTIONS = new Map([
  [
    'parse-cache-control@1.0.1',
    {
      spdx: 'BSD-3-Clause',
      reason:
        'No licence field (pnpm reports "BSD"); its LICENSE file is the BSD 3-Clause text. In the tree through Lighthouse, for shinuchi check',
    },
  ],
]);

/**
 * @typedef {{ type: 'licence', id: string }
 *   | { type: 'and', left: Expr, right: Expr }
 *   | { type: 'or', left: Expr, right: Expr }} Expr
 */

/**
 * Parses an SPDX licence expression such as `(MIT OR Apache-2.0) AND BSD-3-Clause`.
 * `WITH <exception>` is kept as part of nothing: the licence before it decides. A trailing `+`
 * is dropped. Returns null when the text is not an SPDX expression.
 * @param {string} text
 * @returns {Expr | null}
 */
export function parseExpression(text) {
  const tokens = text.match(/\(|\)|[^\s()]+/g) ?? [];
  let position = 0;
  const peek = () => tokens[position];
  const keyword = (/** @type {string | undefined} */ token) => token?.toUpperCase();

  /** @returns {Expr | null} */
  const parseOr = () => {
    let left = parseAnd();
    while (left && keyword(peek()) === 'OR') {
      position += 1;
      const right = parseAnd();
      if (!right) return null;
      left = { type: 'or', left, right };
    }
    return left;
  };

  /** @returns {Expr | null} */
  const parseAnd = () => {
    let left = parseWith();
    while (left && keyword(peek()) === 'AND') {
      position += 1;
      const right = parseWith();
      if (!right) return null;
      left = { type: 'and', left, right };
    }
    return left;
  };

  /** @returns {Expr | null} */
  const parseWith = () => {
    const licence = parseAtom();
    if (licence && keyword(peek()) === 'WITH') {
      position += 1;
      const exception = peek();
      if (exception === undefined || exception === '(' || exception === ')') return null;
      position += 1;
    }
    return licence;
  };

  /** @returns {Expr | null} */
  const parseAtom = () => {
    const token = peek();
    if (token === undefined || token === ')') return null;
    position += 1;
    if (token === '(') {
      const inner = parseOr();
      if (!inner || peek() !== ')') return null;
      position += 1;
      return inner;
    }
    if (['AND', 'OR', 'WITH'].includes(keyword(token) ?? '')) return null;
    if (!/^[A-Za-z0-9.+-]+$/.test(token)) return null;
    return { type: 'licence', id: token.replace(/\+$/, '') };
  };

  const expression = parseOr();
  return expression && position === tokens.length ? expression : null;
}

/**
 * Whether a package's licence expression passes the gate.
 * @param {string} licence the package's licence expression
 * @param {string} packageName
 * @param {ReadonlySet<string>} osiApproved lowercase SPDX ids with `isOsiApproved`
 * @returns {boolean}
 */
export function isAllowed(licence, packageName, osiApproved) {
  const expression = parseExpression(licence);
  if (!expression) return false;
  /** @param {Expr} node @returns {boolean} */
  const evaluate = (node) => {
    if (node.type === 'or') return evaluate(node.left) || evaluate(node.right);
    if (node.type === 'and') return evaluate(node.left) && evaluate(node.right);
    const id = node.id.toLowerCase();
    return osiApproved.has(id) || (id === 'cc0-1.0' && CC0_DATA_PACKAGES.has(packageName));
  };
  return evaluate(expression);
}

/** @returns {Promise<Set<string>>} */
async function loadOsiApproved() {
  const response = await fetch(SPDX_URL, { signal: AbortSignal.timeout(20_000) });
  if (!response.ok)
    throw new Error(`SPDX licence list: HTTP ${String(response.status)} from ${SPDX_URL}`);
  /** @type {{ licenses: { licenseId: string, isOsiApproved: boolean }[] }} */
  const data = /** @type {any} */ (await response.json());
  return new Set(
    data.licenses.filter((l) => l.isOsiApproved).map((l) => l.licenseId.toLowerCase()),
  );
}

/**
 * @typedef {{ name: string, versions: string[], license: string, paths: string[] }} LicensedPackage
 * @returns {LicensedPackage[]}
 */
function listProductionPackages() {
  const out = execFileSync('pnpm', ['licenses', 'list', '--prod', '--recursive', '--json'], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  /** @type {Record<string, LicensedPackage[]>} */
  const byLicence = JSON.parse(out);
  return Object.entries(byLicence).flatMap(([licence, packages]) =>
    packages.map((p) => {
      const corrected =
        p.versions.length === 1
          ? LICENCE_CORRECTIONS.get(`${p.name}@${p.versions[0] ?? ''}`)
          : undefined;
      return { ...p, license: corrected?.spdx ?? (p.license || licence) };
    }),
  );
}

/** @returns {Promise<number>} the exit code */
async function main() {
  let osiApproved;
  try {
    osiApproved = await loadOsiApproved();
  } catch (error) {
    console.error(`Licence scan: could not load the SPDX licence list (${String(error)}).`);
    console.error(
      'The scan needs the network once per run. Check the connection and run it again.',
    );
    return 1;
  }
  const packages = listProductionPackages();
  const refused = packages.filter((p) => !isAllowed(p.license, p.name, osiApproved));
  if (refused.length === 0) {
    console.log(
      `Licence scan: ${String(packages.length)} production packages, all OSI-approved or allowed data (SPDX ${SPDX_VERSION}).`,
    );
    return 0;
  }
  console.error(
    `Licence scan: ${String(refused.length)} production packages fail the licence gate (G5, D26):`,
  );
  for (const p of refused) {
    console.error(`  ${p.name}@${p.versions.join(', ')}: ${p.license}`);
  }
  console.error(
    '\nReplace the dependency, or propose a change to the gate in a Change Proposal. A CC0-1.0 data package can be added to CC0_DATA_PACKAGES with its reason.',
  );
  return 1;
}

const entry = process.argv[1];
if (entry !== undefined && import.meta.url === pathToFileURL(entry).href) {
  process.exitCode = await main();
}
