// The home page's presets (CP-0009, D39; Theme and visuals tab, Home sections). Settings → Layout
// starts from one, and the writer then changes it section by section. Each is written as layout.json
// holds it, with only the settings that differ from their defaults.
import type { HomeSection, HomeSectionInput, Settings } from '../settings/schemas.js';
import { defaultSections } from './home.js';

export const PRESET_NAMES = [
  'journal',
  'grid',
  'index',
  'magazine',
  'sections',
  'gallery',
] as const;
export type PresetName = (typeof PRESET_NAMES)[number];

/** The names the CMS shows, each with who it suits. */
export const PRESET_LABELS: Record<PresetName, string> = {
  journal: 'Journal: a list of posts, for essays and letters',
  grid: 'Grid: posts as cards, for posts with covers',
  index: 'Index: titles and dates, for many short posts',
  magazine: 'Magazine: the newest post large, then cards',
  sections: 'Sections: a featured post, then a row for each series or topic',
  gallery: 'Gallery: the newest post over its image, then cards, for image-led work',
};

export type SectionInput = HomeSectionInput;

/**
 * A preset's sections. Sections gives a row to each of the site's three most-used tags, or, with no
 * tags yet, one row of the latest posts.
 */
export function presetSections(name: PresetName, topTags: readonly string[] = []): SectionInput[] {
  switch (name) {
    case 'journal':
      return [{ type: 'intro' }, { type: 'posts', count: 10 }, { type: 'subscribe' }];
    case 'grid':
      return [
        { type: 'intro' },
        { type: 'posts', style: 'cards', count: 12 },
        { type: 'subscribe' },
      ];
    case 'index':
      return [{ type: 'intro' }, { type: 'posts', style: 'minimal', count: 30 }];
    case 'magazine':
      return [
        { type: 'featured' },
        { type: 'posts', style: 'cards', count: 9 },
        { type: 'subscribe' },
      ];
    case 'sections': {
      const rows: SectionInput[] =
        topTags.length === 0
          ? [{ type: 'posts', style: 'compact', count: 8 }]
          : topTags
              .slice(0, 3)
              .map((tag) => ({ type: 'posts', from: `tag:${tag}`, style: 'compact', count: 4 }));
      return [{ type: 'intro' }, { type: 'featured' }, ...rows, { type: 'subscribe' }];
    }
    case 'gallery':
      return [
        { type: 'featured', style: 'overlay' },
        { type: 'posts', style: 'cards', count: 12 },
      ];
  }
}

/** The sections the home page shows: layout.json's, or the look's, or today's page for homeLayout. */
export function homeSections(
  settings: Pick<Settings, 'layout' | 'design'> & { look?: unknown },
): HomeSection[] {
  return settings.layout.home.length > 0
    ? settings.layout.home
    : defaultSections(settings.design.homeLayout, Boolean(settings.look));
}
