// Validating shell(options) (Build tab, Integration lifecycle, step 1). A bad option stops the build
// with `shell(): options.<path>: <problem>`.
import { z } from 'astro/zod';
import { SLUG } from './content/slugs.js';
import { fieldPath } from './errors.js';
import { DEFAULT_THEME, designSchema } from './settings/schemas.js';
import { themeTokens } from './theme/choose.js';
import { OVERRIDABLE_NAMES, type ShellOptions } from './types.js';

const slug = z.string().regex(SLUG, { error: 'expected a lowercase slug such as search' });

/** One line of words a person reads. */
const words = (max: number) =>
  z
    .string()
    .max(max, { error: `keep it to ${String(max)} characters` })
    .regex(/^[^\n\r]*\S[^\n\r]*$/, { error: 'expected one line of text' });
const astroFile = z.string().regex(/\.astro$/, {
  error: 'expected the path or package specifier of an .astro file',
});

/** A kind of post block (CP-0008). Its fields are read in content/module-blocks.ts. */
const blockKind = z.looseObject({
  kind: slug,
  title: words(80),
  description: words(300),
  fields: z.array(z.looseObject({})),
  component: astroFile,
  email: astroFile.optional(),
  clientJs: z
    .looseObject({
      entry: z.string().min(1, { error: 'expected the path of the script' }),
      maxBytes: z
        .number()
        .int()
        .min(1)
        .max(16 * 1024, {
          error: 'the blocks of one page may load at most 16384 bytes of script between them',
        }),
    })
    .optional(),
});

const theme = z.looseObject({
  name: slug,
  components: z
    .record(z.string(), z.string())
    .refine(
      (c) => Object.keys(c).every((key) => (OVERRIDABLE_NAMES as readonly string[]).includes(key)),
      {
        error: `component names must be among ${OVERRIDABLE_NAMES.join(', ')}`,
      },
    )
    .optional(),
  styles: z.array(z.string()).optional(),
  // The rules of design.json, whose defaults these are.
  tokens: z
    .looseObject({})
    .superRefine((tokens, context) => {
      for (const { path, message } of designSchema.safeParse(themeTokens(tokens)).error?.issues ??
        [])
        context.addIssue({ code: 'custom', path, message });
    })
    .optional(),
});

/** The installed themes a writer chooses among (CP-0001): each has a name of its own. */
const themes = z.array(theme).superRefine((list, context) => {
  list.forEach(({ name }, i) => {
    if (name === DEFAULT_THEME)
      context.addIssue({
        code: 'custom',
        path: [i, 'name'],
        message: 'default is the name of Shinuchi’s own look; choose another',
      });
    else if (list.findIndex((other) => other.name === name) < i)
      context.addIssue({
        code: 'custom',
        path: [i, 'name'],
        message: `another theme is already named "${name}"`,
      });
  });
});

const optionsSchema = z.looseObject({
  theme: theme.optional(),
  themes: themes.optional(),
  modules: z
    .array(
      z.looseObject({
        name: slug,
        settingsKey: z.string().min(1, { error: 'expected the module’s key in features.json' }),
        degrade: z
          .string()
          .min(1, { error: 'say in one sentence what its content shows when it is off' }),
        blocks: z.array(blockKind).optional(),
      }),
    )
    .optional(),
  cms: z.looseObject({ extend: z.function().optional() }).optional(),
});

export function validateOptions(options: unknown): { options: ShellOptions; errors: string[] } {
  const parsed = optionsSchema.safeParse(options ?? {});
  // The schema checks shapes; the types come from ShellOptions itself.
  if (parsed.success) return { options: options ?? {}, errors: [] };
  return {
    options: {},
    errors: parsed.error.issues.map((issue) => {
      const path = fieldPath(issue.path);
      return `shell(): options${path ? `.${path}` : ''}: ${issue.message}`;
    }),
  };
}
