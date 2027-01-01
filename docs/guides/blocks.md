# Making a block

A block is something you add to a post by filling in a form: a list of tour dates, a quiz, a price calculator. This guide shows how to make your own, for your site or for anyone's. To add a block someone else made, see [Blocks other people made](writer.md#blocks-other-people-made).

There are three kinds. Start with the first; most blocks need no more.

| Kind | What it is | You need to know | Who can add it |
| --- | --- | --- | --- |
| [Template](#a-template-block) | One text file of HTML and CSS, with places for the writer's words. No code | A little HTML and CSS | Any writer, in the editor |
| [Sealed](#a-block-with-its-own-code) | One text file holding a whole HTML page with its own scripts, which runs in a frame cut off from everything | JavaScript | Any writer who trusts you |
| [Module](#a-module) | An npm package that draws blocks while the site is built | TypeScript and Astro | Whoever edits the site's code |

If you want something interactive in one post only, you don't need a block. Write it as an ordinary web page in one file, and add it with [**Insert → Simulation**](writer.md#simulations).

## Your first block

You need your own site, with **Post blocks** on under **Site settings** → **Features**. There's nothing to install. This is a whole block, a timeline:

````html
---
format: shell-block
version: 1
name: my/timeline
title: Timeline
description: Dates down the side, and what happened next to each one.
author: Your name
license: CC0-1.0
tier: template
fields:
  - name: moments
    label: Moments
    widget: list
    fields:
      - { name: when, label: When, widget: string }
      - { name: what, label: What happened, widget: string }
example:
  moments:
    - { when: "1969", what: People walk on the Moon. }
    - { when: "1977", what: Voyager 1 leaves for the stars. }
---
<ol class="line">
  {{#moments}}
  <li><strong>{{when}}</strong> {{what}}</li>
  {{/moments}}
</ol>

<style>
  .line {
    list-style: none;
    padding-inline-start: var(--shell-space-4);
    border-inline-start: 3px solid var(--shell-color-accent);
  }
</style>
````

1. Copy it into any text editor and change `my` in `my/timeline` to your own name, in lowercase letters, digits and hyphens. Put your name after `author` too.
2. In your site's editor, open **Blocks** in the top bar, then **Paste a block instead**. Paste it and press **Check this block**. You see the form's fields and the example in your site's style.
3. Press **Add this block**, then **Publish Changes**. About 2 minutes later, reload the editor.
4. Open a post, click in its **Body** and choose **Insert** → **Timeline**. Fill in the form and press **Insert**.

Now change it. To give each moment a longer story, add a field under `what`:

```yaml
      - { name: story, label: Story, widget: markdown, required: false }
```

Then show it, just before `</li>`:

```html
{{#story}}<div>{{story}}</div>{{/story}}
```

Paste the whole file in again and check it. Because the name is the same, it replaces the first one, and the posts that use it keep working.

## A template block

This one has an optional field and a note. To send a block to someone, save it as a file whose name ends in `.block.html`, such as `opening-times.block.html`:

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

- **The top part** says what the block is and lists its **fields**, which become the writer's form. `name` is your name and the block's, in lowercase letters, digits and hyphens. The [kinds of field](#kinds-of-field) are below.
- **`example`** is what a writer sees before adding the block. Use real-looking words and fill in every field at least once.
- **`{{day}}`** shows a value. `{{#days}}…{{/days}}` repeats for each item, or shows once when there is a value. `{{^hours}}…{{/hours}}` shows when there isn't.
- **The style** is one `<style>` element, up to 4 KB when compressed. It can only style your block. Use the site's own values, such as `var(--shell-color-accent)` and `var(--shell-space-4)`, so the block suits every site it lands on.

There are no scripts, forms, buttons or frames, and nothing loads from another site. Sites leave out what isn't allowed, and the Blocks page tells the writer what was left out. Aim for nothing.

### Kinds of field

Every field needs a `name`, a `label` and a `widget`. Any field can also have a `hint`, which shows under it in the form, and `required: false`, which lets the writer leave it empty.

| `widget` | What the writer gets | You can also set |
| --- | --- | --- |
| `string` | One line of text | `default` |
| `text` | Several lines of plain text | `default` |
| `markdown` | Text with bold, links and lists | `default` |
| `number` | A number | `min`, `max`, `default`, and `value_type: int` for whole numbers only |
| `boolean` | A switch | `default` |
| `select` | A menu of choices | `options: [Small, Large]`, which it must have, and `default` |
| `datetime` | A date and time | `time_format: false` for a day without a time, and `default` |
| `image` | A picture. Use `{{photo}}` as the `src` of an `<img>`, and a `string` field for its `alt` text | |
| `list` | As many items as they like, each with the same `fields` | `fields`, which it must have, and `min` and `max` items |
| `object` | A group of `fields` under one heading | `fields`, which it must have |

A file can have up to 60 fields, and a template block's file can be up to 64 KB.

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

Set `tier: sealed`, and make everything after the second `---` a complete HTML page, from `<!doctype html>` to `</html>`, with its scripts and styles inside it. This one is a dice the reader can roll:

````html
---
format: shell-block
version: 1
name: my/dice
title: Dice
description: A dice readers can roll, with as many sides as you choose.
author: Your name
license: CC0-1.0
tier: sealed
fields:
  - { name: sides, label: Sides, widget: number, value_type: int, min: 2, max: 100 }
example:
  sides: 6
---
<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width">
    <title>Dice</title>
    <style>
      :root { color-scheme: light dark; font: 1.25rem system-ui; }
      body { display: grid; place-content: center; justify-items: center; min-height: 90vh; }
      output { font-size: 5rem; }
      button { font: inherit; padding: 0.75rem 2rem; }
    </style>
  </head>
  <body>
    <output id="face">?</output>
    <button id="roll">Roll</button>

    <script type="application/json" id="shell-settings"></script>
    <script>
      const settings = JSON.parse(document.getElementById('shell-settings').textContent);
      const face = document.getElementById('face');
      document.getElementById('roll').onclick = () => {
        face.textContent = 1 + Math.floor(Math.random() * settings.sides);
      };
    </script>
  </body>
</html>
````

The writer's values arrive in the element with the id `shell-settings`, which the page must hold once, empty, exactly as it is here. `JSON.parse` turns it into an object with a property for each field, so the field `sides` is `settings.sides`. A block without fields can leave both lines out.

To write one of your own:

1. Start with the page alone, without the part between the hyphens. Save it as `dice.html`, put test values in the element, such as `{"sides":6}`, and open the file in your browser. Change it and reload until it works.
2. Empty the element again, and put the part between the hyphens above the page, with a field for each value.
3. Add it on the **Blocks** page, as you did with [your first block](#your-first-block). The page says it runs code and asks whether you trust its maker.
4. Insert it in an unlisted post, with a picture and a description, then publish and press **Start**. The editor's preview shows only the picture.

What to know:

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
