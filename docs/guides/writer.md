# Writing

Everything here happens in your site's editor, at `/admin` on your site. You sign in with GitHub. Each **Save** stores your change, and **Publish Changes**, at the top, puts everything you've saved on the site together. You never need Git or a terminal.

## Finding your way

The bar at the top has four places: **Contents**, your posts, pages, authors, tags and site settings; **Assets**, every image and file you've uploaded; **Get started**, what your site's setup still needs; and **Subscribers**, your readers. **Create**, at the top right, starts a post, page, author or tag from anywhere, or uploads a file. On a phone, the same places are at the bottom of the screen, and **Get started** and **Subscribers** are under **Menu**.

**Posts** lists your posts as a table: each one's publish date, a tick if it's still a draft, and its tags. The buttons beside **Sort** and **Filter** switch to a list, or to a grid of covers.

The round picture at the top right is your account: **Live Site**, **Settings** and **Sign Out**. That **Settings** holds this browser's preferences for the editor, such as light or dark, and changes nothing on your site. Your site's own settings are under **Site settings**.

## The line at the top

Saving and publishing are two steps, as with a draft you write before sending. **Save** as often as you like: nothing on your site changes. When you're ready, select **Publish Changes** at the top, and everything you've saved since the last publish goes live together, about 2 minutes later. To save and publish in one go, select the arrow beside **Save**, then **Save and Publish**.

The editor's top line tells you where your changes are: "3 saved changes not published yet", then "Publishing…", then "Your change is live". If the site hasn't rebuilt 10 minutes after you publish, it says so. The build log in Cloudflare, under your Worker's **Deployments**, names the file and what to fix.

Only **Publish Changes** puts what you've saved live. Deleting something and an update you merge on GitHub wait for it too; if the button at the top is greyed out after one of these, use the **Publish Changes** in the editor's top line. A scheduled post goes live at its time with what you'd already published, never with saves you haven't. An update and a scheduled post keep to this once you've done [step 4 of the setup](setup.md#step-4-keep-unpublished-changes-private); until then they take your saves live with them. A draft stays a draft through all of them.

To check a post as you write, use the preview beside the form (below), which updates as you type.

## Posts

| To | Do this | What happens |
| --- | --- | --- |
| Start a post | **Posts** → **New Post**, write, **Save** | It's saved as a draft. Nothing on the site changes, and nothing is emailed |
| Publish it | Turn **Draft** off, **Save**, **Publish Changes** | The post is live in about 2 minutes. With **Send as email** on, the email follows within minutes |
| Schedule it | Set **Publish time** in the future, turn **Draft** off, **Save**, **Publish Changes** | It goes live a few minutes after that time, once the site has rebuilt, and the email follows |
| Try the email first | Turn **Send me a test** on, **Save**, **Publish Changes** | A test reaches your test address after the rebuild, and again after each published change to the email. Turn it off when you're done |
| Fix a published post | Edit, **Save**, **Publish Changes** | The page updates. The email is never sent a second time |
| Take it down | Turn **Draft** back on, **Save**, **Publish Changes** | The page goes away. An email that was sent can't be called back |

While you write, a post shows only its **Title**, **Subtitle** and **Body**. Everything else, **Draft** and **Publish time** among them, is under **Post settings**, just below the body: select it to show or hide them. The editor remembers your choice. If a save is refused because of a field there, that field shows by itself.

New posts always start as drafts, so a half-written save never goes out. **Publish time** uses your site's time zone, which you set in **Site settings** → **Site**.

**Send as email** starts on or off as you chose under **Site settings** → **Newsletter** → **Send new posts as email**. A post dated before the newsletter's **Started at** time is never emailed. At most 2 posts are emailed in any 24 hours, so a burst of publishing doesn't flood your readers.

**Visibility** can be **Unlisted**: the post has an address you can share, but it appears in no list, feed or search engine. In a public repository, anyone can still read it on GitHub.

### The preview

Beside the form, the editor shows your post as the published site will, a moment after you stop typing. It also lists anything the published page will drop or change, such as a script in pasted HTML.

To see the preview on its own, open the **⋮** menu at the top right, next to **Save**, and turn off **Show Second Pane**. An **Edit** | **Preview** switch then appears above the form. Turn **Show Second Pane** back on to have both side by side again. The editor remembers your choice in this browser.

The preview stays where you left it while you scroll the form. To have it follow the part you're editing, turn on **Sync Scrolling** in the same menu; the editor remembers that too.

## Formatting

