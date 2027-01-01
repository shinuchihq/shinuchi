# My site

A website, a writing tool and a newsletter that you own, built with
[Shinuchi](https://github.com/shinuchihq/shinuchi) and hosted on Cloudflare's free plan.

[![Deploy to Cloudflare](https://deploy.workers.cloudflare.com/button)](https://deploy.workers.cloudflare.com/?url=https://github.com/shinuchihq/shinuchi/tree/main/template)

## Start here

- **New here?** Press **Deploy to Cloudflare** above, then follow the
  [setup guide](https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/setup.md). You're
  writing within about 10 minutes, all in the browser; your domain and newsletter take about 15 more.
- **Reading this in your own copy?** Your site is already deployed. Carry on with the setup guide
  from step 2.

Once it's set up, you write at `/admin` on your site. You never need Git or a terminal.

## Guides

- [Setup](https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/setup.md): from this page to
  a live site with a newsletter.
- [Writing](https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/writer.md): posts, pages,
  images, scheduling and email.
- [Moving from Substack](https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/substack.md):
  your posts and your subscribers.
- [Upgrading](https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/upgrading.md): the
  weekly update, and how to undo a bad one.
- [Changing the code](https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/forker.md): for
  people who write code.

## What's in this repository

| Folder or file          | What it holds                                 | Who changes it                                            |
| ----------------------- | --------------------------------------------- | --------------------------------------------------------- |
| `src/content/`          | Your posts, pages and authors                 | You, at `/admin`                                          |
| `src/blocks/`           | Blocks you add to the ones that come with it  | You, at `/admin` (Blocks)                                 |
| `src/settings/`         | Your site's settings                          | You, at `/admin`                                          |
| `src/styles/custom.css` | Your own CSS                                  | You, at `/admin` (Site settings → Custom CSS)             |
| `src/overrides/`        | Components that replace Shinuchi's, in code   | Anyone who writes code                                    |
| `public/`               | Files served as they are, such as the favicon | You, on GitHub                                            |
| Everything else         | The site's machinery                          | Shinuchi's weekly update, which arrives as a pull request |
