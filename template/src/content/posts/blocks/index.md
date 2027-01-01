---
id: mpm5lokcopli86h8y3zqscc8rn
title: What can a post do?
subtitle: Crash two galaxies, drain a harbour and play a harp. Then make something of your own
date: 2026-11-14T08:00
draft: false
tags:
  - guide
---

Most posts are words and pictures. Yours can also be places people play.

Almost everything on this page is a **block**, added from the editor's **Insert** menu. Go on, press the picture.

## Crash two galaxies

```block simulation
file: ./galaxies.html
still: ./galaxies.webp
description: Two glowing spiral galaxies, one blue and one pink, whose arms have just begun to cross.
height: 560
```

Those are 16,000 stars, and your browser works out where each one goes as you watch. Drag to fly around them. Then change the aim and crash them again.

**Add one:** choose **Insert** → **Simulation**, then add a picture and one HTML file. Someone who codes can make the file for you, and so can an AI assistant. It runs sealed off from your site, and only once a reader presses it.

## Play something

```block simulation
file: ./harp.html
still: ./harp.webp
description: A harp with 15 glowing strings against a night sky. Some of the strings are moving.
height: 480
```

Press the picture, then drag across the strings. This one makes a sound. Nothing was recorded: your browser plucks each string with arithmetic.

## Drain a harbour

```block compare
images:
  - image: ./harbour-high.webp
    alt: A harbour at moonrise. Five fishing boats float beside a quay lined with colourful houses, and the sea laps near the top of the wall.
    label: Moonrise, high tide
  - image: ./harbour-low.webp
    alt: The same harbour at midnight. The sea has gone, the boats lean on the mud, and green weed covers the bare wall.
    label: Midnight, low tide
```

Drag the divider, and six hours go by. Use it for a kitchen before and after, a street then and now, or a photo and its edit.

**Add one:** choose **Insert** → **Compare**, then add two pictures of the same size.

## Move the Moon

```block explorer
mode: plot
description: Two days of tides, in metres. With the Sun and Moon in line, the sea rises about 1.75 m and falls as far, twice a day. Turn the Sun to 90 degrees and the tide shrinks to less than half.
xMin: 0
xMax: 48
yMin: -2.5
yMax: 2.5
sliders:
  - name: moon
    label: Distance to the Moon, thousand km
    min: 356
    max: 406
    step: 2
    start: 384
  - name: angle
    label: Angle between the Sun and the Moon
    min: 0
    max: 90
    step: 5
    start: 0
formulas:
  - label: The tide
    formula: 1.2 * (384 / moon)^3 * cos(pi * x / 6.21) + 0.55 * cos(pi * x / 6.21 - pi * angle / 90)
  - label: The Sun's share
    formula: 0.55 * cos(pi * x / 6.21 - pi * angle / 90)
```

Bring the Moon closer and the sea climbs. Turn the Sun out of line and the two pull against each other. You've just explained spring and neap tides without writing a paragraph.

**Add one:** choose **Insert** → **Explorer**, add a slider, then type a formula that uses it. It can draw a curve, colour a map or work out a number, such as the price of a job.

## Fold a paper boat

```block stepper
title: Folding a paper boat
steps:
  - image: ./boat-1.webp
    alt: A tall sheet of orange paper with a fold line across the middle.
    caption: Start with any sheet of paper, standing tall. Fold it in half, top to bottom.
  - image: ./boat-2.webp
    alt: The folded sheet, with its two top corners about to fold down to the middle.
    caption: Fold the two top corners down so they meet in the middle.
  - image: ./boat-3.webp
    alt: A house shape, with a loose strip along the bottom.
    caption: Fold the bottom strip up, one layer in front and one behind. Tuck in the corners that stick out.
  - image: ./boat-4.webp
    alt: A triangle with a band along its base, like a paper hat.
    caption: You have a hat. Open it from underneath, and keep pulling the front and back apart until it lies flat as a square.
  - image: ./boat-5.webp
    alt: A square standing on one corner, with a fold line across its middle.
    caption: Fold the bottom corner up to the top. Turn it over and do the same on the back.
  - image: ./boat-6.webp
    alt: A smaller triangle with an opening along its base.
    caption: Open this one from underneath too, and flatten it into a smaller square.
  - image: ./boat-7.webp
    alt: A small square standing on one corner, split down the middle, with its two halves about to be pulled apart.
    caption: Hold the two loose points at the top and gently pull them apart.
  - image: ./boat-8.webp
    alt: An orange paper boat floating on the sea at dusk, in front of a full Moon.
    caption: There she goes. She floats, until the paper gets wet.
```

Your readers see one step at a time, so they can keep folding. Use it for a repair, a recipe or a dance.

**Add one:** choose **Insert** → **Steps**, then add pictures in order, each with a caption saying what to do.

## Put a date in someone's calendar

```block event
title: Total eclipse of the Moon
start: 2028-12-31T15:07
end: 2028-12-31T18:36
timezone: UTC
price: Free, like all eclipses
description: The Moon turns red on New Year's Eve. The red part lasts from 16:16 to 17:28 UTC. You can see it from Europe, Africa, Asia and Australia, wherever the Moon is up.
```

That one is real, and the links work. Your own might be a gig, a class or a book launch.

**Add one:** choose **Insert** → **Event**.

## Hang a few pictures

