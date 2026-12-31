// CP-0007, phase 2: details, button, menu, gallery and stepper, in posts, preview, email and feeds.
import { describe, expect, it } from 'vitest';
import { blockComponents } from '../src/cms/browser/block-components.js';
import { previewMarkdown } from '../src/cms/preview/markdown.js';
import { emailBody } from '../src/email/html.js';
import { LIMITS, readBlock, safeHref } from '../src/markdown/block-kinds.js';
import { feedHtml } from '../src/markdown/feed.js';

const fence = (kind: string, yaml: string) => '```block ' + kind + '\n' + yaml + '\n```';
const render = async (markdown: string, enabled = true) =>
  (await previewMarkdown({ math: false, frameOrigins: [], blocks: { enabled } }))(markdown);
const colors = { text: '#111', muted: '#555', accent: '#a00', border: '#ccc', background: '#fff' };
const email = (markdown: string) =>
  emailBody(markdown, {
    math: false,
    postUrl: 'https://example.com/post/',
    colors,
    images: {
      './lake.jpg': { url: 'https://example.com/_astro/email/lake.jpg', width: 1200, height: 800 },
    },
    embeds: {},
  });
const feed = (markdown: string) =>
  feedHtml(markdown, { math: false, postUrl: 'https://example.com/post/', images: {} });

const DETAILS = fence(
  'details',
  'items:\n  - title: Can I bring a friend?\n    body: "Yes, **one** friend. [Directions](/visit/)"\n  - title: Is it free?\n    body: Yes.',
);
const BUTTON = fence('button', 'label: Book a table\nhref: /visit/#book');
const MENU = fence(
  'menu',
  [
    'sections:',
    '  - title: Lunch',
    '    items:',
    '      - { name: Soup, description: Lentil, price: "£4", tags: [vegan, seasonal] }',
    '      - { name: Toast, description: Rye, price: 4.50, tags: [vegan] }',
    '      - { name: Pie, description: Apple, price: "£5", tags: [] }',
  ].join('\n'),
);
const GALLERY = fence(
  'gallery',
  'images:\n  - { image: ./lake.jpg, alt: Lake at dawn, caption: Day one }\n  - { image: ./hill top.jpg, alt: A hill }',
);
const STEPPER = fence(
  'stepper',
  'title: Frying an egg\nsteps:\n  - { image: ./one.png, alt: An empty pan, caption: Warm the pan }\n  - { image: ./two.png, alt: Oil in the pan, caption: Add oil }\n  - { image: ./three.png, alt: An egg, caption: Crack the egg }',
);

describe('details', () => {
  it('opens and closes each section natively, with the Markdown inside kept', async () => {
    const { html, warnings } = await render(DETAILS);
    expect(warnings).toEqual([]);
    expect(html).toContain('class="shell-block shell-block-details"');
    expect(html.match(/<details>/g)).toHaveLength(2);
    expect(html).toContain('<summary>Can I bring a friend?</summary>');
    expect(html).toContain('Yes, <strong>one</strong> friend. <a href="/visit/">Directions</a>');
    expect(html).not.toMatch(/<script|<details open/);
  });

  it('shows every answer when Post blocks are off', async () => {
    const { html } = await render(DETAILS, false);
    expect(html).not.toContain('<details');
    expect(html).toContain('<strong>Is it free?</strong>');
    expect(html).toContain('<p>Yes.</p>');
  });

  it('keeps a fence inside an answer as code: blocks do not nest', async () => {
    const nested = fence(
      'details',
      'items:\n  - title: Inner\n    body: |-\n      ```block button\n      label: Go\n      href: /\n      ```',
    );
    const { html } = await render(nested);
    expect(html).not.toContain('shell-block-button');
    expect(html).toContain('<pre');
  });

  it('turns an empty answer into a notice and a warning, and the post goes on', async () => {
    const broken =
      'Before.\n\n' + fence('details', 'items:\n  - title: Empty\n    body: ""') + '\n\nAfter.';
    const { html, warnings } = await render(broken);
    expect(html).toContain('<p>This details block is unavailable.</p>');
    expect(html).toContain('<p>After.</p>');
    expect(warnings).toEqual([expect.stringContaining('This details block could not be drawn')]);
  });
});

