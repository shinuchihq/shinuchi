# Changelog

Changes to the `@shinuchi/*` packages and the template, newest first. The four packages share one
version. Within 1.x, the content format, the settings, the URLs and the Worker's API don't change,
so an upgrade never needs edits to your posts or settings.

## 1.2.1

- **Headlines look right in any font you choose.** In a font with only one weight, such as Anton, letters
  ran into each other. They now appear as the font draws them, with a little more room between them. If
  you chose your own headline font for a look, its headlines may be slightly wider.
- **Security updates** to packages used to build and test a site. None of them run on your published
  pages.
- **For developers.** In new sites, the script that runs after each deploy is TypeScript,
  `scripts/ping.ts`. A site you already have keeps its `scripts/ping.mjs`, which works as before.
- **Site changes needed.** None. Merge the update, then press **Publish Changes**.

## 1.2.0

Looks: change the design of your whole site without code. New sites start in Editorial. A site you
already have keeps its design until you choose a look; only the Steps block looks different by itself.

- **Four looks.** Each one arranges the home page, posts, archive, blocks and print in its own way, in
  light and dark.
  - **Literary** is quiet and centred, for stories and poems.
  - **Editorial** has large headlines and cards, like a magazine.
  - **Photographic** puts pictures first, with a column at the side.
  - **Fieldbook** is ruled and labelled, like a notebook.
  - **Original** is the design you have now. Choose it again at any time to get your settings back.
- **A Design screen.** **Design** has its own place in the editor's menu. You see your own pages change
  as you try things, on a laptop, a large screen or a phone, in light or dark.
  - Change any part of a look and save it under a name of your own.
  - **Mix a new look** makes one at random, as often as you like.
  - Pick a font from a list, or type the name of any font on Fontsource or Google Fonts.
  - A colour that's hard to read comes with one that works.
- **Undo what you haven't published.** **Changes**, in the editor's menu, lists everything you've saved
  that isn't on your site yet: posts, pages, pictures, settings and your design. Put any of it back to how
  it is on your site, bring back a post you deleted, or undo it all at once. The line at the top now
  counts the things you changed, not how often you saved them.
- **Covers that fit.** A look arranges the top of a post by the shape of its cover, so a tall photo
  stands beside the title instead of filling the screen. **Opening**, in a post's settings, arranges
  one post differently.
- **Poems and passages with a translation.** Show the original and its translation side by side or one
  above the other.
- **Steps are a numbered sheet.** Every step is on the page, with its number, what to do and its
  picture, so readers can follow along with their hands busy. There is nothing to press. Steps already in
  your posts change to this by themselves.
- **Also in a look.** Footnotes sit beside the paragraph they belong to where there is room, pictures
  with no text between them form a group, and emails and social cards take the look's colours.
- **Still light.** Looks add no JavaScript to your pages, and readers' browsers ask no other site for
  anything.
- **For developers.**
  - Looks are saved under `edition` in `src/settings/design.json`. Without it, pages are built as
    before, except for the Steps block.
  - The Changes page is at `/admin/changes/`. An undo is one commit marked `[skip ci]` on the branch the
    editor saves to, and it never rewrites history.
  - Four new class names and three CSS values are safe to use in custom CSS. The guide, Changing the
    code, lists them.
  - Design is no longer a form in the editor's configuration, so `cms.extend` can't change it.
  - Posts and pages can have `translation`, and posts `composition`. If your site already uses either
    name for something else, rename yours before you update.
- **New sites start with two more posts,** one that shows what a look changes and one with a tall cover
  and a poem beside its translation.
- **Fixed.**
  - **Publish Changes** turns grey the moment you press it, so you can't press it twice.
  - `shinuchi check` no longer reports links that a page only shows inside code.
- **Good to know.** Custom CSS stays on in every look. If you have some, look through the preview before
  you publish.
