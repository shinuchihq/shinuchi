// /sitemap-<n>.xml: at most 45,000 URLs each (Build tab, Feeds, sitemap, robots.txt and page metadata).
import type { GetStaticPaths } from 'astro';
import { sitemapChunks, xmlEscape } from '@shinuchi/core/internal';

export const getStaticPaths = (async () =>
  (await sitemapChunks()).map((urls, n) => ({
    params: { n: String(n) },
    props: { urls },
  }))) satisfies GetStaticPaths;

export function GET({ props }: { props: { urls: { loc: string; lastmod?: string }[] } }): Response {
  const body = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    ...props.urls.map(
      (u) =>
        `  <url><loc>${xmlEscape(u.loc)}</loc>${u.lastmod === undefined ? '' : `<lastmod>${u.lastmod}</lastmod>`}</url>`,
    ),
    '</urlset>',
    '',
  ].join('\n');
  return new Response(body, { headers: { 'Content-Type': 'application/xml' } });
}
