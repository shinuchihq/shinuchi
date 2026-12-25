# Changelog

Changes to the `@shinuchi/*` packages and the template, newest first. The four packages share one
version. Within 1.x, the content format, the settings, the URLs and the Worker's API don't change,
so an upgrade never needs edits to your posts or settings.

## 1.0.0-rc.3

The third release candidate, for the field tests. It isn't meant for real sites yet.

- **What changed.** The editor's **Publish Changes** now works by itself, without a workflow in your
  repository. The Deploy to Cloudflare button leaves workflow files out, so sites made with it could
  only publish each save separately. The template no longer has `publish.yml`.
  - Get started has **Extras**: the site's checks and the Substack import are each added with one
    link, which opens GitHub with the file filled in.
  - A site in a folder of a larger repository can use **Publish Changes** too. It publishes from a
    branch of its own, so other sites in the repository aren't touched.
- **Fixed.**
  - An image's description and title can be filled in without opening Post settings.
  - **Save and Publish** publishes on a site built from the `live` branch.
  - Changes waiting after a deletion or a merged update can be published from the editor's top line.
  - The image picker no longer lists stock photo services that the editor can't reach.
  - Connect GitHub asks you to sign in to GitHub first.
  - `/api/health` reports the real version.
- **Site changes needed.** None. You can delete `.github/workflows/publish.yml` if you have it.
- **Checks run.** The full test suite, the licence scan, the starter site built from the packed
  packages, and on a site made with the Deploy button: publishing from `live`, the checks and a
  Substack import.

## 1.0.0-rc.2

The second release candidate, for the field tests. It isn't meant for real sites yet.

- **What changed.** The editor moves from Sveltia CMS 0.269.0 to 5.8.0, because Sveltia no longer
  sends security fixes to its 0.x versions. The **Image** button now asks for the picture first, then
  inserts it. Posts are saved in the same form as before.
- **Fixed.** The preview no longer says that the site won't update because of an image you have just
  uploaded and not saved yet.
- **Site changes needed.** None. If your site changes the editor's configuration through
  `shell({ cms: { extend } })`, check it for the options
  [Sveltia 5.0 removed](https://github.com/sveltia/sveltia-cms/releases/tag/v5.0.0), such as
  `slug_length`: they are now errors.
- **Checks run.** The full test suite, the licence scan, the starter site built from the packed
  packages, and posts and Custom CSS saved to GitHub through the editor.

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