- **Site changes needed.** None. Merge the update, then press **Publish Changes**.
- **Checks run.** The full test suite, the licence scan, the starter site built from the packed
  packages, posts saved to GitHub through the editor, and the last release candidate on a real site.

## 1.2.0-rc.1

The first release candidate of 1.2: looks, which change the design of your whole site without code. Try
it on a test site first; new sites still start on 1.1.1. Until you choose a look, only the Steps block
looks different on your site.

- **Four looks.** Each one arranges the home page, posts, archive, blocks and print in its own way, in
  light and dark.
  - **Literary** is quiet and centred, for stories and poems.
  - **Editorial** has large headlines and cards, like a magazine.
  - **Photographic** puts pictures first, with a column at the side.
  - **Fieldbook** is ruled and labelled, like a notebook.
  - **Original** is the design you have now. Choose it again at any time to get your settings back.
- **A Design screen.** **Design** has its own place in the editor's menu. You see your own pages change
  as you try things, on a laptop, a large screen or a phone, in light or dark.
  - Change any part of a look and save it under a name of your own.
  - **Mix a new look** makes one at random, as often as you like.
  - Pick a font from a list, or type the name of any font on Fontsource or Google Fonts.
  - A colour that's hard to read comes with one that works.
- **Undo what you haven't published.** **Changes**, in the editor's menu, lists everything you've saved
  that isn't on your site yet: posts, pages, pictures, settings and your design. Put any of it back to how
  it is on your site, bring back a post you deleted, or undo it all at once. The line at the top now
  counts the things you changed, not how often you saved them.
- **Covers that fit.** A look arranges the top of a post by the shape of its cover, so a tall photo
  stands beside the title instead of filling the screen. **Opening**, in a post's settings, arranges
  one post differently.
- **Poems and passages with a translation.** Show the original and its translation side by side or one
  above the other.
- **Steps are a numbered sheet.** Every step is on the page, with its number, what to do and its
  picture, so readers can follow along with their hands busy. There is nothing to press. Steps already in
  your posts change to this by themselves.
- **Also in a look.** Footnotes sit beside the paragraph they belong to where there is room, pictures
  with no text between them form a group, and emails and social cards take the look's colours.
- **Still light.** Looks add no JavaScript to your pages, and readers' browsers ask no other site for
  anything.
- **For developers.**
  - Looks are saved under `edition` in `src/settings/design.json`. Without it, pages are built as
    before, except for the Steps block.
  - The Changes page is at `/admin/changes/`. An undo is one commit marked `[skip ci]` on the branch the
    editor saves to, and it never rewrites history.
  - Four new class names and three CSS values are safe to use in custom CSS. The guide, Changing the
    code, will list them when 1.2.0 is out.
  - Design is no longer a form in the editor's configuration, so `cms.extend` can't change it.
  - Posts and pages can have `translation`, and posts `composition`. If your site already uses either
    name for something else, rename yours before you update.
- **Fixed.**
  - **Publish Changes** turns grey the moment you press it, so you can't press it twice.
  - `shinuchi check` no longer reports links that a page only shows inside code.
- **Good to know.** Custom CSS stays on in every look. If you have some, look through the preview before
  you publish.
- **Site changes needed.** None. To try this version, set the four `@shinuchi/*` packages in
  `package.json` to `1.2.0-rc.1` and run `pnpm install`.
- **Checks run.** The full test suite, the licence scan, the starter site built from the packed
  packages, and posts saved to GitHub through the editor. On a real site: publishing a look, going back
  to Original, and undoing an edit, a new post, a deleted post and a design.

## 1.1.1

- **Formulas in explorers look like maths.** They print with fractions, powers and roots, and wrap on
  a phone. You still type them the same way. A formula too wide to fit can now be scrolled with the
  keyboard, and no longer shows a second scrollbar.
- **Galleries show one picture at a time,** with arrows and a dot for each picture, in browsers that
  can draw them, such as Chrome and Edge. Elsewhere they work as before. They still need no JavaScript.
