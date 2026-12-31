# Making a block

A block is something a writer adds to a post by filling in a form: a list of tour dates, a quiz, a price calculator. This guide is for making one that other people's sites can use. To add a block someone else made, see [Blocks other people made](writer.md#blocks-other-people-made).

There are three kinds. Start with the first; most blocks need no more.

| Kind | What it is | Who can add it |
| --- | --- | --- |
| Template | One text file of HTML and CSS, with places for the writer's words. No code | Any writer, in the editor |
| Sealed | One text file holding a whole HTML page with its own scripts, which runs in a frame cut off from everything | Any writer who trusts you |
| Module | An npm package that draws blocks while the site is built | Whoever edits the site's code |

## A template block

Save this as `opening-times.block.html`:

````html
---
format: shell-block
version: 1
name: rosehip/opening-times
title: Opening times
description: A line for each day, with a note underneath.
author: Rosehip Flowers
license: CC0-1.0
tier: template
fields:
  - name: days
    label: Days
    widget: list
    fields:
      - { name: day, label: Day, widget: string }
      - { name: hours, label: Hours, widget: string, required: false, hint: Leave empty for closed }
  - { name: note, label: Note, widget: string, required: false }
example:
  days:
    - { day: Saturday, hours: 9 to 4 }
    - { day: Sunday }
  note: Closed on bank holidays.
