<p align="center">
  <img src=".github/images/banner.webp" width="100%" alt="Shinuchi: a square seal of the characters 真打 in clear glass, joined by a glowing seam, beside the name">
</p>

<h1 align="center">It starts as a website. It becomes you.</h1>

<p align="center">A place you own, that grows, shifts and evolves as you do,<br>until it looks like nobody else's.</p>

<p align="center"><b><a href="docs/guides/setup.md">Start your site →</a></b></p>

<img src=".github/images/wall.webp" width="100%" alt="The same home page in nine designs: a yellow poster, a green-on-black terminal, soft pink, a dark photo site with a side menu, handwriting on cream, bright blue, a white newspaper, purple with huge cyan letters, and dark green with gold">

<p align="center"><b>One site, nine personalities.</b><br><sub>Soundings, the site in these pictures, is made up. Its photos are AI-generated.</sub></p>

Shinuchi is a website and newsletter you design yourself, without code. Choose a look and everything
changes with it: the home page, every post, the archive, even how a page prints.

Then write in your browser. One post goes to your own domain, your subscribers' inboxes and RSS
readers.

There's no Shinuchi account. Your writing lives in your GitHub repository, and your site runs on your
Cloudflare account.

## Keep mixing until it feels like you

<img src=".github/images/design.gif" width="100%" alt="The Design screen: choosing Literary, Photographic and Fieldbook changes the whole home page, Mix a new look makes four more, and the last one is shown in dark colours and on a phone">

All nine designs above use only the settings on this screen, with no code. Press **Mix a new look** for
a surprise, as often as you like. The parts of a look fit together in 12,800 ways, before you choose a
colour, a size or a font of your own.

Start from one of the four looks that come with it, or from a mix. Change the layout, the fonts, the
sizes and the colours, and save the result under a name of your own. Use any font from Google Fonts or
Fontsource. If a colour is hard to read, Shinuchi offers one that works.

You try everything on your own pages, on a laptop, a large screen or a phone, in light and dark. Readers
see nothing until you publish, and you can go back at any time.

Looks add no JavaScript. When you want more, add your own CSS or replace any component in code.

## Don't just tell readers. Let them play.

<img src=".github/images/block-compare.gif" width="49%" alt="Dragging a divider across a faded photograph of a diver, which brings back its red and deep blue"> <img src=".github/images/block-graph.gif" width="49%" alt="Moving two sliders under a graph of the tide: the curve grows, shrinks and shifts as they move">

Drag a faded photograph back to full colour. Move a slider and the graph follows. Change the servings
and so do the ingredients. Pick a block from the **Insert** menu, fill in a form and see it in the
preview. You write no code, and every block takes on your look.

There are also menus, events with a calendar link, places with opening hours, photo galleries,
step-by-step guides, and questions and answers.

Posts stay light. Most of these blocks need no JavaScript, and the ones that move load a script of under
3 KB, only on the posts that use them. With JavaScript off, and in email, readers still get the photos,
the recipe and the graph.

Blocks are on in a new site. On an older one, turn on **Post blocks** under **Site settings** →
**Features**.

## Dream up your own blocks

<img src=".github/images/galaxies.gif" width="49%" alt="Two spiral galaxies, one blue and one pink, crash, pull each other into long tails and merge"> <img src=".github/images/harp.gif" width="49%" alt="Dragging across a harp of 15 glowing strings, which bend and throw off sparks">

On the left, two galaxies of 16,000 stars collide, worked out live in the reader's browser. On the right
is a harp readers can play. Nothing is recorded: the browser makes each note as they pluck it.

Each one is a single HTML file, written by you, a developer or an AI assistant. It runs sealed off from
your site, and loads only once a reader presses it. Both come with every new site, in a post you can take
apart to see how they work.

**[Make your first block →](docs/guides/blocks.md)**

## Start your site

**[Open the setup guide →](docs/guides/setup.md)**

It takes you from nothing to a live site and its editor in about 10 minutes, all in your browser. Allow
another 15 for your domain and newsletter, whenever you're ready.

Hosting is $0 on Cloudflare's free plan, and the newsletter is free up to 1,000 subscribers with Resend
or 10,000 with Kit.

**[Moving from Substack?](docs/guides/substack.md)** · [Writing guide](docs/guides/writer.md)

## Write and see the finished page

<img src=".github/images/editor.webp" width="100%" alt="The editor: a post's title, subtitle and text on the left, and the finished page on the right">

