---
id: zpf6fdf5zuyzuchh4fqeue6xlh
title: Field notes
subtitle: Two authors, a video card and the rest of the dialect
date: 2026-11-14T08:00
draft: false
updated: 2026-11-14T09:30
authors:
  - ada
  - ben
tags:
  - examples
  - dialect
description: The parts of the Markdown dialect the reference post leaves out, written by two authors.
---

This post covers what the reference post leaves out: a video link, ~~struck text~~, a bare link such as https://example.com, nested lists and raw HTML.

A video link alone on its line becomes a card that links out, with no player on the page:

https://www.youtube.com/watch?v=aqz-KE-bpKQ

## Lists

- Packing
    - A notebook
    - Two pencils
- Leaving

1. Read the map
2. Walk

***

#### A small heading

<details>
<summary>Raw HTML, kept as written</summary>
<p>Scripts would be removed here, and frames load only from the origins under Site settings → Features.</p>
</details>

> A plain quote, which stays a quote.

```block chart
type: bar
x: Day
y: Visitors
description: Visits rose.
data: |-
  Mon,2
  Tue,5
```

## Visiting

Post blocks that need no script: questions readers open, a button, a menu they can filter, photos to swipe through and steps to follow.

```block details
items:
  - title: Can I bring a friend?
    body: Yes, **one** friend. [Directions](/about/)
  - title: Is it free?
    body: Yes.
```

```block button
label: Book a table
href: /about/
```

```block menu
sections:
  - title: Lunch
    items:
      - name: Soup
        description: Lentil
        price: £4
        tags:
          - vegan
          - seasonal
      - name: Toast
        description: Rye
        price: £3
        tags:
          - vegan
      - name: Pie
        description: Apple
        price: £5
```

```block gallery
images:
  - image: ./lake.webp
    alt: A lake at dawn
    caption: Day one
  - image: ./hill.webp
    alt: A green hill under a pale sky
    caption: Day two
```

```block stepper
title: Finding the lake
steps:
  - image: ./hill.webp
    alt: A green hill under a pale sky
    caption: Climb the hill
  - image: ./lake.webp
    alt: A lake at dawn
    caption: Walk down to the water
  - image: ./hill.webp
    alt: The same hill, seen from the water
    caption: Look back at the hill
```

The hall's open day is still to come; the autumn fair has passed, so its card says so.

```block event
id: open2030
title: Open day
start: 2030-06-01T10:00
end: 2030-06-01T16:00
place: hall
price: Free
tickets: https://tickets.example.com/open-day
description: Tours of the hall, every hour on the hour.
```

```block event
id: fair2026
title: Autumn fair
start: 2026-10-03T10:00
end: 2026-10-03T17:00
place: The Barn, Hill Road
price: £5
tickets: https://tickets.example.com/autumn-fair
```

```block place
```

## From a module

A module of the site can add blocks too:

```block almanac/references
sources:
  - title: The planting year
    by: A. Gardener
    url: https://example.com/planting-year
  - title: A field guide to hedges
```
