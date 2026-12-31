// CP-0007, phase 2: details, button, menu, gallery and stepper. Each fence is read once into typed
// values, then drawn as Markdown nodes, so links, images, email and feeds take core's usual paths
// and need no raw HTML. Browser-safe: the editor and the preview worker use it too.
import type { Root, RootContent } from 'mdast';
import { parse } from 'yaml';

export const PHASE_TWO_KINDS = ['details', 'button', 'menu', 'gallery', 'stepper'] as const;
export type PhaseTwoKind = (typeof PHASE_TWO_KINDS)[number];

export interface DetailsBlock {
  kind: 'details';
  items: { title: string; body: string }[];
}
export interface ButtonBlock {
  kind: 'button';
  label: string;
  href: string;
}
export interface MenuItem {
  name: string;
  description: string;
  price: string;
  tags: string[];
}
export interface MenuBlock {
  kind: 'menu';
  sections: { title: string; items: MenuItem[] }[];
  /** Every tag once, in the order it is first used; a tag's filter is its place here. */
  tags: string[];
}
export interface Picture {
  image: string;
  alt: string;
  caption: string;
}
export interface GalleryBlock {
  kind: 'gallery';
  images: Picture[];
}
export interface StepperBlock {
  kind: 'stepper';
  title: string;
  steps: Picture[];
}
export type PhaseTwoBlock = DetailsBlock | ButtonBlock | MenuBlock | GalleryBlock | StepperBlock;

/** Limits chosen for 1.1 (CP-0007 phase 2, build log). */
export const LIMITS = {
  details: 50,
  menuSections: 20,
  menuItems: 200,
  menuTags: 12,
  gallery: 30,
  steps: 20,
} as const;

export const isPhaseTwoKind = (meta: string | null | undefined): meta is PhaseTwoKind =>
  (PHASE_TWO_KINDS as readonly string[]).includes(meta ?? '');

export const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/**
 * The fence's settings. The failsafe schema reads every value as text, so a price of 4.50 stays
 * "4.50" and a title of no stays "no"; aliases are refused and a repeated key fails. Empty
 * settings read as none
 * (https://eemeli.org/yaml/#schema-options).
 */
export function blockSettings(source: string): Record<string, unknown> | null {
  // A fence with no settings, such as a contents list at its default depth.
  if (source.trim() === '') return {};
  try {
    const value: unknown = parse(source, {
      schema: 'failsafe',
      maxAliasCount: 0,
      uniqueKeys: true,
      logLevel: 'error',
    });
    return isRecord(value) ? value : null;
  } catch {
    return null;
  }
}

/** Whether the text holds a C0 control character or DEL; tabs and line breaks only if not allowed. */
function hasControl(text: string, breaks: boolean): boolean {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code === 0x7f) return true;
    if (code < 0x20 && !(breaks && (code === 0x09 || code === 0x0a || code === 0x0d))) return true;
  }
  return false;
}

/** One line of text: whitespace runs become one space. Null when missing, too long or not text. */
export function line(value: unknown, max: number, required: boolean): string | null {
  if (value === undefined || value === null) return required ? null : '';
  if (typeof value !== 'string' || hasControl(value, true)) return null;
  const text = value.replace(/\s+/g, ' ').trim();
  if (required && text === '') return null;
  return text.length > max ? null : text;
}

/** Markdown text, kept as written apart from surrounding blank lines. */
function markdown(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || hasControl(value, true)) return null;
  const text = value.replace(/^\s*\n|\s+$/g, '');
  return text.trim() === '' || text.length > max ? null : text;
}

export const list = (value: unknown, min: number, max: number): unknown[] | null =>
  Array.isArray(value) && value.length >= min && value.length <= max ? value : null;

/**
 * A button's link, under the rules a post's own links follow in a block: a path on the site, a
 * same-page anchor, or an http, https, mailto or tel address. Null for anything else, including
 * whitespace or control characters inside the address and protocol-relative `//` links.
 */
export function safeHref(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const href = value.trim();
  if (href === '' || href.length > 2000 || /\s/.test(href) || hasControl(href, false)) return null;
  if (href.startsWith('//')) return null;
  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(href);
  if (scheme === null) return href;
  const name = (scheme[1] ?? '').toLowerCase();
  if (name === 'http' || name === 'https') {
    try {
      return new URL(href).host === '' ? null : href;
    } catch {
      return null;
    }
  }
  if (name === 'mailto' || name === 'tel') return href.length > name.length + 1 ? href : null;
  return null;
}

/** An image's address as written, like a Markdown image's: only its ends are trimmed. */
export function path(value: unknown): string | null {
  if (typeof value !== 'string' || hasControl(value, false)) return null;
  const text = value.trim();
  return text === '' || text.length > 500 ? null : text;
}

