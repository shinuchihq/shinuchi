// The site's custom.css, read with error recovery before Vite bundles it (Theme and visuals tab,
// Custom CSS; D17). A file whose rules all parse is imported as it is. A rule that does not parse
// would stop the whole build, since Tailwind's parser rejects it, so it is left out of a repaired
// copy instead and becomes a build warning naming its line: a typo can never stop a post from
// publishing. The copy lives in Astro's codegen folder, so its relative url()s and @imports are
// rewritten to point where the original's did: url()s through lightningcss's visitor, and @imports
// in its printed output, where each one starts a line as `@import "<url>"` (its visitor would drop
// an anonymous `layer`, which it hands over as null, the same as no layer).
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { transform, type Url } from 'lightningcss';

export const CUSTOM_CSS = 'src/styles/custom.css';

export interface CustomCss {
  /** The file the styles import: custom.css itself, its repaired copy, or null when there is none. */
  file: string | null;
  /** One message for each rule left out. */
  warnings: string[];
}

const LEFT_OUT = 'Fix it under Site settings → Custom CSS at /admin.';
/** An @import as lightningcss prints it: at the start of a line, its URL a double-quoted string. */
const IMPORT = /^@import "((?:[^"\\\n]|\\.)*)"/gm;
const cssString = (value: string) => `"${value.replace(/[\\"]/g, '\\$&')}"`;

/** Reads `<root>/src/styles/custom.css`; a repaired copy, when one is needed, goes in `outDir`. */
export function prepareCustomCss(root: string, outDir: string): CustomCss {
  const file = join(root, CUSTOM_CSS);
  if (!existsSync(file)) return { file: null, warnings: [] };
  const fromDir = dirname(file);
  const relocate = (url: string) => relocateUrl(url, fromDir, outDir);
  let result: ReturnType<typeof transform>;
  try {
    result = transform({
      filename: CUSTOM_CSS,
      code: readFileSync(file),
      errorRecovery: true,
      visitor: { Url: (url: Url) => ({ ...url, url: relocate(url.url) }) },
    });
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    return {
      file: null,
      warnings: [
        `${CUSTOM_CSS} could not be read as CSS (${reason}), so the site was built without it. ${LEFT_OUT}`,
      ],
    };
  }
  if (result.warnings.length === 0) return { file, warnings: [] };
  const copy = join(outDir, 'custom.css');
  const css = Buffer.from(result.code)
    .toString()
    .replace(
      IMPORT,
      (_, url: string) => `@import ${cssString(relocate(url.replace(/\\(.)/g, '$1')))}`,
    );
  writeFileSync(copy, css);
  return {
    file: copy,
    warnings: result.warnings.map(
      (warning) =>
        `${CUSTOM_CSS} line ${String(warning.loc.line)}: this rule has a mistake, so the site left it out (${warning.message}). ${LEFT_OUT}`,
    ),
  };
}

/**
 * A relative URL, made relative to `toDir` so that it still names the file it named from `fromDir`.
 * Absolute paths, URLs with a scheme (https:, data:), protocol-relative URLs and fragments stay.
 */
export function relocateUrl(url: string, fromDir: string, toDir: string): string {
  if (url === '' || /^(?:[a-z][a-z\d+.-]*:|\/|#)/i.test(url)) return url;
  const cut = url.search(/[?#]/);
  const path = cut === -1 ? url : url.slice(0, cut);
  const rest = cut === -1 ? '' : url.slice(cut);
  const moved = relative(toDir, resolve(fromDir, path)).split(sep).join('/');
  return `${moved.startsWith('.') ? '' : './'}${moved}${rest}`;
}
