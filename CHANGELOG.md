# Changelog

Changes to the `@shinuchi/*` packages and the template, newest first. The four packages share one
version. Within 1.x, the content format, the settings, the URLs and the Worker's API don't change,
so an upgrade never needs edits to your posts or settings.

## 1.0.0-rc.1

The first release candidate of 1.0, published for the field tests. It isn't meant for real sites
yet.

- **Website.** Home, post, page, archive, tag, author, subscribe, privacy and 404 pages, built
  ahead of time and served free from Cloudflare, in light and dark themes, with no JavaScript.
- **Writing.** Sveltia CMS at `/admin`, with GitHub sign-in through your own Worker: drafts,
  scheduling, images resized on upload, math, a preview beside the form, and Custom CSS.
- **Newsletter.** A subscribe form that works without JavaScript, double opt-in, send on publish,
  test sends, a welcome email, one-click unsubscribe, and subscriber export, import and erasure,
  through Resend or Kit.
- **Feeds and search engines.** A full-text RSS feed, a sitemap, social cards drawn at build, and
  structured data.
- **Setup and upkeep.** A Deploy to Cloudflare button, an importer for Substack exports, and
  `shinuchi doctor`, `check`, `eject` and `migrate`.