---
<dl class="days">
  {{#days}}
  <div>
    <dt>{{day}}</dt>
    <dd>{{#hours}}{{hours}}{{/hours}}{{^hours}}Closed{{/hours}}</dd>
  </div>
  {{/days}}
</dl>
{{#note}}<p>{{note}}</p>{{/note}}

<style>
  .days div { display: flex; gap: var(--shell-space-4); }
  .days dt { min-width: 7rem; font-weight: 700; }
</style>
````

- **The top part** says what the block is and lists its **fields**, which become the writer's form. `name` is your name and the block's, in lowercase letters, digits and hyphens. The widgets are `string`, `text`, `markdown`, `number`, `boolean`, `select`, `datetime`, `image`, `list` and `object`.
- **`example`** is what a writer sees before adding the block. Use real-looking words and fill in every field at least once.
- **`{{day}}`** shows a value. `{{#days}}…{{/days}}` repeats for each item, or shows once when there is a value. `{{^hours}}…{{/hours}}` shows when there isn't.
- **The style** is one `<style>` element, up to 4 KB when compressed. It can only style your block. Use the site's own values, such as `var(--shell-color-accent)` and `var(--shell-space-4)`, so the block suits every site it lands on.

There are no scripts, forms, buttons or frames, and nothing loads from another site. Sites leave out what isn't allowed, and the Blocks page tells the writer what was left out. Aim for nothing.

### Add it to your site and check it

1. On a site of your own, turn on **Post blocks** under **Site settings** → **Features**, and publish the change.
2. In the editor, open **Blocks** in the top bar and choose the file. You can also open **Paste a block instead**, paste the text and press **Check this block**. Fix every mistake and every part your site leaves out, until it lists none.
3. Press **Add this block**, then **Publish Changes**. About 2 minutes later, reload the editor.
4. Open an unlisted post, click in its **Body** and choose your block from the **Insert** menu. Look at it on a phone, in light and dark, and with long words and empty fields.
5. Move through it with the Tab key alone, and turn on your device's screen reader.
6. Send yourself the post as a test email.

Things that catch people out:

- **Email and feed readers get your words without your CSS.** Anything you hide with CSS shows there. A quiz whose answers are only hidden by its style gives them away, so put answers under a heading of their own, or in a `<details>`.
- **Your HTML must be complete.** Close every element, and put a list item only in a list. Otherwise the site refuses the file.
- **Tables scroll sideways by themselves** on a narrow screen, inside a box the site adds, so don't style the table's parent.
- **Ids are renamed** in each copy, and `for`, `aria-labelledby` and `#` links follow. Styles can't select an id; use a class.

### A new version

Send people the new file. Their site checks every post that uses the block before it saves, and refuses a version that would break one. So add new fields as `required: false`, keep the names of old ones, and don't drop a choice from a `select`. If you must change more than that, give the block a new name.

## A block with its own code

Set `tier: sealed`, and make everything after the second `---` a complete HTML page, from `<!doctype html>` to `</html>`, with its scripts and styles inside it. The writer's values arrive in one element, which the page must hold once, empty:

````html
<script type="application/json" id="shell-settings"></script>
<script>
  const settings = JSON.parse(document.getElementById('shell-settings').textContent);
</script>
````

- **It loads and sends nothing.** Fonts, pictures and libraries go inside the file. The browser blocks everything else, so there's no `fetch`, no storage and no way to reach the post around it.
- **It starts when a reader presses Start.** Until then, and in email, feeds and print, they see the picture and description the writer gives. Those two fields and the height are added for you. A sealed block can't have picture fields of its own.
- **A value the writer left empty isn't there**, so check before you use it.
- **Support the keyboard and dark mode yourself.** `:root { color-scheme: light dark; }` is a good start.
- **Keep your code readable.** People are asked to trust it, and most will only do so if someone can read it.

## A module

A module can do anything the site's build can: fetch a book's cover, number references, load a small script. That is also why writers can't add one from the editor. It is an npm package, or a folder in the site, whose default export is a `ShellModule`:

```ts
import { fileURLToPath } from 'node:url';
import type { ShellModule } from '@shinuchi/core';

const file = (name: string) => fileURLToPath(new URL(name, import.meta.url));

const almanac: ShellModule = {
  name: 'almanac',
  settingsKey: 'almanac',
  degrade: 'Beds show what was written in them as a plain list.',
  blocks: [
    {
      kind: 'bed',
      title: 'Flower bed',
      description: 'How many plants fit a bed.',
      fields: [
        { name: 'plant', label: 'Plant', widget: 'string' },
        { name: 'spacing', label: 'Spacing, in cm', widget: 'number', min: 5, max: 60 },
      ],
      component: file('./Bed.astro'),
      email: file('./BedEmail.astro'),
      clientJs: { entry: file('./bed.client.ts'), maxBytes: 1024 },
    },
  ],
};

export default almanac;
```

The site passes it to `shell({ modules: [almanac] })` and turns it on with `"almanac": { "enabled": true }` in `src/settings/features.json`. A post then uses `almanac/bed`.

- **`component`** gets each value as a prop named after its field: a number as a number, a boolean as true or false, a list as an array of objects, and everything else as text. An optional field left empty isn't passed. Values that don't fit the fields never reach it.
- **`fields`** take the same settings as a block file's, apart from the widgets `image` and `markdown`.
- **`email`** draws the email and feed version. Put every style in `style` attributes. Scripts are taken out, and relative links are made whole. Without it, those readers get the values as a plain list.
- **`clientJs`** loads only on pages that hold this kind, once however many there are. It is bundled into one file with everything it imports. `maxBytes` is its limit when compressed, and all the blocks on a page share 16 KB; `shinuchi check` fails over either. The component must make sense without the script.
- **Styles.** A `<style>` in the component joins the CSS of every post, which has a limit of 15 KB, so keep it small.
- **Outside addresses** a script or frame uses at read time must be in the module's `origins`. They then join the site's security policy and its privacy page. Better to have none.
- **When the component throws**, that block shows its values as a plain list, the build warns with the post and line, and the rest of the site publishes. The same list shows when the module is off or gone, so nothing written is lost.
- Two blocks with one name stop the build, as do a missing file and a field setting that isn't known.

## Making one with an AI assistant

Give it this page and what you want, and ask for one block file. Then do the checks above yourself. Read the code of a sealed block before you ask anyone else to trust it.