describe('button', () => {
  it('is a link with the label as its name, styled as the site button', async () => {
    const { html } = await render(BUTTON);
    expect(html).toContain(
      '<p class="shell-block shell-block-button"><a href="/visit/#book" class="shell-button">Book a table</a></p>',
    );
    expect(html).not.toMatch(/<form|<button/);
    const off = await render(BUTTON, false);
    expect(off.html).toContain('<a href="/visit/#book">Book a table</a>');
    expect(off.html).not.toContain('class="shell-button"');
  });

  it.each([
    ['/visit/', '/visit/'],
    ['#book', '#book'],
    ['./menu/', './menu/'],
    ['menu/', 'menu/'],
    ['https://tickets.example.com/a?b=c', 'https://tickets.example.com/a?b=c'],
    ['  http://example.com  ', 'http://example.com'],
    ['mailto:hello@example.com', 'mailto:hello@example.com'],
    ['tel:+441234567890', 'tel:+441234567890'],
  ])('accepts %j', (href, expected) => {
    expect(safeHref(href)).toBe(expected);
  });

  it.each([
    'javascript:alert(1)',
    'JaVaScRiPt:alert(1)',
    'data:text/html,hi',
    'vbscript:x',
    'file:///etc/passwd',
    '//evil.example.com',
    'https://',
    'mailto:',
    '/a b',
    '/a\tb',
    '/a\u0000',
    '',
    '   ',
  ])('refuses %j', (href) => {
    expect(safeHref(href)).toBeNull();
  });

  it('shows a notice instead of an unsafe link', async () => {
    const { html, warnings } = await render(
      fence('button', 'label: Go\nhref: javascript:alert(1)'),
    );
    expect(html).not.toMatch(/javascript|<a /);
    expect(html).toContain('This button is unavailable.');
    expect(warnings).toHaveLength(1);
  });
});

describe('menu', () => {
  it('keeps prices as written and gives each tag one filter, in first-use order', async () => {
    const block = readBlock('menu', MENU.split('\n').slice(1, -1).join('\n'));
    expect(block).toMatchObject({ kind: 'menu', tags: ['vegan', 'seasonal'] });
    const { html, warnings } = await render(MENU);
    expect(warnings).toEqual([]);
    expect(html).toContain('<legend>Show only items tagged</legend>');
    expect(html.match(/type="checkbox"/g)).toHaveLength(2);
    expect(html).toContain('<input type="checkbox" class="shell-menu-f1"> vegan');
    expect(html).toContain('<input type="checkbox" class="shell-menu-f2"> seasonal');
    expect(html).not.toContain('aria-label="Not done"');
    expect(html).toContain('class="shell-menu-item shell-menu-t1 shell-menu-t2"');
    expect(html).toContain('<span class="shell-menu-price">4.50</span>');
    expect(html).toContain('<h3 id="lunch">Lunch</h3>');
    // Pie has no tags, so no filter class.
    expect(html).toMatch(
      /<li class="shell-menu-item"><p class="shell-menu-line"><span class="shell-menu-name">Pie/,
    );
  });

  it('shows every item and no filters when Post blocks are off', async () => {
    const { html } = await render(MENU, false);
    expect(html).not.toContain('<fieldset');
    expect(html).toContain('vegan · seasonal');
    expect(html.match(/shell-menu-name/g)).toHaveLength(3);
  });

  it('gives a menu without tags no filters', async () => {
    const { html } = await render(fence('menu', 'sections:\n  - items:\n      - name: Tea'));
    expect(html).not.toContain('<fieldset');
    expect(html).not.toContain('<h3');
  });

  it(`allows ${String(LIMITS.menuTags)} different tags and refuses one more`, () => {
    const items = (n: number) =>
      Array.from(
        { length: n },
        (_, i) => `      - { name: Item ${String(i)}, tags: [t${String(i)}] }`,
      ).join('\n');
    const menu = (n: number) => `sections:\n  - items:\n${items(n)}`;
    expect(readBlock('menu', menu(LIMITS.menuTags))).not.toBeNull();
    expect(readBlock('menu', menu(LIMITS.menuTags + 1))).toBeNull();
  });
});