function picture(value: unknown, captionRequired: boolean): Picture | null {
  if (!isRecord(value)) return null;
  const image = path(value.image);
  const alt = line(value.alt, 300, true);
  const caption = line(value.caption, 300, captionRequired);
  if (image === null || alt === null || caption === null) return null;
  return { image, alt, caption };
}

export function readBlock(kind: PhaseTwoKind, source: string): PhaseTwoBlock | null {
  const raw = blockSettings(source);
  if (raw === null) return null;
  switch (kind) {
    case 'details': {
      const rows = list(raw.items, 1, LIMITS.details);
      if (rows === null) return null;
      const items: DetailsBlock['items'] = [];
      for (const row of rows) {
        if (!isRecord(row)) return null;
        const title = line(row.title, 200, true);
        const body = markdown(row.body, 5000);
        if (title === null || body === null) return null;
        items.push({ title, body });
      }
      return { kind, items };
    }
    case 'button': {
      const label = line(raw.label, 80, true);
      const href = safeHref(raw.href);
      return label === null || href === null ? null : { kind, label, href };
    }
    case 'menu': {
      const rows = list(raw.sections, 1, LIMITS.menuSections);
      if (rows === null) return null;
      const sections: MenuBlock['sections'] = [];
      const tags: string[] = [];
      let count = 0;
      for (const row of rows) {
        if (!isRecord(row)) return null;
        const title = line(row.title, 120, false);
        const entries = list(row.items, 1, LIMITS.menuItems);
        if (title === null || entries === null) return null;
        const items: MenuItem[] = [];
        for (const entry of entries) {
          if (!isRecord(entry)) return null;
          const name = line(entry.name, 120, true);
          const description = line(entry.description, 500, false);
          const price = line(entry.price, 40, false);
          const written =
            entry.tags === undefined || entry.tags === null || entry.tags === '' ? [] : entry.tags;
          if (name === null || description === null || price === null || !Array.isArray(written))
            return null;
          const own: string[] = [];
          for (const tag of written) {
            const text = line(tag, 30, true);
            if (text === null) return null;
            if (!own.includes(text)) own.push(text);
            if (!tags.includes(text)) tags.push(text);
          }
          items.push({ name, description, price, tags: own });
        }
        count += items.length;
        sections.push({ title, items });
      }
      if (count > LIMITS.menuItems || tags.length > LIMITS.menuTags) return null;
      return { kind, sections, tags };
    }
    case 'gallery': {
      const rows = list(raw.images, 1, LIMITS.gallery);
      if (rows === null) return null;
      const images = rows.map((row) => picture(row, false));
      return images.every((p) => p !== null) ? { kind, images } : null;
    }
    case 'stepper': {
      const title = line(raw.title, 120, false);
      const rows = list(raw.steps, 1, LIMITS.steps);
      if (title === null || rows === null) return null;
      const steps = rows.map((row) => picture(row, true));
      return steps.every((p) => p !== null) ? { kind, title, steps } : null;
    }
  }
}

/** What a reader sees in place of a block whose settings don't read, and the writer's warning. */
export const UNAVAILABLE: Record<PhaseTwoKind, { notice: string; warning: string }> = {
  details: {
    notice: 'This details block is unavailable.',
    warning: `This details block could not be drawn. Give it 1 to ${String(LIMITS.details)} items, each with a title and some text.`,
  },
  button: {
    notice: 'This button is unavailable.',
    warning:
      'This button could not be drawn. Give it a label, and a link to a page on your site or to a web, email or phone address.',
  },
  menu: {
    notice: 'This menu is unavailable.',
    warning: `This menu could not be drawn. Give it 1 to ${String(LIMITS.menuSections)} sections and up to ${String(LIMITS.menuItems)} items, each with a name, and use at most ${String(LIMITS.menuTags)} different tags.`,
  },
  gallery: {
    notice: 'This gallery is unavailable.',
    warning: `This gallery could not be drawn. Give it 1 to ${String(LIMITS.gallery)} images, each with a description.`,
  },
  stepper: {
    notice: 'These steps are unavailable.',
    warning: `These steps could not be drawn. Give them 1 to ${String(LIMITS.steps)} steps, each with an image, a description and a caption.`,
  },
};

// ---- Drawing ----

export type Channel = 'web' | 'feed' | 'email';
export type Props = Record<string, string | number | boolean | string[]>;
export type Node = RootContent;

/** A Markdown node that becomes the element `tag` (mdast-util-to-hast's hName and hProperties). */
export const el = (tag: string, props: Props, children: Node[] = []): Node =>
  ({
    type: 'shellBlockPart',
    data: { hName: tag, hProperties: props },
    children,
  }) as unknown as Node;
