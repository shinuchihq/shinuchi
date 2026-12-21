// Body images in the build (Build tab, Body rendering, step 1): an image under /media/ takes the
// variants and size the media index gives it, as the logo and the feed do.
import { describe, expect, it, vi } from 'vitest';

vi.mock('virtual:shell/media', () => ({
  media: {
    '/media/photo.png': { hash: '0123456789abcdef', width: 2000, height: 1000, raster: true },
    '/media/mark.svg': { hash: 'fedcba9876543210', width: 64, height: 64, raster: false },
  },
}));
vi.mock('virtual:shell/post-images', () => ({ images: {} }));
vi.mock('astro:assets', () => ({ getImage: vi.fn() }));

const { resolveBodyImages } = await import('../src/images/variants.js');

const SIZES = '(min-width: 50rem) 45rem, calc(100vw - 2rem)';
const inline = (src: string) =>
  `<p>A <shell-img src="${src}" alt="Photo" data-line="1"></shell-img> here.</p>`;

describe('a /media/ image in a body', () => {
  it('in a post gets its variants, width and height', async () => {
    const { html } = await resolveBodyImages(inline('/media/photo.png'), 'why-i-left', SIZES);
    const v = (w: number) => `/_astro/media/0123456789abcdef-${String(w)}.webp`;
    expect(html).toContain(`src="${v(960)}"`);
    expect(html).toContain(
      `srcset="${v(192)} 192w, ${v(480)} 480w, ${v(960)} 960w, ${v(1440)} 1440w"`,
    );
    expect(html).toContain('width="1440" height="720"');
  });

  it('in a page gets them too, since pages keep their images under /media/', async () => {
    const { html } = await resolveBodyImages(inline('/media/photo.png'), null, SIZES);
    expect(html).toContain('width="1440" height="720"');
  });

  it('as SVG keeps its file and takes its size', async () => {
    const { html } = await resolveBodyImages(inline('/media/mark.svg'), null, SIZES);
    expect(html).toContain('src="/media/mark.svg"');
    expect(html).not.toContain('srcset=');
    expect(html).toContain('width="64" height="64"');
  });

  it('that the index lacks is served as uploaded, without a size', async () => {
    const { html } = await resolveBodyImages(inline('/media/missing.png'), null, SIZES);
    expect(html).toContain('src="/media/missing.png"');
    expect(html).not.toContain('width=');
  });
});
