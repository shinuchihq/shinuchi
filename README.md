<p align="center">
  <img src=".github/images/banner.webp" width="100%" alt="Shinuchi: a square seal of the characters 真打 in clear glass, joined by a glowing seam, beside the name">
</p>

<h1 align="center">A website and newsletter you can keep.</h1>

Write in your browser. Publish to your own domain, send to your subscribers and reach RSS readers, all
from the same post.

There's no Shinuchi account. Your writing lives in your GitHub repository, and your site runs on your
Cloudflare account. **If Shinuchi disappeared tomorrow, you could still publish your next issue.**

<a href="https://deploy.workers.cloudflare.com/?url=https://github.com/shinuchihq/shinuchi/tree/main/template"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>

**[Moving from Substack?](docs/guides/substack.md)** · [Setup guide](docs/guides/setup.md) ·
[Writing guide](docs/guides/writer.md)

Your site and editor are live in about 10 minutes. Allow another 15 for your domain and newsletter.
Hosting is $0 on Cloudflare's free plan, and the newsletter is free up to 1,000 subscribers with Resend
or 10,000 with Kit.

> [!NOTE]
> This is 1.0.0-rc.3, a release candidate. Try it today, and wait for 1.0 before you move a real
> publication.

<img src=".github/images/send.webp" width="100%" alt="The same post twice: as a page on the website, and as an email in a reader's inbox">

One post, on your site and in the inbox. Sign-up forms, confirmation, a welcome email, scheduling and
one-click unsubscribe are built in.

## Write and see the finished page

<img src=".github/images/editor.webp" width="100%" alt="The editor: a post's title, subtitle and text on the left, and the finished page on the right">

Write on the left and watch the page take shape on the right. Save drafts, schedule posts, send
yourself a test email, then press **Publish Changes**. The editor is part of your own site, at
`/admin`. You never need Git, a terminal or a server.

## Make it look like yours

<img src=".github/images/looks.webp" width="100%" alt="The same home page in four looks: clean and light, a warm newspaper style, a dark one with rounded corners, and a bold yellow poster style">

These are the same posts on the same site. Only the settings changed: colours, fonts, corners and the
order of the home page. Shinuchi checks your colours and suggests a readable one when text or lines are
too faint.

When settings aren't enough, add your own CSS in the editor or replace any component in code.

## Coming in 1.1: posts your readers can play with

<img src=".github/images/blocks.webp" width="100%" alt="Four posts: a harbour at high and low tide with a divider between them, a graph of the tide with sliders, a bar chart of foggy mornings, and a bread recipe with a servings box">

Drag a harbour from high tide to low. Change the servings and the ingredients follow. Pick a block from
the **Insert** menu, fill in a form and see it in the preview. You write no code.

<img src=".github/images/explorer.gif" width="100%" alt="Moving two sliders under a graph of the tide: the curve grows, shrinks and shifts as they move">

There are also menus, events with a calendar link, places with opening hours, photo galleries,
step-by-step guides, questions and answers, and simulations. If the one you need is missing, anyone can
make a block from a single text file.

Posts stay light. Most of these blocks need no JavaScript. The ones that move load a script of under
3 KB, only on the posts that use them, and a simulation's own file waits until a reader presses Start.
With JavaScript off, and in email, readers still get the photos, the recipe and the graph.

## What you control

- **Your words** are Markdown files in your own GitHub repository, with every version kept.
- **Your readers** are a list you can export, with a record of how each one signed up.
- **Your site** runs on your own Cloudflare account, at your own domain.
- **Your newsletter** goes out through your own Resend or Kit account, and you can switch between them.
- **Your code** is open source, so nobody can raise the price or take it back.

There's no server to look after, either. Every page is built ahead of time, and Cloudflare serves it.

## Ready for your busiest day

We sent a million requests to one static post in under 19 hours. Hosting cost **$0**.

<details>
<summary>How we sent them</summary>

<br>

One computer asked for the same short post (1.8 KB compressed) 15 times a second, from 23 to
24 November 2026, on Cloudflare's free plan. It took 18 hours 33 minutes. 999,991 requests got the page,
and 9 failed on the network with no answer. Cloudflare's dashboard showed the million requests, no
errors and nothing to pay. This tests a day's traffic and its cost, not a sudden rush.

</details>

Your readers get quick, quiet pages: no JavaScript, no trackers and no cookie banner. This is how a new
Shinuchi site scores in [Lighthouse](https://developer.chrome.com/docs/lighthouse), Google's page test,
on a simulated phone with a slow connection:

<img src=".github/images/lighthouse.svg" width="100%" alt="Lighthouse scores: Performance 100, Accessibility 100, Best practices 100, SEO 92">

<details>
<summary>How we measured, and why SEO says 92</summary>

<br>

Lighthouse 13.0.1, mobile, the middle of 3 runs each on the home page, a post and the subscribe page
of a site on Cloudflare's free plan, 25 December 2026. The main content showed after 1.0 seconds on
the home page and 1.2 on a post with pictures and formulas. Your own pictures, fonts and code can
change the result.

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

## Start your site

1. Press **Deploy to Cloudflare** and tick **Create private Git repository**, so your drafts stay
   private.
2. Open your new site at `/admin` and connect GitHub.
3. In Cloudflare, set your site's **Production branch** to `live`, as
   [step 3 of the setup guide](docs/guides/setup.md#step-3-publish-from-the-live-branch) shows. Until
   you do, every save goes live by itself.
4. Write something, and press **Publish Changes**.

<p>
  <a href="https://deploy.workers.cloudflare.com/?url=https://github.com/shinuchihq/shinuchi/tree/main/template"><img src="https://deploy.workers.cloudflare.com/button" alt="Deploy to Cloudflare"></a>
</p>

Your domain and newsletter take about 15 minutes more. The [setup guide](docs/guides/setup.md) walks
you through every step.

**Guides:** [Setting up](docs/guides/setup.md) · [Writing](docs/guides/writer.md) ·
[Moving from Substack](docs/guides/substack.md) · [Changing the code](docs/guides/forker.md) ·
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

Licensed under [Apache-2.0](LICENSE). The name and logo have [their own rules](TRADEMARKS.md).