Write on the left and watch the page take shape on the right. Save drafts, schedule posts, send
yourself a test email, then press **Publish Changes**. Changed your mind? **Changes** lists everything
you've saved but not published, and puts any of it back.

The editor is part of your own site, at `/admin`. You never need Git, a terminal or a server.

## One post, on your site and in the inbox

<img src=".github/images/send.webp" width="100%" alt="The same post twice: as a page on the website, and as an email in a reader's inbox">

Sign-up forms, confirmation, a welcome email, scheduling and one-click unsubscribe are built in.

## If Shinuchi disappeared tomorrow, you could still publish your next issue

None of it depends on us:

- **Your words** are Markdown files in your own GitHub repository, with every version kept.
- **Your readers** are a list you can export, with a record of how each one signed up.
- **Your site** runs on your own Cloudflare account, at your own domain.
- **Your newsletter** goes out through your own Resend or Kit account, and you can switch between them.
- **Your code** is free to run, read and change. Each version becomes open source after two years.

There's no server to look after, either. Every page is built ahead of time, and Cloudflare serves it.

## A million requests. $0.

That's one static post, asked for a million times in under 19 hours, on Cloudflare's free plan.

<details>
<summary>How we sent them</summary>

<br>

One computer asked for the same short post (1.8 KB compressed) 15 times a second, from 23 to
24 November 2026, on Cloudflare's free plan. It took 18 hours 33 minutes. 999,991 requests got the page,
and 9 failed on the network with no answer. Cloudflare's dashboard showed the million requests, no
errors and nothing to pay. This tests a day's traffic and its cost, not a sudden rush.

</details>

Your readers get quick, quiet pages: no trackers, no cookie banner, and no JavaScript except a small
script on posts with moving blocks or a Copy button. This is how a new Shinuchi site scores in
[Lighthouse](https://developer.chrome.com/docs/lighthouse), Google's page test, on a simulated phone
with a slow connection:

<img src=".github/images/lighthouse.svg" width="100%" alt="Lighthouse scores: Performance 100, Accessibility 100, Best practices 100, SEO 92">

<details>
<summary>How we measured, and why SEO says 92</summary>

<br>

Lighthouse 13.0.1, mobile, the middle of 3 runs each on the home page, the four starter posts and the
subscribe page of a new 1.2 site, run on our own computer on 2 January 2027. The main content showed
within 1.5 seconds on every one. Your own pictures, fonts and code can change the result.

The 8 points are a choice. Your site asks AI companies not to train on your writing, and Lighthouse
doesn't know that line yet. You can turn it off in settings.

Every change to Shinuchi is tested, and one that takes performance below 95 or accessibility below 100
fails.

</details>

## What it costs

| What you use            | Where it runs                  | What you pay                                               |
| ----------------------- | ------------------------------ | ---------------------------------------------------------- |
| Site, editor and images | Cloudflare's free plan         | $0                                                         |
| Your writing            | A private repository on GitHub | $0                                                         |
| Newsletter              | Your own Resend or Kit account | $0 up to 1,000 subscribers with Resend, or 10,000 with Kit |
| Your address            | Any domain registrar           | Whatever your domain costs a year                          |

No domain yet? Start on a free `workers.dev` address, and add the domain when you want the newsletter.

**[Start your site](#start-your-site)**

## Guides

[Setting up](docs/guides/setup.md) · [Writing](docs/guides/writer.md) ·
[Moving from Substack](docs/guides/substack.md) · [Changing the code](docs/guides/forker.md) ·
[Making a block](docs/guides/blocks.md) ·
[Upgrading](docs/guides/upgrading.md) · [Changelog](CHANGELOG.md)

**Developers:** it's an [Astro](https://astro.build) site with four small packages. Restyle it or replace
any component, and keep taking updates. Or eject the lot and go your own way.

## The name

In rakugo, Japan's art of comic storytelling, a performer spends years as an apprentice before
becoming a _shinuchi_ (真打): the headliner, trusted to close the show. The two characters are
"true" and "strike". The seal joins them along one line of molten glass.

So: own the whole show.

## Contributing

Bug reports and ideas are welcome in [issues](https://github.com/shinuchihq/shinuchi/issues). Read
[CONTRIBUTING](CONTRIBUTING.md) before you send code, and [SECURITY](SECURITY.md) to report a
vulnerability privately.

From version 1.1, Shinuchi is under the [Functional Source License](LICENSE): free to use and change,
but not to sell as a competing product. [The licence in plain words](LICENSING.md) says what that means
for you. Version 1.0 is under Apache-2.0. The name and logo have [their own rules](TRADEMARKS.md).
