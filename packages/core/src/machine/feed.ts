// /feed.xml (Build tab, Feeds, sitemap, robots.txt and page metadata): RSS 2.0 with the newest 50
// live public posts, full text in content:encoded. lastBuildDate is the newest item's updated, else
// its date, so an unchanged site writes a byte-identical feed.
export interface FeedChannel {
  title: string;
  link: string;
  description: string;
  language: string;
  generator: string;
  self: string;
  /** Only when site.logo is a PNG, JPEG or GIF, as RSS 2.0 requires. */
  image?: { url: string; title: string; link: string };
}

export interface FeedItem {
  id: string;
  title: string;
  link: string;
  /** ISO 8601. */
  pubDate: string;
  /** updated, else date; ISO 8601. */
  modified: string;
  creators: string[];
  categories: string[];
  description: string;
  html: string;
}

export const xmlEscape = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** HTML inside CDATA; a `]]>` in it is split so it can't close the section. */
const cdata = (s: string): string => `<![CDATA[${s.replaceAll(']]>', ']]]]><![CDATA[>')}]]>`;

const rfc822 = (iso: string) => new Date(iso).toUTCString();

export function feedXml(channel: FeedChannel, items: FeedItem[]): string {
  const newest = items.reduce<string | null>(
    (max, item) => (max === null || item.modified > max ? item.modified : max),
    null,
  );
  const tag = (name: string, value: string) => `<${name}>${xmlEscape(value)}</${name}>`;
  const lines = [
    '<?xml version="1.0" encoding="utf-8"?>',
    '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:content="http://purl.org/rss/1.0/modules/content/" xmlns:dc="http://purl.org/dc/elements/1.1/">',
    '  <channel>',
    `    ${tag('title', channel.title)}`,
    `    ${tag('link', channel.link)}`,
    `    ${tag('description', channel.description)}`,
    `    ${tag('language', channel.language)}`,
    ...(newest === null ? [] : [`    ${tag('lastBuildDate', rfc822(newest))}`]),
    `    ${tag('generator', channel.generator)}`,
    `    <atom:link href="${xmlEscape(channel.self)}" rel="self" type="application/rss+xml"/>`,
    ...(channel.image
      ? [
          '    <image>',
          `      ${tag('url', channel.image.url)}`,
          `      ${tag('title', channel.image.title)}`,
          `      ${tag('link', channel.image.link)}`,
          '    </image>',
        ]
      : []),
    ...items.flatMap((item) => [
      '    <item>',
      `      ${tag('title', item.title)}`,
      `      ${tag('link', item.link)}`,
      `      <guid isPermaLink="false">${xmlEscape(item.id)}</guid>`,
      `      ${tag('pubDate', rfc822(item.pubDate))}`,
      ...item.creators.map((name) => `      ${tag('dc:creator', name)}`),
      ...item.categories.map((name) => `      ${tag('category', name)}`),
      `      ${tag('description', item.description)}`,
      `      <content:encoded>${cdata(item.html)}</content:encoded>`,
      '    </item>',
    ]),
    '  </channel>',
    '</rss>',
  ];
  return `${lines.join('\n')}\n`;
}
