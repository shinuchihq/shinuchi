---
id: xojbkzsxz2kupdedzyfomh6yoa
title: An unlisted note
subtitle: Reachable by its address, and listed nowhere
date: 2026-11-13T09:00
draft: false
visibility: unlisted
---

This post has an address but appears in no list, feed or sitemap. The public manifest names it only by a hash of its address (D28), so the URL guard can still protect it.

Move the divider to compare the two photos. The second is cropped to the first one's shape.

```block compare
images:
  - image: ./lake.webp
    alt: A lake at dawn
    label: Lake
  - image: ./hill.webp
    alt: A green hill under a pale sky
    label: Hill
```

The same two, the other way round:

```block compare
images:
  - image: ./hill.webp
    alt: A green hill under a pale sky
    label: Hill
  - image: ./lake.webp
    alt: A lake at dawn
    label: Lake
```

Two recipes, each scaled from the servings it was written for:

```block recipe
name: Lemon drizzle cake
id: lemon-cake
image: ./lake.webp
alt: A lake at dawn, standing in for a photo of the cake
servings: 4
prepMinutes: 15
cookMinutes: 45
ingredients:
  - items:
      - quantity: 250
        unit: g
        item: self-raising flour
      - quantity: 1/2
        item: lemon
      - item: salt to taste
  - group: For the drizzle
    items:
      - quantity: 1 1/2
        unit: tbsp
        item: icing sugar
steps:
  - Heat the oven to 180 °C.
  - Mix everything and bake for 45 minutes.
notes: Keeps for three days in a tin.
```

```block recipe
name: Lemonade
servings: 2
ingredients:
  - items:
      - quantity: 1
        item: lemon
      - quantity: 500
        unit: ml
        item: cold water
steps:
  - Squeeze the lemon into the water and stir.
```

Toss some coins and watch the share of heads settle near a half:

```block simulation
file: ./coins.html
still: ./coins.png
description: An empty bar and a button that tosses ten coins. The bar fills to the share of heads.
height: 260
```

What a florist might show, from a block file of its own:

```block rosehip/in-season
flowers:
  - name: Ranunculus
    price: £3 a stem
    photo: ./coins.png
    alt: An empty bar, standing in for a photo of ranunculus
    note: Until the end of March
  - name: Anemone
    price: £2.50 a stem
```

And a quiz, twice, to show that two copies don't get in each other's way:

```block rosehip/quiz
question: Which of these is a ranunculus?
choices:
  - text: The buttercup
    right: true
  - text: The daisy
percent: 64
why: Buttercups are **wild ranunculus**.
asked: 2027-03-12
```

```block rosehip/quiz
question: When do anemones flower?
choices:
  - text: In spring
    right: true
  - text: In August
```

Two blocks with their maker's own code, each with its own values, sealed off from this page:

```block rosehip/bouquet
still: ./bouquet.png
description: Two flowers with a number of stems beside each, and the total price below.
height: 220
currency: £
flowers:
  - name: Ranunculus
    price: 3
  - name: Anemone
    price: 2.5
wrap: 4
```

```block rosehip/bouquet
still: ./bouquet.png
description: Three flowers with a number of stems beside each, and the total price below.
height: 260
currency: €
flowers:
  - name: Tulip
    price: 1.2
  - name: "</script><script>document.title='broken out'</script>"
    price: 2
  - name: Rose
    price: 4
```
