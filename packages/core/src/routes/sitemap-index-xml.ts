// /sitemap-index.xml (Build tab, Feeds, sitemap, robots.txt and page metadata).
import { sitemapChunks, absolute } from '@shinuchi/core/internal';

export async function GET(): Promise<Response> {
  const chunks = await sitemapChunks();
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...chunks.map(
      (_, n) => `  <sitemap><loc>${absolute(`/sitemap-${String(n)}.xml`)}</loc></sitemap>`,
    ),
    '</sitemapindex>',
    '',
  ].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'application/xml' } });
}
