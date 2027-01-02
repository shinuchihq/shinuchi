# Writing

Everything here happens in your site's editor, at `/admin` on your site. You sign in with GitHub. Each **Save** stores your change, and **Publish Changes**, at the top, puts everything you've saved on the site together. You never need Git or a terminal.

## Finding your way

The bar at the top has these places: **Contents**, your posts, pages, authors, tags and site settings; **Assets**, every image and file you've uploaded; **Changes**, what you've saved but not published; **Design**, how your site looks; **Get started**, what your site's setup still needs; **Blocks**, the blocks you can add to posts, once **Post blocks** is on; and **Subscribers**, your readers. **Create**, at the top right, starts a post, page, author or tag from anywhere, or uploads a file. On a phone, **Contents** and **Assets** are at the bottom of the screen, and the rest are under **Menu**.

**Posts** lists your posts as a table: each one's publish date, a tick if it's still a draft, and its tags. The buttons beside **Sort** and **Filter** switch to a list, or to a grid of covers.

The round picture at the top right is your account: **Live Site**, **Settings** and **Sign Out**. That **Settings** holds this browser's preferences for the editor, such as light or dark, and changes nothing on your site. Your site's own settings are under **Site settings**.

## The line at the top

Saving and publishing are two steps, as with a draft you write before sending. **Save** as often as you like: nothing on your site changes. When you're ready, select **Publish Changes** at the top, and everything you've saved since the last publish goes live together, about 2 minutes later. To save and publish in one go, select the arrow beside **Save**, then **Save and Publish**.

The editor's top line tells you where your changes are: "3 saved changes not published yet", then "Publishing…", then "Your change is live". If the site hasn't rebuilt 10 minutes after you publish, it says so. The build log in Cloudflare, under your Worker's **Deployments**, names the file and what to fix.

Only **Publish Changes** puts what you've saved live. Deleting something and an update you merge on GitHub wait for it too; if the button at the top is greyed out after one of these, use the **Publish Changes** in the editor's top line. A scheduled post goes live at its time with what you'd already published, never with saves you haven't. An update and a scheduled post keep to this once you've done [step 4 of the setup](setup.md#step-4-keep-unpublished-changes-private); until then they take your saves live with them. A draft stays a draft through all of them.

To check a post as you write, use the preview beside the form (below), which updates as you type.

## Undoing what you haven't published

**Changes**, in the bar at the top, lists everything you've saved that isn't on your site yet. The top line's link **See or undo them** opens it too. Beside each one is a button:

- **Undo** puts it back to how it is on your site now. That brings back a post you deleted, too.
- **Delete** removes something you've never published, because there is no older version to go back to.

It works for posts, pages, authors, tags, blocks, pictures, **Site settings** and your **Design**. Your site doesn't change, because none of this was on it. **Undo all** undoes everything but your drafts.

- **The list shows posts, not saves.** If you save one post five times after publishing, it appears once, and **Undo** takes it back to the version on your live site. It can't step back through just one of those five saves. While you write, Ctrl+Z (⌘Z on a Mac) undoes your typing.
- **Some things go together.** Your site can't be published with a post whose author or picture is missing, so if you undo one of these, the editor names the post that needs it and offers to undo both.
- **Changed your mind?** Select **Put it back**. It stays there until you leave the page.
- **It isn't erased.** What you undo stays in your repository's history on GitHub. If you saved something private by mistake, see GitHub's [Removing sensitive data from a repository](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).

Once you publish, the list is empty, and there is nothing left here to undo. To change something you've published, edit it and publish again.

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

### If you close the editor before saving

Nothing is saved to your site's repository until you select **Save**. As you write, though, the editor keeps a copy in your browser, about half a second after you stop typing. If the tab closes before you save, open the post again and the editor offers to restore that copy.