The editor's toolbar covers most of this: rest the pointer on a button to see its name. Tables, checklists and section breaks have their own buttons, and formulas are under **Insert**. Each item below also works typed in Markdown, which **Edit in Markdown**, the toolbar's last button, switches to. Your site's first post, **Welcome to your new site**, shows every item and how it's made.

| You write | Readers see |
| --- | --- |
| `## A heading`, down to `####` | Headings. The post's title is its only top heading |
| `_emphasis_`, `**strong**`, `~~struck~~` | Emphasis, strong text, struck text |
| `- item`, `1. item`, `- [x] done` | Lists and checklists. Indent a nested list by four spaces |
| `> a quote` | A quote |
| `> [!NOTE]` on the first line of a quote | A callout. `TIP`, `IMPORTANT`, `WARNING` and `CAUTION` work too, each with its own mark and colour |
| `A claim.[^1]` and later `[^1]: The source.` | A footnote |
| A YouTube or Vimeo link alone on its line | A video card that links to the video, with no player loading on your page |
| `$…$` and `$$…$$` | Math, once **Site settings** → **Features** → **Math** is on |
| `***` | A break between sections |

Tables, code blocks and links work as in any Markdown editor. Raw HTML works too, except scripts, which are removed. Frames, such as a map, load only from the addresses you list under **Site settings** → **Features** → **Allowed embeds**; any other becomes a link.

## Images

- Drag an image into the post, or use the image button. Images are resized and saved as WebP when you upload them, and each one is 10 MB at most.
- Describe each image in its **alt text**, so people using screen readers know what it shows. The build warns about images without one.
- An image alone in its paragraph becomes a figure. Its title text becomes the caption below it.
- A **Cover image** shows at the top of the post and on social media. Every cover needs a **Cover description**; without one, the site doesn't update until you add it.

## Tags and series

Give a post tags in its **Tags** field, such as `field-notes`. Each tag gets a page listing its posts, at `/tags/field-notes/`. The first tag shows above the post's title as a small label that links to its page, so put the main one first. A tag reads as you typed it, with spaces for hyphens: `field-notes` shows as "field notes".

To make a tag a series, add it under **Tags** in the editor. Give it a **Title**, such as "Field notes [FN]", a short **Description**, and an **Order**: **Oldest first** suits a series meant to be read in order. In the **Slug** panel, type the tag exactly as your posts use it, then select **Done**; it can't change later. The tag's page then shows the title and description, the tag's links use the title, and a home page section showing the tag takes the title as its heading.

To show a series in your header, as Substack shows sections, add a link to `/tags/field-notes/` under **Site settings** → **Navigation**.

## Authors

Each author has a page at `/authors/` and their name, with their **Photo**, a **Banner** across the top, their **Bio** and **Links**. Without an uploaded photo the page shows their initials, and without a banner a band in your accent colour, so every author looks finished from the start. For a guest writer who needs only a name, turn off **Show a photo** and **Show a banner**. When someone shares an author's page, the link shows a card with their name, pictures and bio.

## Pages

**Pages** are for things that aren't posts, such as About or Contact. A page has a title, a body and a **Layout**: **Standard**, **Wide**, or **Bare**, which leaves out the site's header and footer. Add a page to your menus under **Site settings** → **Navigation**.

## Site settings

| Section | What it holds |
| --- | --- |
| **Site** | Name, address, language, time zone, main author, logo, social links, footer note, postal address and contact email |
| **Design** | Colours for light and dark mode, fonts, text size, line length, the home page's layout, post width and corner rounding |
| **Navigation** | The links in the header and footer |
| **Newsletter** | The email provider and its details, the sender, the test address, the **Subscribe box** heading and text, the welcome email and the consent notice readers see |
| **Features** | Math, the signals for search engines and AI crawlers, and the addresses frames may come from |
| **Redirects** | Old addresses to send to new ones |
| **Layout** | What your home page shows, section by section |
| **Custom CSS** | Your own CSS, for changes **Design** doesn't cover |

The **Subscribe box** heading is the first thing readers see in the box at the end of every post and on your subscribe page, so say why someone would subscribe, such as "Letters from the harbour, every Friday". The text under it can say what they get and how often. Left empty, the heading reads "Subscribe to" and your site's name.

A change under **Design** restyles every page once you publish it. Colours you choose are checked for contrast, and a pair that's hard to read is reported, never blocked.

### Your home page

**Site settings** → **Layout** sets what your home page shows, top to bottom. Until you save it, the home page is your title and tagline, the subscribe box and your latest posts, in the style **Design** → **Home page** picks.

