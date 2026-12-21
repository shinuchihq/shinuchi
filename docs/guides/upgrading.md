# Upgrading

Your site's code arrives as Shinuchi's packages, so an upgrade is one pull request that you merge on GitHub's website. It never touches your posts, pages or settings.

## The weekly update

Once a week, when there's a new Shinuchi release, GitHub's Dependabot opens a pull request in your repository, titled like **Bump the shinuchi group with 4 updates**. Your site's checks run on it by themselves.

- **Checks passed** (a green tick): open the pull request and press **Merge pull request**. Then press **Publish Changes** in your editor: the new version is live about 2 minutes later, together with anything you've saved.
- **Checks failed** (a red cross): don't merge. Wait for the next release, which usually fixes it, or ask for help with a link to the failed check.

Updates within version 1 (1.0, 1.1, 1.2 and so on) never need changes in your site. If a release ever asks for one, its notes name the file and the exact change, and `shinuchi doctor` checks it.

A site made before scheduled posts went live within minutes has `"crons": ["*/15 * * * *"]` in `wrangler.jsonc`. It keeps working, with scheduled posts up to 15 minutes late. To have them on time, change it to `"crons": ["* * * * *"]`.

A site made before **Publish Changes** existed has no `.github/workflows/publish.yml`, so each save still goes live by itself. To save several changes and publish them together, copy that file from the template into your repository, and copy the template's `.github/workflows/ci.yml` too, so the site's checks run when you publish. Then follow [setup](setup.md) step 3. Until you finish it, each save keeps going live by itself.

A site made before the `live` branch (version 1.0) builds from `main`. After you upgrade, each save goes live by itself again, and Get started shows **Publish from the live branch**. To have saves wait for Publish Changes, copy the template's `.github/workflows/publish.yml` into your repository, then follow [setup](setup.md) step 3. If you made a deploy hook for scheduled posts, make a new one for the branch `live` and replace `DEPLOY_HOOK_URL`.

Merging an update can't email your subscribers by itself: only posts send email, once each.

## Undo an upgrade

If something looks wrong after an upgrade, go back to the last good version in one click: in Cloudflare, open **Workers & Pages**, your Worker, then **Deployments**, and roll back to the deployment before the upgrade. Your content isn't affected. The database changes that come with an upgrade only ever add, so the older version runs fine.

Then, in GitHub, revert the upgrade's pull request (the **Revert** button on the merged pull request), so the next save doesn't redeploy the newer version.

## A new major version

A major version, such as 2.0, may change something your site's own files rely on. It comes with a migration guide, and with `pnpm shinuchi migrate`, which makes the code changes for you. Dependabot's pull request for it looks like any other, so read the migration guide before merging one that moves to a new first number: if its checks fail, the site needs the changes the guide lists. Until you move, the previous major version gets security fixes for 6 months after the new one comes out.

## For people who change the code

- `pnpm shinuchi doctor` checks your site's setup after an upgrade: the Node version, that every `@shinuchi/*` package is at the same version, the shared files, `wrangler.jsonc`, `.gitignore` and your settings. It prints each problem with its fix.
- Components you copied into `src/overrides/` keep working: their props stay the same through version 1. After `shinuchi eject --all`, though, upgrades are yours to merge by hand.
- Release notes, with the checks each release passed, are on the project's [releases page](https://github.com/shinuchihq/shinuchi/releases).