The copy stays in that browser on that device. It won't appear on your phone, and clearing the browser's data deletes it. Publishing can delete it too, because the editor updates along with your site. So **Save** before you publish anything or move to another device. (**Automatically back up entry drafts**, in the editor's own **Settings** under your account, turns this off.) A save isn't a publish: readers see nothing until **Publish Changes**.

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

### A quotation with its translation

When your site has a look, a poem or passage can show its original and a translation together:

1. In the post, make a quotation with two paragraphs: the original, then the translation.
2. Under **Post settings** → **Translation**, choose how to show it: **Side by side**, **One above the other**, or **Original only**, which keeps the translation in your file and away from readers.
3. Type the **Language of the original** as a code, such as `es` for Spanish, so screen readers pronounce it properly.

This applies to every quotation of exactly two paragraphs in that post, so write an ordinary quotation there as one paragraph. Email and feed readers get an ordinary quotation. On **Original** the two show one after the other, as in any quotation.

## Adding a block

A block is a ready-made part of a post, such as a chart, a recipe or a menu. You fill in a form, and your site draws it.

Turn blocks on once: under **Site settings** → **Features**, turn on **Post blocks**, save, and press **Publish Changes**. About 2 minutes later, reload the editor. Then, in any post or page:

1. Click in the **Body**, on an empty line where the block should go.
2. Open the **Insert** menu above the Body and choose a block.
3. Fill in its form and press **Insert**. The preview shows the block as readers will see it.

In the Body, a block shows as a small box with a dashed edge. Select the box to open its form again. There, **Update** keeps your changes and **Remove** takes the block out. If you can't see **Insert**, the cursor is in a code block: click in ordinary text.

The sections below cover the blocks that come with your site. The **Blocks** page in the editor's top bar lists them too, and it's where you [add a block of your own or someone else's](#blocks-other-people-made).

## Charts

With **Post blocks** on, choose **Insert** → **Chart**.

Choose a line, bar, area or scatter chart. Name both axes and paste up to 200 rows from two spreadsheet columns without headings. Put labels in the first column and numbers in the second. A scatter plot needs numbers in both columns. You can also type one pair per line, such as `Mon,2` and `Tue,5`.

Describe the main point of the chart, then check the preview. Readers can open **View data** for the exact values. Email and feed readers get a picture with your description as alternative text. A test email for an unpublished post shows a table so the picture stays private. Turning Post blocks off leaves the description and table in place.

## Explorers

With **Post blocks** on, choose **Insert** → **Explorer**. An explorer lets readers change a number and see what happens. Describe what they can try and what the starting values show.

To try one, choose **values**. Add a slider named `n` and label it **Number**. Set its minimum to 0, maximum to 10, step to 0.5 and starting value to 3. Add a formula labelled **Double** and enter `n * 2`. The preview starts at 6. Press the right arrow once on the slider to see 7.

Choose **plot** to draw a curve such as `sin(n * x)`. Choose **map** to shade an area with a formula such as `n * x + y`. On a map you can add points with names and coordinates. Both axes run from −5 to 5 unless you change the edges.

Use up to eight sliders and four formulas, or one formula for a map. Give each slider a different name starting with a letter. Use letters, digits and underscores. Keep `x`, `y`, `pi`, `e`, `constructor` and `prototype` free. Make sure the starting value falls on a step from the minimum.

Readers can drag a slider or use the arrow keys. Without JavaScript they see the starting state. Email and feed readers get a picture and a link to try it. Turning Post blocks off leaves the settings and formulas in the text.

## Questions and answers, buttons, menus, galleries and steps

With **Post blocks** on, **Insert** has five more blocks. None needs JavaScript, and email and feed readers get everything written out.

- **Details**: titles that readers open to see the text under them, for questions and answers, a spoiler or a proof. The text can use bold, links and lists.
- **Button**: a label and a link, such as **Book a table** with `/visit/`, a web address, or `mailto:` or `tel:` with an email address or phone number.
- **Menu**: sections of items, each with a name and, if you like, a description, a price written as you want it shown, and tags such as `vegan`. Readers tick tags to show only the items that have all of them. Use up to 12 different tags in one menu.
- **Gallery**: images readers swipe through, one at a time. Some browsers, such as Chrome and Edge, add arrows and a dot for each image; in others, the edge of the next one shows there is more. Each has a description for someone who can't see it and, if you like, a caption.
- **Steps**: numbered instructions that read down the page. Each step needs a picture, its description, and a caption saying what to do. Readers see the number, the instruction and the picture beside it, or under it on a phone. A title, such as Folding a crane, appears above the steps. Use Steps for something readers do in order, and a gallery for photos they look through.

Turning Post blocks off leaves all of it on the page as plain text, lists and images.

## Contents

With **Post blocks** on, **Insert → Contents** puts a list of the post's headings where you place it, each a link to its section. **Deepest heading level** sets how far it goes: 2 lists only the main sections, 3 (the default) or 4 add the smaller headings inside them. The list follows your headings as you rename or move them. Headings inside a **Details** answer aren't listed. In email and feeds, the links open the post on the web at that section.

## Before and after

With **Post blocks** on, **Insert → Compare** takes two images, each with a description and a short label such as Before or After. Readers move a divider across them, with a slider, a finger or the arrow keys. Use two photos of the same shape: the second is cropped to the first one's shape. Without JavaScript, on paper, in email and in feeds, readers see the two images one after the other, labelled, and email and feeds link to the post to use the divider.

## Recipes

With **Post blocks** on, **Insert → Recipe** asks for a name, how many it serves, the ingredients, the method and, if you like, a photo, the preparation and cooking times in minutes, and notes. Give each ingredient its quantity and unit separately, such as 250 and g, or 1/2 with no unit, so readers can scale it. Leave the quantity empty for things like salt to taste; they stay as written.

Readers get the recipe as a card, with **Jump to recipe** at the top of the post. They can change how many it serves, and the quantities follow from the ones you wrote. **Print the recipe** opens it on a page of its own, ready to print. Email and feed readers get the whole recipe, with a link to print or scale it on the web.

**Short name** names the print page, such as `lemon-cake`. Leave it empty and it's made from the name when you save; after that it stays the same even if you rename the recipe. Two recipes on your site can't share one: if you copy a post with a recipe, give the copy's recipe a new short name.

## Places and events

Save your shop, venue or office once under **Site settings** → **Features** → **Post blocks** → **Places**: its name, address, phone, email and opening hours for each day, in 24-hour time. Hours that run past midnight, such as 18:00 to 01:00, belong to the day they start. Under **Changes to these hours**, add holidays and other days with different hours; leave a day's hours empty to say it's closed. Give each place a **Short name**, such as `hall`.

With **Post blocks** on, **Insert → Place** shows a saved place in a post or page: its address, a phone number readers can tap to call, directions in OpenStreetMap, Apple Maps or Google Maps, the week's hours and coming changes. Every post shows the place as it's saved now, so change the hours once and every old post follows. Your home page also tells search engines about each saved place.

**Insert → Event** asks for a title, when it starts and ends, and if you like, a place (a saved place's short name, or an address), a price, a tickets link and a description. Times are in the place's time zone, or the site's. Readers get the event with **Add to calendar**, **Google Calendar** and **Tickets**. Once the event ends, the site rebuilds by itself within a few minutes, and the card says **This event has passed**, without those links. Each event costs one rebuild, about 2 minutes of your build time. **Calendar id** is made for you: keep it, so calendars that added the event update; if you copy a post with an event, clear the copy's id.

## Simulations

With **Post blocks** on, **Insert → Simulation** puts a small interactive page of your own in a post: a model, a game, a drawing that moves. It asks for:

- **HTML file**: one web page with its code, pictures and data all inside it, up to 10 MB. It can't load anything from the internet, so copy in any library it needs.
- **Picture**: what readers see until they start it, and what email and feed readers get. A screenshot works well.
- **Description**: what the picture shows and what readers can try, for someone who can't see it.
- **Height**: how tall it is, in pixels.

Readers press **Start the simulation**, and nothing from the file loads before that. It runs sealed off from your site: it can't read or change the page, your readers' cookies or their other tabs. In some browsers it could still send out a reader's IP address and anything they type into the simulation, so only add files you wrote or trust. The editor's preview shows only the picture; publish, or build the site on your computer, to try it. If you publish the post, anyone can open and copy the file.

## Blocks other people made

With **Post blocks** on, the **Blocks** page in the editor's menu adds new kinds of block to your **Insert** menu. A block is one text file whose name ends in `.block.html`: a list of tour dates, a quiz, a timetable. Anyone can make one, and so can an AI assistant.

1. Open **Blocks**. Under **Add a block**, choose the file. If you have the block as text, open **Paste a block instead**, paste it and press **Check this block**.
2. Look at what it shows you: who made it, its licence, what you'll fill in, an example in your site's own style, and any parts your site leaves out because they aren't allowed.
3. Press **Add this block**, then **Publish Changes**.
4. After about 2 minutes, reload the editor. The block is in the **Insert** menu.

Most blocks have no code of their own. They can only arrange your words and pictures inside their own box, and they can't load anything from other sites or change the rest of your page.

**Some blocks run code**, such as a calculator or a game. The page says so and asks whether you trust whoever made it, because the code is theirs. It starts only when a reader presses **Start**, in a frame sealed off from your site: it can't read or change your page, your readers' cookies or their other tabs. In some browsers it could still send out a reader's IP address and anything they type into the block. It can also keep their device busy while it runs. Your privacy page tells readers about it. These blocks also ask you for a **Picture** and a **Description**, which readers see until they press Start, and which email and feed readers get. Publish one in an unlisted post to try it.

**To update a block**, add the newer file the same way. If one of your posts wouldn't fit the new version, the page names it and saves nothing. Change those posts first, or keep the version you have. Blocks never update by themselves.

**To remove a block**, press **Remove** on its card. You see every post and page that uses it. Their words stay, and show as a plain list until you edit them. Add the block again to bring it back.

If something goes wrong:

- **"This block can't be added"** lists the mistakes and their lines. Send them to whoever made the block.
- **"Something else was saved to your site just now"** means nothing was changed. Look again, then press the button again.
- **"GitHub didn't answer"** means it wasn't saved. Try again in a minute.
- **"Sign in to the editor"** means your sign-in ended. Sign in, then open the page again.

Some cards say **From a module your site's developer added**. Use those blocks like any other. Only your developer can change or remove them.

To make a block of your own, see [Making a block](blocks.md).

## Code: file names, marked lines and tabs

With **Post blocks** on, a code block can show more. Switch the body to Markdown mode and write these after the code block's language:

- `title="app.js"` shows a file name above the code.
- `{2,4-6}` marks lines 2 and 4 to 6. `ins={3}` and `del={5}` show line 3 as added and line 5 as removed, with a + and a −.
- `tab="npm"` on code blocks that follow one another turns them into tabs, up to eight. Readers pick a tab to see its code.

Readers also get a **Copy** button above each code block. If the build can't read what you wrote, it says so, and the code shows without these extras.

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
| **Navigation** | The links in the header and footer |
| **Newsletter** | The email provider and its details, the sender, the test address, the **Subscribe box** heading and text, the welcome email and the consent notice readers see |
| **Features** | Math, the signals for search engines and AI crawlers, and the addresses frames may come from |
| **Redirects** | Old addresses to send to new ones |
| **Layout** | What your home page shows, section by section |
| **Custom CSS** | Your own CSS, for changes **Design** doesn't cover |

The **Subscribe box** heading is the first thing readers see in the box at the end of every post and on your subscribe page, so say why someone would subscribe, such as "Letters from the harbour, every Friday". The text under it can say what they get and how often. Left empty, the heading reads "Subscribe to" and your site's name.

### Your design

**Design**, in the editor's menu, is where you choose how your whole site looks. Your choices are on the left. On the right is a preview of your own home page, posts and archive, on a laptop, a large screen or a phone, in light or dark. Nothing changes on your site until you save and publish.

**To choose a look:**

1. Open **Design** and choose a look from the list. The preview changes at once.
2. Press **Save**. The look's label says **Saved, not on your site yet**.
3. Press **Publish Changes** in the bar at the top of the editor. About 2 minutes later, every page has the new look.

| Look | What it's like |
| --- | --- |
| **Literary** | Quiet and centred, for stories and poems |
| **Editorial** | Large headlines and cards, like a magazine |
| **Photographic** | Pictures first, with a column at the side |
| **Fieldbook** | Ruled and labelled, like a notebook |
| **Original** | One plain column, just the words |

A site that had its own colours and fonts before looks arrived is on **Original**, and stays there until you choose another. Your posts don't change with the look. To go back, choose **Original**, save and publish: your earlier settings are all still there.

**To make a look of your own,** choose the look closest to what you want and change any setting. Give it a name, press **Save as my look**, then publish. Your look joins the list, and the one you started from stays as it was. There are two quicker ways to start:

- **Mix a new look** makes one at random. Press **Mix again** until you like one.
- **Use my colours and fonts** puts your present colours and fonts into the look you're trying.

**The settings are in groups.** **Layout**, **Fonts and sizes** and **Colours** are for the whole site. **Home**, **Posts**, **Covers** and **Archive** are each for one kind of page. When you use a setting, the preview turns to a page and screen where it shows. If none of your posts has what it needs, such as a tall cover, you see an example that isn't on your site.

**Fonts.** Every look starts with fonts your readers already have, which load nothing. Under **Fonts and sizes** you can pick one from a list, or choose **Another font…** and type the name of any font on [fontsource.org](https://fontsource.org) or [fonts.google.com](https://fonts.google.com). Pages with an added font open a little slower. While you try a font, your browser gets it from Fontsource. Once you publish, it's part of your own site, and your readers' browsers ask no one else for it.

**Colours.** If a colour is hard to read on its background, the screen says so and offers the nearest one that works. You can still save your own.

**Custom CSS** stays on in every look. Look through the preview after you change looks, because a rule written for one may not suit another.

**Themes.** If your developer installed themes, **Original** starts with **Theme**. Choose one, save and publish, and the whole site takes it on. The colours, fonts and sizes you changed yourself stay; everything else follows the theme. **Default** brings Shinuchi's own design back.

### Covers in a look

A look arranges the top of each post by the shape of its cover. A wide cover may run across the page, while a tall one, such as a phone photo held upright, stands beside the title. Covers are never cropped there, and on a phone the picture and title always stack. **Design** → **Covers** sets what each shape does, or one way for every post.

To arrange one post differently, open its **Post settings** and choose an **Opening**. Your choice stays with the post when you change looks. **Opening** appears once a look is on your site and you've reloaded the editor. It isn't there on **Original**, or when **Covers** is set to one way for every post.

### Your home page

**Site settings** → **Layout** sets what your home page shows, top to bottom. Until you save it, the home page shows your title and tagline, your latest posts and the subscribe box. On **Original**, **Design** → **Layout** → **Home page** picks how the posts are listed.

To start, choose a preset under **Start from a preset**. The preview shows it straight away. Select **Save** to use it, and its sections fill the list, ready for you to change:

| Preset | What it shows | Good for |
| --- | --- | --- |
| **Journal** | An intro, your 10 latest posts as a list, then the subscribe box | Essays and letters |
| **Grid** | An intro, 12 posts as cards with their covers, then the subscribe box | Posts with cover images |
| **Index** | An intro, then 30 posts as titles and dates | Many short posts |
| **Magazine** | Your newest post large, beside its cover, then 9 cards and the subscribe box | Posting now and then, with covers |
| **Sections** | An intro, a featured post, a row of 4 posts for each of your three most-used tags, then the subscribe box | Series or topics |
| **Gallery** | Your newest post with its title over its cover, then 12 cards | Photos, art and other image-led work |

With a look on, the look draws every section in its own style, so the sections' **Style** choices aren't shown and presets differ only in what they show and in what order. On **Original**, each section has its own style.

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
