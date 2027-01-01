// Two themes for the tests (CP-0001), each a folder as a package would hold it: tokens for the
// colours, a stylesheet, and components in place of Shinuchi's own. No site has them:
// installThemes() in scripts/sites.mjs puts them in a copy of the example.
import { fileURLToPath } from 'node:url';
import type { ShellTheme } from '@shinuchi/core';

const file = (name: string): string => fileURLToPath(new URL(name, import.meta.url));

/** Warm paper and brown ink, with a ruled footer. */
export const paper: ShellTheme = {
  name: 'paper',
  components: { Footer: file('./paper/Footer.astro') },
  styles: [file('./paper/paper.css')],
  tokens: {
    colors: {
      light: {
        background: '#f7f1e3',
        text: '#2b2118',
        muted: '#574a3b',
        accent: '#8a3b12',
        border: '#85755f',
      },
      dark: {
        background: '#1c1712',
        text: '#efe6d6',
        muted: '#c2b5a0',
        accent: '#f0a878',
        border: '#84765f',
      },
    },
  },
};

/** Blue on white with square corners, its own callouts and a short footer. */
export const ink: ShellTheme = {
  name: 'ink',
  components: {
    Footer: file('./ink/Footer.astro'),
    Callout: file('./ink/Callout.astro'),
  },
  styles: [file('./ink/ink.css')],
  tokens: {
    colors: {
      light: {
        background: '#ffffff',
        text: '#101820',
        muted: '#3d4852',
        accent: '#0b4f9c',
        border: '#6b7785',
      },
      dark: {
        background: '#0d1218',
        text: '#e8edf2',
        muted: '#b1bcc8',
        accent: '#8ec5ff',
        border: '#6f7c8a',
      },
    },
    measure: 72,
    radius: 0,
  },
};
