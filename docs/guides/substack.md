# Moving from Substack

Your posts and your subscribers both come with you, and old links to your Substack posts keep working once your domain points at your new site. This takes about 20 minutes, plus the time your posts take to import. Do it after [setup](setup.md) step 6.

**What comes over:** every published post, with its title, subtitle, date, images, captions, footnotes, links, quotes, videos and math. Posts that were for paid subscribers only come over as drafts if your site's repository is private, so nothing paid becomes public until you decide. If the repository is public, anyone can read what it holds, drafts included, so the import leaves those posts out and says how many; make the repository private first if you want them.

**What doesn't:** Substack's comments, likes and recommendations, and audio or video you uploaded to Substack itself; each such spot becomes a link to the original post. Paid subscriptions can't move yet: Shinuchi 1.0 has no paid tier.

## 1. Export from Substack

1. In Substack, open your publication's settings and find **Export**. Create a new export, and download the ZIP file when Substack emails you that it's ready.
2. Export your subscriber list as a CSV file, from your subscribers page.

Keep both files private. The ZIP may hold your subscriber list too; the importer reads only your posts from it and never saves a list in your repository.

## 2. Hand the ZIP to GitHub

1. In your site's repository on GitHub, open **Releases** → **Draft a new release**.
2. Under **Choose a tag**, type a new tag such as `substack-import` and choose to create it. Give the release any title.
3. Attach the ZIP file, then press **Save draft**. Don't publish it: a draft release is visible only to people with access to your repository.

## 3. Add the import to your repository

The import runs as a GitHub workflow. The Deploy to Cloudflare button can't copy workflows, so add this one yourself, once. If your repository's **Actions** tab already lists **Import from Substack**, skip to the last step.

1. Open the template's [import-substack.yml](https://github.com/shinuchihq/shinuchi/blob/main/template/.github/workflows/import-substack.yml) and press **Copy raw file**, at the top right of the file.
2. In your repository, press **Add file** → **Create new file**.
3. Name it exactly `.github/workflows/import-substack.yml`, paste, and press **Commit changes**. Nothing on your site changes.
4. GitHub doesn't let workflows open pull requests until you allow it. Open **Settings** → **Actions** → **General**, and under **Workflow permissions** turn on **Allow GitHub Actions to create and approve pull requests**. Save.

## 4. Run the import

1. Open your repository's **Actions** tab, choose **Import from Substack**, then **Run workflow**.
2. Enter the tag from step 2, such as `substack-import`, and press **Run workflow**.

It takes a few minutes, longer with many images. When it's done, it has:

- turned each post into Markdown, with its images downloaded and saved beside it;
- opened a pull request listing what it did and anything worth a look, such as images without a description;
- deleted the draft release, so your export no longer sits on GitHub.

If the run fails, the draft release stays, so you can run it again. If the pull request wasn't opened, the run's summary has a link to open it yourself.

## 5. Merge, check, then publish

Open the pull request and read its list. Imported posts never send email: each has **Send as email** off.

Press **Merge pull request**. Then open a few of the imported posts in your editor. They wait there until you press **Publish Changes**, so you can fix any of them, or make one a draft, first. Your posts are live about 2 minutes after you press it.

If your editor has no **Publish Changes** button, your site doesn't publish from the `live` branch yet ([setup, step 3](setup.md#step-3-publish-from-the-live-branch)). Then your posts go live by themselves about 2 minutes after you merge, and you can still fix any of them, or make one a draft, in the editor.

## 6. Bring your subscribers

In your site's editor, open **Subscribers** → **Import** and choose the CSV from step 1. People who unsubscribed on Substack are left out. The list goes to your site's database and your email provider, never to your repository.

Resend's free plan holds 1,000 contacts, and above that Resend refuses every newsletter. With more subscribers, choose Kit, free up to 10,000, in **Site settings** → **Newsletter** before you import, as [setup](setup.md#using-kit-instead) describes. The import warns you if the file could take your list past the limit.

## 7. Move your domain

If your Substack used your own domain, point that domain at your new site, as [setup](setup.md) step 5 describes. Old links of the form `yourdomain.com/p/your-post` then lead to the same post on your new site.

Tell your readers. Your first post on the new site is a good place to say you've moved and that nothing changes for them.
