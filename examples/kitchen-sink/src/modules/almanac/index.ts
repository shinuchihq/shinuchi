// A module that adds two kinds of block (CP-0008, tier 3), as an npm package would: `references`,
// drawn once at build, and `bed`, which readers can change and which has an email version of its own.
import { fileURLToPath } from 'node:url';
import type { ShellModule } from '@shinuchi/core';

const file = (name: string): string => fileURLToPath(new URL(name, import.meta.url));

const almanac: ShellModule = {
  name: 'almanac',
  settingsKey: 'almanac',
  degrade: 'References and beds show what was written in them as a plain list.',
  blocks: [
    {
      kind: 'references',
      title: 'References',
      description: 'Numbered sources, in alphabetical order.',
      fields: [
        {
          name: 'sources',
          label: 'Sources',
          widget: 'list',
          max: 50,
          fields: [
            { name: 'title', label: 'Title', widget: 'string' },
            { name: 'by', label: 'Author', widget: 'string', required: false },
            { name: 'url', label: 'Address', widget: 'string', required: false },
          ],
        },
      ],
      component: file('./References.astro'),
    },
    {
      kind: 'bed',
      title: 'Flower bed',
      description: 'How many plants fit a bed, with a spacing readers can change.',
      fields: [
        { name: 'plant', label: 'Plant', widget: 'string' },
        { name: 'length', label: 'Length, in cm', widget: 'number', min: 10, max: 2000 },
        { name: 'width', label: 'Width, in cm', widget: 'number', min: 10, max: 2000 },
        {
          name: 'spacing',
          label: 'Spacing, in cm',
          widget: 'number',
          value_type: 'int',
          min: 5,
          max: 60,
        },
      ],
      component: file('./Bed.astro'),
      email: file('./BedEmail.astro'),
      clientJs: { entry: file('./bed.client.ts'), maxBytes: 1024 },
    },
  ],
};

export default almanac;
