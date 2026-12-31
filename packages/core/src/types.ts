// Public types (Interfaces tab: Integration, Worker, module and theme interfaces; Overridable
// components). Frozen for 1.x: a minor version may add optional fields, never remove or rename.
import type { InjectedRoute } from 'astro';

// Sveltia's own CmsConfig and Field types don't resolve under NodeNext: its main.d.ts re-exports
// './types/public' without a file extension (0.252.0 to 0.261.0). These structural stand-ins
// accept every Sveltia config; M2 revisits them with the CMS work.
export type CmsConfig = Record<string, unknown>;
export type Field = Record<string, unknown>;

export interface ShellOptions {
  theme?: ShellTheme; // wins over the writer's choice
  themes?: ShellTheme[]; // installed themes; design.json names the one in use (CP-0001)
  modules?: ShellModule[]; // third-party modules; first-party ones ship inside core
  cms?: { extend?: (config: CmsConfig) => CmsConfig };
}

export type OverridableName =
  | 'BaseHead'
  | 'Header'
  | 'Footer'
  | 'PostHeader'
  | 'PostFooter'
  | 'PostCard'
  | 'Byline'
  | 'TagList'
  | 'SubscribeForm'
  | 'Figure'
  | 'EmbedCard'
  | 'Callout'
  | 'ArchiveList'
  | 'AuthorCard';

export const OVERRIDABLE_NAMES: readonly OverridableName[] = [
  'BaseHead',
  'Header',
  'Footer',
  'PostHeader',
  'PostFooter',
  'PostCard',
  'Byline',
  'TagList',
  'SubscribeForm',
  'Figure',
  'EmbedCard',
  'Callout',
  'ArchiveList',
  'AuthorCard',
];

export interface ShellTheme {
  name: string; // lowercase slug
  components?: Partial<Record<OverridableName, string>>; // file paths or package specifiers of .astro files
  styles?: string[]; // CSS files, after core CSS and before custom.css
  tokens?: Partial<ThemeDefaults>; // defaults that design.json still overrides
}

export interface Palette {
  background: string;
  text: string;
  muted: string;
  accent: string;
  border: string;
}

export interface FontChoice {
  family: string;
  provider: 'fontsource' | 'google';
  weights: string[];
  styles: ('normal' | 'italic')[];
}

export interface ThemeDefaults {
  colors: { light: Palette; dark: Palette };
  fonts: { body: FontChoice | null; heading: FontChoice | null };
  scale: 'small' | 'medium' | 'large';
  measure: number;
  radius: number;
}

export interface ShellModule {
  name: string; // lowercase slug, such as 'search'
  settingsKey: string; // its key in features.json, usually the same as name
  pages?: InjectedRoute[]; // always prerendered
  clientJs?: { pages: string[]; maxBytes: number }; // URL patterns such as '/search/' or '/*'; gzipped bytes in total
  origins?: { script?: string[]; frame?: string[]; connect?: string[]; img?: string[] }; // https origins
  workerRoutes?: Record<string, WorkerHandler>; // key 'replies' serves /api/m/<name>/replies
  migrations?: string; // directory of NNNN_name.sql files creating m_<name>_* tables
  secrets?: string[]; // Worker secret names it needs
  cmsFields?: CmsFieldGroup[];
  degrade: string; // one sentence on what its content shows when it is off
  blocks?: BlockKind[]; // used as `block <module name>/<kind>`, while Post blocks are on
}

/** A kind of post block a module adds (CP-0008). */
export interface BlockKind {
  kind: string; // lowercase slug, such as 'references'
  title: string; // its name in the Insert menu
  description: string;
  fields: Field[]; // the editor's form, as in CmsFieldGroup
  component: string; // an .astro file or package specifier that renders it at build
  email?: string; // the same for its email and feed version; without one, the plain fallback
  clientJs?: { entry: string; maxBytes: number }; // only on pages that hold this kind; gzipped
}

export interface CmsFieldGroup {
  target: 'settings' | 'posts' | 'pages'; // 'settings' fields live under the module's key in features.json
  fields: Field[];
}

/** Typed loosely here; @shinuchi/worker gives the full signature with its Env. */
export type WorkerHandler = (request: Request, env: never, ctx: never) => Promise<Response>;

export interface ImageRef {
  src: string; // the 960 px variant, or the largest made
  srcset: string; // every width made
  width: number;
  height: number;
  alt: string;
}

export interface AuthorRef {
  key: string;
  name: string;
  url: string;
  avatar?: ImageRef;
  bio?: string;
  links: { label: string; url: string }[];
  /** CP-0011, optional as a minor version may add: the author's banner. */
  banner?: ImageRef;
  /** CP-0011: false hides the photo, or the initials shown without one. Left out means true. */
  showPhoto?: boolean;
  /** CP-0011: false hides the banner, or the band shown without one. Left out means true. */
  showBanner?: boolean;
}

export interface TagRef {
  slug: string;
  url: string;
  /** The tag's display name from its entry (CP-0009); without one, the slug. Optional, as a minor version may add. */
  title?: string;
}

export interface PostSummary {
  id: string;
  url: string;
  title: string;
  subtitle?: string;
  description: string;
  date: Date;
  updated?: Date;
  authors: AuthorRef[];
  tags: TagRef[];
  cover?: ImageRef;
  readingMinutes: number;
  visibility: 'public' | 'unlisted';
}

export interface NavItem {
  label: string;
  url: string;
  current: boolean;
}
