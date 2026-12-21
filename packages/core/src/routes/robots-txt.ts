// /robots.txt (Build tab, Feeds, sitemap, robots.txt and page metadata), with the content signals.
import { robotsTxt } from '@shinuchi/core/internal';

export function GET(): Response {
  return new Response(robotsTxt(), { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
