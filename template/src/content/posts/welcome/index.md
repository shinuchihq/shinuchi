---
id: 37c18apz95nfi09kyffwar91qy
title: Welcome to your new site
subtitle: Everything a post can hold, and how to make each part in the editor
date: 2026-11-14T09:00
draft: false
tags:
  - welcome
  - guide
cover: ./lake.webp
coverAlt: A lake at dusk below a ridge of hills, the sky orange above and blue below
---

This is your site's first post. It shows everything a post can hold, and under each part it says how to make it. Read it here, then open it in [your editor](/admin/), at `/admin` on your site, to see how it's made.

When you're done with it, delete it, or turn **Draft** on to take it off your site and keep it in the editor for reference.

## Finding the tools

Most of what follows comes from the toolbar above the **Body**. Its buttons show icons; rest the pointer on one to see its name.

- The first menu, marked ¶, is **Text Style Options**. It turns a line into a paragraph, a heading, a list, a quote or a code block.
- **Bold**, **Italic**, **Strikethrough**, **Code** and **Link** format the words you select.
- **Insert Table**, **Insert Horizontal Rule** and **Image** add a table, a section break or a picture, and the **Insert** menu adds a formula.

A few things are typed in Markdown, a plain-text way of writing formatting. Select **Edit in Markdown**, the last button on the toolbar, to switch, and select it again to switch back.

## Headings

The heading above, "Headings", is the largest kind a post can have. The post's title is the only heading bigger than it.

### A smaller heading

#### The smallest heading

**How:** put the cursor in a line, open **Text Style Options** and choose **Heading 2**, **Heading 3** or **Heading 4**. In Markdown, start the line with `##`, `###` or `####` and a space.

## Words

You can write in **bold**, in _italics_, ~~struck through~~, or as `code`, for a file name or a command.

**How:** select the words, then select **Bold**, **Italic**, **Strikethrough** or **Code**. In Markdown: `**bold**`, `_italics_`, `~~struck~~` and `` `code` ``.

## Links

A link sits in the text, like this [guide to Markdown](https://www.markdownguide.org/basic-syntax/), and shows in your accent colour. An address on its own becomes a link too: https://www.markdownguide.org

**How:** select the words, select **Link**, paste the address and select **Insert Link**. In Markdown: `[the words](https://example.com)`.

## Lists

- A bulleted list
- Another item
    - An item inside an item

1. A numbered list
2. Counts for you

- [x] A checklist
- [ ] With items still to do

**How:** in **Text Style Options**, choose **Bulleted List**, **Numbered List** or **Task List**. In Markdown, start a line with `- `, `1. ` or `- [ ] `, and indent by four spaces to put an item inside another.

## Quotes and callouts

> A quote stands apart from the text around it.

> [!TIP]
> A callout is a quote with a label, a mark and a colour of its own.

> [!WARNING]
> There are five kinds: `NOTE`, `TIP`, `IMPORTANT`, `WARNING` and `CAUTION`.

**How:** for a quote, choose **Block Quote** in **Text Style Options**. For a callout, switch to Markdown and type `> [!TIP]` on the quote's first line, then `> ` and your text on the next.

## Footnotes

A claim can point to its source.[^1] The note goes at the foot of the post, or near its paragraph in most looks, with a link back to where you were.

**How:** in Markdown, type `[^1]` after the claim, and on a line of its own at the end, `[^1]: ` and the note.

## Tables

| Plan | Contacts | Price |
| --- | ---: | ---: |
| Free | 1,000 | $0 |
| Paid | 50,000 | $20 |

**How:** select **Insert Table**, choose the rows and columns, then type. The **Tab** key moves to the next cell. To line a column's numbers up on the right, switch to Markdown and change its `---` under the header to `---:`.

## Images

![The same lake, as a figure in the text](./lake.webp "A caption sits under the picture")

An image alone in its paragraph shows as a figure, with a caption under it. The picture at the top of this post is its **Cover image**.

**How:** select **Image**, upload a picture or choose one, and fill in **Alt Text**, which tells people who can't see it what it shows. Whatever you put in **Title** becomes the caption.

## Videos

https://www.youtube.com/watch?v=aqz-KE-bpKQ

A YouTube or Vimeo link on a line of its own becomes a card with the video's picture and title. Readers select it to watch on YouTube, so your page stays fast and private.

**How:** paste the link on an empty line, with nothing else on it.

## Code

```js
const greeting = 'Hello';
console.log(`${greeting}, reader`);
```

**How:** in **Text Style Options**, choose **Code Block**, then choose its language so the code is coloured.

## Math

A formula can sit inside a sentence, like $e^{i\pi} + 1 = 0$, or on a line of its own:

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

**How:** open **Insert**, choose **Inline formula** or **Formula**, and type the formula in TeX. In Markdown, put it between `$` signs, or between `$$` lines for its own line. Math is turned on under **Site settings** → **Features** → **Math**.

## A box that opens

<details>
<summary>Select this to open it</summary>

Hidden until the reader asks, for a spoiler, a long aside, or an answer.

</details>

**How:** switch to Markdown, then type `<details>`, then `<summary>` with the label and `</summary>`, then your text, then `</details>`, each on its own line.

## A section break

***

The line above marks a break between sections.

**How:** select **Insert Horizontal Rule**. In Markdown, type `***` on a line of its own.

## Post settings

Below the **Body**, select **Post settings** to see the rest:

- **Tags** group posts. This post has two, `welcome` and `guide`; the first shows as the small label above the title, and each has its own page listing its posts.
- **Cover image** and **Cover description** set the picture at the top and on social media.
- **Draft** and **Publish time** decide when a post goes live.
- **Send as email** sends it to your subscribers once your newsletter is set up.

The writer's guide, linked from your repository's README, covers the rest.

[^1]: Like this one. Select the arrow to go back.