- **New sites start with a better second post.** "What can a post do?" crashes two galaxies, plays a
  harp, drains a harbour and folds a paper boat. It says how to add each block, and ends with two
  small ones to copy, change and make your own, one of them with code.
- **The guide to making a block starts from the beginning,** with a first block in four steps, every
  kind of field, and how to write and test a block that runs code.

## 1.1.0

Posts your readers can play with, blocks anyone can make, and a choice of themes.

- **A new licence.** From 1.1, Shinuchi is under the Functional Source License instead of Apache-2.0.
  You can still use it, change it and earn money with your site for free. Nobody may sell it as a
  competing product, and each version becomes Apache-2.0 after two years. Version 1.0 stays under
  Apache-2.0. If you update a 1.0 site, the new licence applies to the new version, and there is nothing
  you need to do. See
  [the licence in plain words](https://github.com/shinuchihq/shinuchi/blob/main/LICENSING.md).
- **Post blocks.** The **Insert** menu has charts, graphs with sliders, before-and-after pictures,
  recipes that scale and print, menus, galleries, steps, questions and answers, buttons, a list of
  contents, places with opening hours, events with calendar links, and simulations.
  - New sites start with them on, and with a second starter post that shows how to use them. On a site
    you already have, turn on **Post blocks** under **Site settings** → **Features**, press **Publish
    Changes** and reload the editor.
  - Code blocks can have titles, tabs and marked lines, and get a **Copy** button.
  - Readers without JavaScript, and in email and feeds, still get the words, the pictures and the data.
  - With Post blocks off, your pages stay free of JavaScript, as in 1.0.
- **Blocks anyone can make.** A block is one text file. Add, update and remove them on the new
  **Blocks** page, which shows what a block does before you save it, and which posts use it. The guide,
  Making a block, shows how to write one. Blocks that run their maker's code start only when a reader
  presses **Start**, in a frame sealed off from your site.
- **Themes.** A site can install several, and **Site settings** → **Design** → **Theme** chooses one.
- **Numbered tag and author pages.** A tag or author with more than 300 posts gets further pages, such
  as `/tags/essays/2/`. Shorter lists look as before.
- **The preview appears sooner.** The editor gets it ready while it starts, so the first post you open
  no longer waits for it, and a post's images show sooner.
- **Fixed.**
  - Social cards use your site's font again. Lora, Inter and other fonts had stopped loading, so the
    cards showed Noto Sans instead.
  - **Welcome email** in the newsletter settings is one switch. An extra tick before the switch looked
    like it and turned nothing on.
  - If the preview's settings failed to load once, it stayed broken until you reloaded the editor. It
    now tries again.
  - Buttons on the Subscribers and Get started pages are easier to read in dark mode.
  - After GitHub ends a sign-in, the editor uses the renewed one for everything that follows, so
    GitHub isn't asked with the old one again and again.
  - `shinuchi check` no longer counts the styles of formulas as a second stylesheet.
- **For developers.**
  - A theme's `tokens` now take effect. Until now they were ignored. If your site passes a theme with
    `tokens` to `shell({ theme })`, its colours, fonts and sizes will change when you update. What is
    set under **Design** still wins.
  - Modules can add blocks of their own, and `shell({ themes })` installs themes for the writer to
    choose from.
- **Site changes needed.** None. Merge the update, then press **Publish Changes**.
- **Checks run.** The full test suite, the licence scan, the starter site built from the packed
  packages, posts saved to GitHub through the editor, and the last release candidate on a real site.

## 1.1.0-rc.2

The second release candidate of 1.1, with fixes from trying the first on a real site. New sites still
start on 1.0.0.

- **The Blocks page is clearer and quicker.**
  - Your blocks show at once, instead of after GitHub has answered.
  - Your blocks, adding a block and the blocks that come with Shinuchi are separate sections, and each
    block that comes with Shinuchi says what it does.
  - A block used in many posts lists ten of them, with the rest behind a line such as **32 more**.
- **Fixed.**
  - A post's link under **Used in** opens the post. It used to say “Entry not found”.
  - **Post blocks** and **Welcome email** in the settings are one switch each. An extra tick before the
    switch looked like it and turned nothing on.
  - Social cards use your site's font again. Lora, Inter and other fonts had stopped loading, so the
    cards showed Noto Sans instead.
- **Guides.** Writing says how to add, change and remove a block in a post, and the steps in Making a
  block are corrected.
- **Site changes needed.** None. To try this version, set the four `@shinuchi/*` packages in
  `package.json` to `1.1.0-rc.2` and run `pnpm install`.
- **Checks run.** The full test suite, the licence scan, the starter site built from the packed
  packages, and posts saved to GitHub through the editor.

## 1.1.0-rc.1

The first release candidate of 1.1: posts your readers can play with, and a choice of themes. Try it on
a test site first; new sites still start on 1.0.0.

- **A new licence.** From this version, Shinuchi is under the Functional Source License instead of
  Apache-2.0. You can still use it, change it and earn money with your site for free. Nobody may sell it
  as a competing product, and each version becomes Apache-2.0 after two years. Version 1.0 stays under
  Apache-2.0. If you update a 1.0 site, the new licence applies to the new version, and there is nothing
  you need to do. See
  [the licence in plain words](https://github.com/shinuchihq/shinuchi/blob/main/LICENSING.md).
- **Post blocks.** Turn them on under **Site settings** → **Features**, publish and reload the editor.
  The **Insert** menu then has charts, graphs with sliders, before-and-after pictures, recipes that
  scale and print, menus, galleries, steps, questions and answers, buttons, a list of contents, places
  with opening hours, events with calendar links, and simulations.
  - Code blocks can have titles, tabs and marked lines, and get a **Copy** button.
  - Readers without JavaScript, and in email and feeds, still get the words, the pictures and the data.
  - With Post blocks off, your pages stay free of JavaScript, as in 1.0.
- **Blocks anyone can make.** A block is one text file. Add, update and remove them on the new
  **Blocks** page, which shows what a block does before you save it. The guide, Making a block, shows
  how to write one. Blocks that run their maker's code start only when a reader presses **Start**, in a
  frame sealed off from your site.
- **Themes.** A site can install several, and **Site settings** → **Design** → **Theme** chooses one.
- **Numbered tag and author pages.** A tag or author with more than 300 posts gets further pages, such
  as `/tags/essays/2/`. Shorter lists look as before.
- **The preview appears sooner.** The editor gets it ready while it starts, so the first post you open
  no longer waits for it, and a post's images show sooner.
- **Fixed.**
  - If the preview's settings failed to load once, it stayed broken until you reloaded the editor. It
    now tries again.
  - Buttons on the Subscribers and Get started pages are easier to read in dark mode.
  - After GitHub ends a sign-in, the editor uses the renewed one for everything that follows, so
    GitHub isn't asked with the old one again and again.
  - `shinuchi check` no longer counts the styles of formulas as a second stylesheet.
- **For developers.**
  - A theme's `tokens` now take effect. Until now they were ignored. If your site passes a theme with
    `tokens` to `shell({ theme })`, its colours, fonts and sizes will change when you update. What is
    set under **Design** still wins.
  - Modules can add blocks of their own, and `shell({ themes })` installs themes for the writer to
    choose from.
- **Site changes needed.** None. To try this version, set the four `@shinuchi/*` packages in
  `package.json` to `1.1.0-rc.1` and run `pnpm install`.
- **Checks run.** The full test suite, the licence scan, the starter site built from the packed
  packages, and posts saved to GitHub through the editor.

## 1.0.0

The first stable release: a website and newsletter you can keep. Your writing lives in your own GitHub
repository, and your site runs on your own Cloudflare account.

- **Website.** Home, posts, pages, archive, tags and authors, in light and dark, with no JavaScript
  for readers. Hosting is free on Cloudflare's free plan.
- **Writing.** An editor at `/admin` with a live preview, drafts, scheduling, images and math. Nothing
  changes for readers until you press **Publish Changes**.
- **Newsletter.** The same post goes out by email through your own Resend or Kit account, with
  confirmed sign-ups, a welcome email, test sends and one-click unsubscribe.
- **Feeds and search engines.** A full-text RSS feed, a sitemap, social cards and structured data.
- **Moving in and out.** Import your posts and subscribers from Substack, and export your readers
  whenever you like.
- **Good to know.**
  - The setup guide has been followed from the public text by Shinuchi's maker, but not yet by someone
    who doesn't write code. If a step stops you, please open an issue.
  - Moving a site to a new Cloudflare account and email provider is tested automatically, but not yet
    on real accounts. If you move, keep your old accounts until the new site works.
  - Shinuchi 1.0 has no paid subscriptions.
- **Site changes needed.** None if you're on a release candidate: merge the update, then press Publish
  Changes.
- **Checks run.** The full test suite, the licence scan, the starter site built from the released
  packages, a real Substack import, and a new site set up from the Deploy button.

## 1.0.0-rc.5

The fifth and, we expect, last release candidate. Signing in lasts, and publishing works from the first
day. It isn't meant for real sites yet.

- **Publish Changes works from the first sign-in.** Saves wait for the button on a new site, with no
  Cloudflare setting to change first. Building from the branch `live` is now a later step, which
  keeps a scheduled post or an update from taking unpublished changes live with it.
- **You stay signed in.** The site renews your GitHub sign-in, which used to end after 8 hours. There
  is nothing to switch off on GitHub any more.
- **Setup.**
  - The site's GitHub App gets a name nobody else has.
  - Site settings fills in your site's address the first time you save.
  - Get started asks for a postal address only once the newsletter is on.
- **Fixed in the editor.**
  - Publish Changes answers the first press, and pressing it again doesn't publish twice.
  - The line at the top follows as soon as Check publishing sees the site rebuilt.
- **Fixed in the Substack import.** Its report says when your posts go live, and the guide matches
  GitHub's screens.
- **Site changes needed.** None. On a site that Cloudflare still builds from `main`, a save no longer
  goes live by itself: press Publish Changes.
- **Checks run.** The full test suite, the licence scan, the starter site built from the packed
  packages, a move to a new account and email provider rehearsed in tests, and a real Substack export
  imported on a site made with the Deploy button.

## 1.0.0-rc.4

The fourth release candidate. It makes saving a post safer, and fixes what we found since rc.3. It
isn't meant for real sites yet.

- **Fixed in the editor.**
  - If GitHub didn't answer during a save, a post whose file has no Draft or Send as email line
    could have them turned on by itself. The editor now stops the save, keeps your edits and asks you
    to try again.
  - The editor starts even when another tab has it open.
  - Links on the Connect GitHub pages are readable in dark mode.
- **Fixed on the site and in emails.**
  - A very long word or web address in a title no longer makes the page scroll sideways.
  - The plain-text part of an email marks crossed-out words, and gives the address of every link.
  - Cards load an image closer to the size shown, and the home page's first cover loads first.
- **For developers.**
  - The build stops with an explanation when `shell({ cms: { extend } })` leaves the editor's
    configuration broken, such as two fields with one name.
  - `pnpm dev` shows changes to posts, pages, authors and tags without a restart.
  - `shinuchi check` weighs the HTML of every public page, and no longer crashes on a build without
    a 404 page.
  - Builds reuse the text of every unchanged post, and draw social cards without pictures in about
    half the time.
- **Site changes needed.** None for most sites. Two things can now fail that passed before: a build
  whose `extend` changes the editor's repository or branch, and `shinuchi check` on a site where a
  tag or author has so many posts that its page is over 30 KB. Numbered pages for those are coming
  in 1.1.
- **Checks run.** The full test suite, the licence scan, the starter site built from the packed
  packages, and posts saved to GitHub through the editor.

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
