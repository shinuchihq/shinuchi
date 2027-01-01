---
id: mpm5lokcopli86h8y3zqscc8rn
title: Adding blocks to a post
subtitle: Charts, recipes, menus and more, and how to add a block of your own
date: 2026-11-14T08:00
draft: false
tags:
  - guide
---

A block is a ready-made part of a post, such as a chart, a recipe or a menu. You fill in a form, and your site draws it. This post shows some of them and how to add each one.

When you're done with it, delete it, or turn **Draft** on to take it off your site and keep it in the editor for reference.

## Add a block while you write

1. In [your editor](/admin/), open a post and click in its **Body**, on an empty line where the block should go.
2. Open the **Insert** menu above the Body and choose a block.
3. Fill in its form and select **Insert**. The preview beside the form shows the block as readers will see it.

In the Body, a block shows as a small box with a dashed edge. Select the box to open its form again. There, **Update** keeps your changes and **Remove** takes the block out.

If you can't see **Insert**, the cursor is in a code block. Click in ordinary text and it comes back.

## Blocks that come with your site

### Chart

```block chart
type: bar
x: Month
y: Loaves baked
description: Loaves baked each month, rising from 12 in January to 31 in March.
data: |-
  Jan,12
  Feb,18
  Mar,31
  Apr,27
```

**How:** choose **Insert** → **Chart**, name the two axes, and paste two columns from a spreadsheet. **Description** says what the chart shows, for people who can't see it.

### Explorer

```block explorer
mode: values
description: Change the number of loaves to see how much flour you need. Two loaves need 1,000 g.
sliders:
  - name: loaves
    label: Loaves
    min: 1
    max: 10
    step: 1
    start: 2
formulas:
  - label: Flour, in grams
    formula: loaves * 500
```

**How:** choose **Insert** → **Explorer**, add a slider with a short name, then a formula that uses that name.

### Details

```block details
items:
  - title: Can I freeze the bread?
    body: Yes, for up to **three months**. Slice it first.
  - title: Can I use wholemeal flour?
    body: Yes. Add a little more water.
```

**How:** choose **Insert** → **Details**, and add a title and some text for each question.

### Button

```block button
label: See all posts
href: /archive/
```

**How:** choose **Insert** → **Button**, and give it a label and a link.

### Menu

```block menu
sections:
  - title: Lunch
    items:
      - name: Lentil soup
        description: With a slice of sourdough
        price: $6
        tags:
          - vegan
      - name: Cheese toastie
        price: $7
        tags:
          - vegetarian
```

**How:** choose **Insert** → **Menu**, add a section, then its items. Readers can pick a tag to see only the items that have it.

### Recipe

```block recipe
name: Everyday loaf
id: everyday-loaf
servings: 8
prepMinutes: 20
cookMinutes: 35
ingredients:
  - items:
      - quantity: 500
        unit: g
        item: strong white flour
      - quantity: 320
        unit: ml
        item: warm water
      - quantity: 7
        unit: g
        item: dried yeast
      - quantity: 2
        unit: tsp
        item: salt
steps:
  - Mix everything and knead for ten minutes.
  - Leave it somewhere warm until it doubles in size, about an hour.
  - Shape it, leave it for 30 minutes more, then bake it at 220 °C for 35 minutes.
```

**How:** choose **Insert** → **Recipe**. Give each ingredient its quantity and unit separately, so it changes with the number of servings.

### The rest

- **Compare**: two images with a divider readers drag.
- **Contents**: a list of the post's headings, each a link.
- **Event**: a date and place readers can add to their calendar.
- **Gallery**: images readers swipe through.
- **Place**: a shop or venue, with its hours and directions. Save it first under **Site settings** → **Features** → **Post blocks** → **Places**.
- **Simulation**: an interactive page of your own.
- **Steps**: images shown one at a time.

## Add a block of your own

You can add blocks that you, someone else or an AI assistant made. A block is one text file. Try it with this one, which lists opening times:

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

1. Select **Copy** above it, or copy everything from the first `---` to `</style>`.
2. In the editor, open **Blocks** in the top bar. Under **Add a block**, open **Paste a block instead**, paste the text and select **Check this block**. If you have the block as a file, choose the file instead.
3. Look at the example it shows you, then select **Add this block**.
4. Select **Publish Changes**. About 2 minutes later, reload the editor.
5. Open a post and choose **Insert** → **Opening times**.

The **Blocks** page lists every block you've added and the posts that use it, and it's where you remove one.

To make your own, start from [Making a block](https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/blocks.md). You can also give that page to an AI assistant and tell it what you want.