export const text = (value: string): Node => ({ type: 'text', value });
export const strong = (value: string): Node => ({
  type: 'strong',
  children: [{ type: 'text', value }],
});
export const paragraph = (...children: Node[]): Node =>
  ({ type: 'paragraph', children }) as unknown as Node;
export const link = (url: string, label: string, props?: Props): Node =>
  ({
    type: 'link',
    url,
    children: [{ type: 'text', value: label }],
    ...(props ? { data: { hProperties: props } } : {}),
  }) as unknown as Node;

/** The same placeholders remarkImages makes, so the build and preview resolve the file. */
export const image = (p: Picture, line: number | null): Node =>
  ({
    type: 'shellImage',
    data: { hName: 'shell-img', hProperties: { src: p.image, alt: p.alt, dataLine: line } },
  }) as unknown as Node;
export const figure = (p: Picture, line: number | null): Node =>
  ({
    type: 'shellFigure',
    data: {
      hName: 'shell-figure',
      hProperties: {
        src: p.image,
        alt: p.alt,
        ...(p.caption === '' ? {} : { dataCaption: p.caption }),
        dataLine: line,
      },
    },
  }) as unknown as Node;
export const webFigure = (p: Picture, line: number | null): Node =>
  el('figure', {}, [
    image(p, line),
    ...(p.caption === '' ? [] : [el('figcaption', {}, [text(p.caption)])]),
  ]);

/** Each kind's stable hook (CP-0005), written out so the stable-class check can find it. */
const HOOK: Record<PhaseTwoKind, string> = {
  details: 'shell-block-details',
  button: 'shell-block-button',
  menu: 'shell-block-menu',
  gallery: 'shell-block-gallery',
  stepper: 'shell-block-stepper',
};

const outer = (kind: PhaseTwoKind, tag: string, props: Props, children: Node[]): Node =>
  el(tag, { ...props, className: ['shell-block', HOOK[kind]] }, children);

export interface DrawContext {
  channel: Channel;
  enabled: boolean;
  line: number | null;
  /** The details' answers, parsed as Markdown by the page's own processor. */
  fragment: (markdown: string) => Node[];
  /** A number for this stepper, unique within the post, for its radio names and ids. */
  stepperNumber: () => number;
}

/**
 * The nodes that stand in for the fence. On the web, one element with the block's classes; in
 * email and feeds, ordinary Markdown nodes that read well with no styles and no controls.
 */