describe('gallery', () => {
  it('scrolls through local images with their captions and resolves them like body images', async () => {
    const { html } = await render(GALLERY);
    expect(html).toContain('role="region" aria-label="Gallery" tabindex="0"');
    expect(html).toContain(
      '<shell-img src="./lake.jpg" alt="Lake at dawn" data-line="1"></shell-img><figcaption>Day one</figcaption>',
    );
    expect(html).toContain(
      '<shell-img src="./hill top.jpg" alt="A hill" data-line="1"></shell-img></figure>',
    );
  });

  it('needs no scrolling for one image, and stacks every image when Post blocks are off', async () => {
    const one = await render(fence('gallery', 'images:\n  - { image: ./lake.jpg, alt: Lake }'));
    expect(one.html).not.toContain('role="region"');
    const off = await render(GALLERY, false);
    expect(off.html).not.toContain('shell-gallery-list');
    expect(off.html.match(/<figure>/g)).toHaveLength(2);
  });

  it('refuses an image without a description', () => {
    expect(readBlock('gallery', 'images:\n  - { image: ./lake.jpg }')).toBeNull();
    expect(readBlock('gallery', 'images:\n  - { image: ./lake.jpg, alt: "  " }')).toBeNull();
  });
});

describe('stepper', () => {
  it('shows one step at a time with radio buttons, and labels only for steps that exist', async () => {
    const { html } = await render(STEPPER);
    expect(html).toContain('role="group" aria-label="Frying an egg"');
    expect(html.match(/type="radio"/g)).toHaveLength(3);
    expect(html.match(/ checked/g)).toHaveLength(1);
    expect(html).toContain(
      'id="shell-stepper-1-1" class="shell-stepper-radio" aria-label="Step 1 of 3" checked',
    );
    const labels = [
      ...html.matchAll(/<label for="([^"]+)" class="shell-stepper-(\w+)">(\w+)<\/label>/g),
    ].map((m) => [m[1], m[2], m[3]]);
    expect(labels).toEqual([
      ['shell-stepper-1-2', 'next', 'Next'],
      ['shell-stepper-1-1', 'previous', 'Previous'],
      ['shell-stepper-1-3', 'next', 'Next'],
      ['shell-stepper-1-2', 'previous', 'Previous'],
    ]);
  });

  it('gives two steppers in one post their own names, so neither controls the other', async () => {
    const { html } = await render(STEPPER + '\n\n' + STEPPER);
    const ids = [...html.matchAll(/ id="(shell-stepper-[^"]+)"/g)].map((m) => m[1]);
    expect(new Set(ids).size).toBe(6);
    expect(html).toContain('name="shell-stepper-2"');
    const second = html.slice(html.indexOf('name="shell-stepper-2"'));
    expect(second).not.toContain('for="shell-stepper-1-');
  });

  it('needs no controls for one step, and lists every step in order when Post blocks are off', async () => {
    const one = await render(
      fence('stepper', 'steps:\n  - { image: ./one.png, alt: A pan, caption: Warm it }'),
    );
    expect(one.html).not.toContain('type="radio"');
    expect(one.html).not.toContain('role="group"');
    const off = await render(STEPPER, false);
    expect(off.html).not.toMatch(/type="radio"|<label/);
    expect(off.html.match(/<li>/g)).toHaveLength(3);
  });

  it('refuses a step without a caption', () => {
    expect(readBlock('stepper', 'steps:\n  - { image: ./one.png, alt: A pan }')).toBeNull();
  });
});

describe('settings', () => {
  it.each([
    ['a repeated key', 'button', 'label: A\nlabel: B\nhref: /'],
    ['an alias', 'button', 'label: &a Go\nhref: *a'],
    ['a list where a map belongs', 'button', '- label: Go'],
    ['a map where text belongs', 'button', 'label: { a: b }\nhref: /'],
    ['text where a list belongs', 'details', 'items: one'],
    ['a control character', 'button', 'label: "Go\\u0007"\nhref: /'],
    [
      'too many sections',
      'details',
      'items:\n' + '  - { title: T, body: B }\n'.repeat(LIMITS.details + 1),
    ],
    ['nothing at all', 'gallery', ''],
  ] as const)('refuses %s', (_name, kind, yaml) => {
    expect(readBlock(kind, yaml)).toBeNull();
  });

  it('reads every value as text, so yes, no and numbers stay as written', () => {
    expect(readBlock('button', 'label: no\nhref: /')).toEqual({
      kind: 'button',
      label: 'no',
      href: '/',
    });
  });

  it('ignores settings it does not know', () => {
    expect(readBlock('button', 'label: Go\nhref: /\ncolour: red')).toEqual({
      kind: 'button',
      label: 'Go',
      href: '/',
    });
  });
});