To start, choose a preset under **Start from a preset**. The preview shows it straight away. Select **Save** to use it, and its sections fill the list, ready for you to change:

| Preset | What it shows | Good for |
| --- | --- | --- |
| **Journal** | An intro, your 10 latest posts as a list, then the subscribe box | Essays and letters |
| **Grid** | An intro, 12 posts as cards with their covers, then the subscribe box | Posts with cover images |
| **Index** | An intro, then 30 posts as titles and dates | Many short posts |
| **Magazine** | Your newest post large, beside its cover, then 9 cards and the subscribe box | Posting now and then, with covers |
| **Sections** | An intro, a featured post, a row of 4 posts for each of your three most-used tags, then the subscribe box | Series or topics |
| **Gallery** | Your newest post with its title over its cover, then 12 cards | Photos, art and other image-led work |

Each section has its own small form. Add one with **Add Section**, move it up or down, or remove it. The preview beside the form shows your home page as you change it, with the posts published so far. There are six kinds:

- **Intro**: your site's title and tagline, with an optional note.
- **Featured post**: one post, large, under a label that says why it's there: **Latest post**, **Latest in** and the tag's name, or **Featured post** for one you picked. Pick the latest post, the latest post with a tag, or any post by its title, and whether its cover sits beside the text, above it, or behind it.
- **Posts**: a set of your latest posts, or one tag's, as a list, cards, compact rows with a small cover, or titles and dates. A tag's set takes the tag's name as its heading and links to all of its posts.
- **Subscribe**: the subscribe box, with an optional heading and line. It shows only while your newsletter is on.
- **Tags**: links to your tags, with how many posts each has.
- **Text**: a short note, such as "New here? Start with this post."

Each post shows once on the home page, so a set skips the posts a section above it already showed. The home page shows at most 40 posts in all, which keeps it fast; the archive and tag pages hold the rest. To go back to the simple home page, remove every section and save.

### Custom CSS

**Site settings** → **Custom CSS** holds your own CSS. It loads after Shinuchi's styles, so your rules win. A rule with a mistake in it is left out and the rest still goes live, so a typo never stops a post from publishing; Cloudflare's build log names the line. Five changes people often want:

```css
/* A different link colour in posts, and a lighter one in dark mode */
.shell-prose a { color: #a0153e; }
@media (prefers-color-scheme: dark) {
  .shell-prose a { color: #ff8fab; }
}

/* A wider column than Line length allows */
:root { --shell-measure: 100ch; }

/* Smaller headings in posts */
.shell-prose h2 { font-size: 1.5rem; }

/* No reading time */
.shell-reading-time { display: none; }

/* Rounder images */
.shell-prose img { border-radius: 1rem; }
```

Colours set here aren't checked for contrast, so pick ones that are easy to read in both light and dark mode. The class names in these examples stay the same through every update; [Changing the code](forker.md) lists them all.

**Get started**, in the editor's menu, lists what your site's setup still needs, and connects your email provider.

## Subscribers

Open **Subscribers** from the editor's menu. It's there for the GitHub accounts listed in `ADMIN_LOGINS`.

- **Counts** of subscribers by status, and how close you are to your provider's free limit.
- **Notices**, such as a send that needs attention. **Dismiss** one once you've dealt with it; it comes back the next day if its cause is still there. The status line at the top turns yellow only for a notice you haven't seen here yet.
- **Export** downloads everyone as one CSV file, with when and how each person signed up. Keep a copy somewhere safe each month; the site emails you a reminder. **If you move to a new site,** import this file there. Only active readers come across. Keep the file afterwards: it is your record of how each person signed up and who has left. Don't import an older list later, because the new site can't tell who had unsubscribed and would add them back.
- **Import** takes a CSV, such as Substack's subscriber export. People the file marks as unsubscribed are left out.
- **Erase** removes one person and their data, when someone asks.

## When a build fails

Only real breakage stops the site from updating, such as a missing image or a broken setting. GitHub then emails you, naming the file and what to change, and the live site stays as it was. Fix it in the editor and save again.

Other problems, such as a colour pair that's hard to read, are reported the same way but don't stop your post from going live.

## Good to know

- A change takes about 2 minutes to go live after **Publish Changes**, and a scheduled post goes live a few minutes after its time.
- Your writing lives in your GitHub repository. Once a month, the site reminds you to download a copy from GitHub (**Code** → **Download ZIP**) and to export your subscribers.
- Everything your readers see is a plain file, so traffic never costs you anything. Only sign-ups, sign-in and sends run code, within Cloudflare's free limits.