```block gallery
images:
  - image: ./sky-aurora.webp
    alt: Green and violet curtains of light over snowy mountains, mirrored in a lake.
    caption: The northern lights
  - image: ./sky-saturn.webp
    alt: Saturn, tilted, with its rings casting a shadow on the planet.
    caption: Saturn, dressed for dinner
  - image: ./sky-comet.webp
    alt: A comet with a blue tail and a wide golden one, above a small sailing boat on a calm sea at dusk.
    caption: A comet has two tails, one of gas and one of dust
  - image: ./sky-trails.webp
    alt: Stars drawn out into circles above a pine forest and a snowy cabin with its lights on.
    caption: Four hours of stars, and somebody still awake
```

One big picture at a time, for a portfolio, a trip or a shop window. Readers swipe, or press the arrows if their browser shows them.

**Add one:** choose **Insert** → **Gallery**, then add up to 30 pictures.

## Ask a question

```block starter/quiz
question: You move to Jupiter. How long is your day?
choices:
  - text: About 10 hours
    right: "true"
  - text: About 24 hours
  - text: About a month
why: Jupiter is the biggest planet and it also spins the fastest. The chart below has the others.
```

This block didn't come with Shinuchi. It's one small text file in your site, and **you can add as many of these as you like**. Yours could be a timeline, a price list or a family tree.

**Add one:** open **Blocks** in the editor's top bar and choose a block file, or paste one.

## Show the numbers

```block chart
type: bar
x: Planet
y: Hours in a day
description: A day on Jupiter lasts 9.9 hours, and on Saturn 10.7. Earth and Mars take the longest here, at 24 and 24.7.
data: |-
  Earth,24
  Mars,24.7
  Jupiter,9.9
  Saturn,10.7
  Neptune,16.1
```

**Add one:** choose **Insert** → **Chart** and paste two columns from a spreadsheet. The numbers are NASA's, and every chart lets your readers check them.

## Feed people

```block recipe
name: Midnight hot chocolate
id: midnight-hot-chocolate
servings: 2
prepMinutes: 2
cookMinutes: 6
ingredients:
  - items:
      - quantity: 500
        unit: ml
        item: whole milk
      - quantity: 80
        unit: g
        item: dark chocolate, chopped
      - quantity: 2
        unit: tsp
        item: sugar
      - quantity: 1
        item: cinnamon stick
      - item: a pinch of salt
steps:
  - Warm the milk with the cinnamon until it steams. Don't let it boil.
  - Take it off the heat and lift out the cinnamon.
  - Whisk in the chocolate and sugar until it's smooth, then add the salt.
```

Friends coming to see the eclipse? Change **Serves** to 12 and the shopping list follows.

```block menu
sections:
  - title: The Night Kitchen
    items:
      - name: Star-gazer's soup
        description: Roast pumpkin, ginger and coconut
        price: $7
        tags:
          - vegan
          - gluten-free
      - name: Crescent rolls
        description: Warm, with salted butter
        price: $4
        tags:
          - vegetarian
      - name: Half-moon dumplings
        description: Mushroom and chive, pan-fried
        price: $9
        tags:
          - vegan
      - name: Eclipse cake
        description: Dark chocolate with a blood orange centre
        price: $6
        tags:
          - vegetarian
          - gluten-free
```

**Add one:** choose **Insert** → **Recipe** or **Menu**. Your readers can print the recipe on its own, or tick **vegan** to see only what they can eat.

## Keep a secret until they ask

```block details
items:
  - title: When galaxies collide, do the stars hit each other?
    body: Almost never. The stars are so far apart that two galaxies can pass right through each other. It's **gravity** that pulls them out of shape.
  - title: Is that what will happen to ours?
    body: It might. The Andromeda galaxy is heading roughly our way, but not for **billions of years**.
  - title: Did this page track me?
    body: No. Everything on it came from this site. There are no trackers and no cookies.
```

**Add one:** choose **Insert** → **Details**, for questions, answers and spoilers.

## Show your working

```js title="moon.js" tab="JavaScript" {2}
const DAY = 24 * 60 * 60 * 1000;
const MONTH = 29.530588; // days from one new Moon to the next
const newMoon = Date.UTC(2000, 0, 6, 18, 14);

const age = ((Date.now() - newMoon) / DAY) % MONTH;
console.log(`The Moon is ${age.toFixed(1)} days old.`);
```

```python title="moon.py" tab="Python" {3}
from datetime import datetime, timezone

MONTH = 29.530588  # days from one new Moon to the next
new_moon = datetime(2000, 1, 6, 18, 14, tzinfo=timezone.utc)

age = (datetime.now(timezone.utc) - new_moon).total_seconds() / 86400 % MONTH
print(f"The Moon is {age:.1f} days old.")
```

It works. Copy one and try it tonight. The writer's guide shows how to add tabs, file names and marked lines.

## Now make yours

1. Open a post in the editor and click in its **Body**, on an empty line.
2. Open the **Insert** menu and choose a block.
3. Fill in its form and select **Insert**. The preview shows it as your readers will see it.

Try the smallest one first. This is a **Button**, and all it needs is a label and a link:

```block button
label: Open the editor
href: /admin/
```

There are two more to find: **Contents** lists a long post's headings, and **Place** gives a shop its opening hours and directions.

To make a block nobody has thought of yet, give [Making a block](https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/blocks.md) to an AI assistant and say what you want.

This post is yours too. Keep it, take it apart to see how it's made, or delete it.