describe('email and feeds', () => {
  const all = [DETAILS, BUTTON, MENU, GALLERY, STEPPER].join('\n\n');

  it('show everything, with no controls, as an email', async () => {
    const { html, text } = await email(all);
    expect(html).not.toMatch(/<details|<summary|<input|<label|<fieldset|shell-/);
    expect(html).toContain('<strong>Can I bring a friend?</strong>');
    expect(html).toContain('<a href="https://example.com/visit/" style=');
    expect(html).toMatch(
      /<td style="background-color:#a00[^"]*"><a href="https:\/\/example.com\/visit\/#book" style="color:#fff;[^"]*">Book a table<\/a><\/td>/,
    );
    expect(html).toContain('<strong>Soup</strong> — £4 (vegan, seasonal)<br>');
    expect(html).toContain('src="https://example.com/_astro/email/lake.jpg"');
    expect(html).toContain('<ol');
    expect(text).toContain(
      'Can I bring a friend?\n\nYes, one friend. Directions (https://example.com/visit/)',
    );
    expect(text).toContain('Book a table (https://example.com/visit/#book)');
    expect(text).toContain('- Soup — £4 (vegan, seasonal)\nLentil');
    expect(text).toContain('[Image: Lake at dawn]\nDay one');
    expect(text).toContain('Frying an egg\n\n1. [Image: An empty pan]\nWarm the pan');
  });

  it('show everything, with absolute links and images, in the feed', async () => {
    const html = await feed(all);
    expect(html).not.toMatch(/<details|<input|<label|shell-/);
    expect(html).toContain('<p><a href="https://example.com/visit/#book">Book a table</a></p>');
    expect(html).toContain(
      '<figure><img src="https://example.com/post/lake.jpg" alt="Lake at dawn"><figcaption>Day one</figcaption></figure>',
    );
    expect(html.match(/<li>/g)?.length).toBeGreaterThanOrEqual(6);
  });
});

describe('editor forms', () => {
  const byId = (id: string) => {
    const component = blockComponents.find((c) => c.id === id);
    if (!component) throw new Error(id);
    return component;
  };
  const roundTrip = (id: string, source: string) => {
    const component = byId(id);
    const match = source.match(component.pattern);
    if (!match) throw new Error('no match for ' + id);
    return component.toBlock(component.fromBlock(match));
  };

  it.each([
    [
      'details',
      fence(
        'details',
        'items:\n  - title: Can I bring a friend?\n    body: Yes, **one** friend. [Directions](/visit/)',
      ),
    ],
    ['button', BUTTON],
    [
      'menu',
      fence(
        'menu',
        'sections:\n  - title: Lunch\n    items:\n      - name: Soup\n        description: Lentil\n        price: £4\n        tags:\n          - vegan\n      - name: Toast\n        price: "4.50"',
      ),
    ],
    [
      'gallery',
      fence(
        'gallery',
        'images:\n  - image: ./lake.jpg\n    alt: Lake at dawn\n    caption: Day one',
      ),
    ],
    [
      'stepper',
      fence(
        'stepper',
        'title: Frying an egg\nsteps:\n  - image: ./one.png\n    alt: An empty pan\n    caption: Warm the pan',
      ),
    ],
  ])('keeps a canonical %s fence byte for byte', (id, source) => {
    expect(roundTrip(id, source)).toBe(source);
  });

  it('writes the canonical spelling after an edit, and keeps settings it does not know', () => {
    expect(roundTrip('button', fence('button', 'href: /visit/\nlabel: Visit\ncolour: red'))).toBe(
      fence('button', 'label: Visit\nhref: /visit/\ncolour: red'),
    );
  });

  it('drops empty optional values when the dialog saves', () => {
    const block = byId('menu').toBlock({
      sections: [{ title: '', items: [{ name: 'Tea', description: '', price: '', tags: [] }] }],
    });
    expect(block).toBe(fence('menu', 'sections:\n  - items:\n      - name: Tea'));
  });

  it('leaves a fence it cannot read exactly as written', () => {
    const broken = fence('gallery', 'images: [unclosed');
    expect(roundTrip('gallery', broken)).toBe(broken);
  });
});