export function drawBlock(block: PhaseTwoBlock, context: DrawContext): Node[] {
  const { channel, enabled, line } = context;
  const web = channel === 'web';
  switch (block.kind) {
    case 'details': {
      if (!web) {
        return block.items.flatMap((item) => [
          paragraph(strong(item.title)),
          ...context.fragment(item.body),
        ]);
      }
      const items = block.items.map((item) =>
        enabled
          ? el('details', {}, [
              el('summary', {}, [text(item.title)]),
              el('div', { className: ['shell-details-body'] }, context.fragment(item.body)),
            ])
          : el('div', { className: ['shell-details-item'] }, [
              paragraph(strong(item.title)),
              ...context.fragment(item.body),
            ]),
      );
      return [outer('details', 'div', {}, items)];
    }
    case 'button': {
      if (channel === 'email') {
        return [
          el('shell-button', { href: block.href, label: block.label }, [
            link(block.href, block.label),
          ]),
        ];
      }
      if (!web) return [paragraph(link(block.href, block.label))];
      const anchor = link(
        block.href,
        block.label,
        enabled ? { className: ['shell-button'] } : undefined,
      );
      return [outer('button', 'p', {}, [anchor])];
    }
    case 'menu': {
      if (!web) {
        return block.sections.flatMap((section) => [
          ...(section.title === '' ? [] : [paragraph(strong(section.title))]),
          {
            type: 'list',
            ordered: false,
            spread: false,
            children: section.items.map((item) => ({
              type: 'listItem',
              spread: false,
              children: [
                paragraph(
                  strong(item.name),
                  ...(item.price === '' ? [] : [text(' — ' + item.price)]),
                  ...(item.tags.length === 0 ? [] : [text(' (' + item.tags.join(', ') + ')')]),
                  ...(item.description === ''
                    ? []
                    : [{ type: 'break' } as Node, text(item.description)]),
                ),
              ],
            })),
          } as unknown as Node,
        ]);
      }
      const filter =
        enabled && block.tags.length > 0
          ? [
              el('fieldset', { className: ['shell-menu-filter'] }, [
                el('legend', {}, [text('Show only items tagged')]),
                ...block.tags.map((tag, i) =>
                  el('label', {}, [
                    el('input', { type: 'checkbox', className: ['shell-menu-f' + String(i + 1)] }),
                    text(' ' + tag),
                  ]),
                ),
              ]),
            ]
          : [];
      const sections = block.sections.flatMap((section) => [
        ...(section.title === ''
          ? []
          : [{ type: 'heading', depth: 3, children: [text(section.title)] } as unknown as Node]),
        el(
          'ul',
          { className: ['shell-menu-items'] },
          section.items.map((item) =>
            el(
              'li',
              {
                className: [
                  'shell-menu-item',
                  ...item.tags.map((tag) => 'shell-menu-t' + String(block.tags.indexOf(tag) + 1)),
                ],
              },
              [
                el('p', { className: ['shell-menu-line'] }, [
                  el('span', { className: ['shell-menu-name'] }, [text(item.name)]),
                  ...(item.price === ''
                    ? []
                    : [
                        text(' '),
                        el('span', { className: ['shell-menu-price'] }, [text(item.price)]),
                      ]),
                ]),
                ...(item.description === ''
                  ? []
                  : [el('p', { className: ['shell-menu-description'] }, [text(item.description)])]),
                ...(item.tags.length === 0
                  ? []
                  : [el('p', { className: ['shell-menu-tags'] }, [text(item.tags.join(' · '))])]),
              ],
            ),
          ),
        ),
      ]);
      return [outer('menu', 'div', {}, [...filter, ...sections])];
    }
    case 'gallery': {
      if (!web) return block.images.map((p) => figure(p, line));
      if (!enabled)
        return [
          outer(
            'gallery',
            'div',
            {},
            block.images.map((p) => webFigure(p, line)),
          ),
        ];
      const several = block.images.length > 1;
      const items = el(
        'ul',
        { className: ['shell-gallery-list'] },
        block.images.map((p) => el('li', {}, [webFigure(p, line)])),
      );
      return [
        outer(
          'gallery',
          'div',
          several ? { role: 'region', ariaLabel: 'Gallery', tabIndex: 0 } : {},
          [items],
        ),
      ];
    }
    case 'stepper': {
      const title = block.title === '' ? [] : [paragraph(strong(block.title))];
      if (!web) {
        return [
          ...title,
          {
            type: 'list',
            ordered: true,
            start: 1,
            spread: false,
            children: block.steps.map((p) => ({
              type: 'listItem',
              spread: false,
              children: [figure(p, line)],
            })),
          } as unknown as Node,
        ];
      }
      const count = block.steps.length;
      if (!enabled || count === 1) {
        return [
          outer('stepper', 'div', {}, [
            ...title,
            el(
              'ol',
              { className: ['shell-stepper-steps'] },
              block.steps.map((p) => el('li', {}, [webFigure(p, line)])),
            ),
          ]),
        ];
      }
      const name = 'shell-stepper-' + String(context.stepperNumber());
      const id = (n: number) => name + '-' + String(n);
      const radios = block.steps.map((_, i) =>
        el('input', {
          type: 'radio',
          name,
          id: id(i + 1),
          className: ['shell-stepper-radio'],
          ariaLabel: `Step ${String(i + 1)} of ${String(count)}`,
          ...(i === 0 ? { checked: true } : {}),
        }),
      );
      const steps = block.steps.map((p, i) =>
        el('li', { className: ['shell-stepper-step'] }, [
          webFigure(p, line),
          el('p', { className: ['shell-stepper-nav'] }, [
            ...(i > 0
              ? [
                  el('label', { htmlFor: id(i), className: ['shell-stepper-previous'] }, [
                    text('Previous'),
                  ]),
                ]
              : []),
            ...(i < count - 1
              ? [
                  el('label', { htmlFor: id(i + 2), className: ['shell-stepper-next'] }, [
                    text('Next'),
                  ]),
                ]
              : []),
          ]),
        ]),
      );
      return [
        outer('stepper', 'div', { role: 'group', ariaLabel: block.title || 'Steps' }, [
          ...title,
          ...radios,
          el('ol', { className: ['shell-stepper-steps'] }, steps),
        ]),
      ];
    }
  }
}

/** Every node of a parsed fragment takes the fence's position, so warnings name the fence. */
export function placeFragment(tree: Root, position: Root['position']): Node[] {
  const stack: unknown[] = [...tree.children];
  while (stack.length > 0) {
    const node = stack.pop() as { position?: unknown; children?: unknown[] };
    if (position) node.position = position;
    else delete node.position;
    if (Array.isArray(node.children)) stack.push(...node.children);
  }
  return tree.children;
}
