// /robots.txt (Build tab, Feeds, sitemap, robots.txt and page metadata). contentSignals.search,
// .aiInput and .aiTrain become search, ai-input and ai-train, in that order; omit leaves a pair out,
// and with all three omitted the Content-Signal line is left out.
type Signal = 'yes' | 'no' | 'omit';

export function robotsText(
  signals: { search: Signal; aiInput: Signal; aiTrain: Signal },
  sitemapUrl: string,
): string {
  const pairs = (
    [
      ['search', signals.search],
      ['ai-input', signals.aiInput],
      ['ai-train', signals.aiTrain],
    ] as const
  ).filter(([, value]) => value !== 'omit');
  return [
    'User-agent: *',
    ...(pairs.length > 0
      ? [`Content-Signal: ${pairs.map(([k, v]) => `${k}=${v}`).join(', ')}`]
      : []),
    'Allow: /',
    'Disallow: /_shell/',
    'Disallow: /admin/',
    'Disallow: /api/',
    'Disallow: /oauth/',
    '',
    `Sitemap: ${sitemapUrl}`,
    '',
  ].join('\n');
}
