// Validating shell(options) (Build tab, Integration lifecycle, step 1). A bad option stops the build
// with `shell(): options.<path>: <problem>`.
import { z } from 'astro/zod';
import { SLUG } from './content/slugs.js';
import { fieldPath } from './errors.js';
import { OVERRIDABLE_NAMES, type ShellOptions } from './types.js';

const slug = z.string().regex(SLUG, { error: 'expected a lowercase slug such as search' });

const optionsSchema = z.looseObject({
  theme: z
    .looseObject({
      name: slug,
      components: z
        .record(z.string(), z.string())
        .refine(
          (c) =>
            Object.keys(c).every((key) => (OVERRIDABLE_NAMES as readonly string[]).includes(key)),
          {
            error: `component names must be among ${OVERRIDABLE_NAMES.join(', ')}`,
          },
        )
        .optional(),
      styles: z.array(z.string()).optional(),
      tokens: z.looseObject({}).optional(),
    })
    .optional(),
  modules: z
    .array(
      z.looseObject({
        name: slug,
        settingsKey: z.string().min(1, { error: 'expected the module’s key in features.json' }),
        degrade: z
          .string()
          .min(1, { error: 'say in one sentence what its content shows when it is off' }),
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
