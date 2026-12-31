---
id: pm3fqk7c2xw5ze4tb6nd3ryla2
title: The reference post
subtitle: An image, a table, footnotes and math, as the M1 exit asks
date: 2026-11-02T09:00
draft: false
visibility: public
authors:
  - ada
tags:
  - reference
  - examples
cover: ./lake.webp
coverAlt: A lake at dusk below a ridge of hills, the sky orange above and blue below
aliases:
  - old-reference-post
email:
  send: true
  test: true
---

This post holds every kind of content M1 has to render: a figure, a table, footnotes and math.[^why]
It also costs $5 and $10 to print, which stays prose rather than becoming a formula.

```block contents
```

# A first section

Here is the lake again, as a figure with a caption:

![The same lake, reused as a figure](./lake.webp "Morning at the lake, looking west")

## A table

| Plan | Contacts | Price |
| --- | ---: | ---: |
| Resend free | 1,000 | $0 |
| Kit free | 10,000 | $0 |

## Math

Euler's identity, inline: $e^{i\pi} + 1 = 0$. And on a line of its own:

$$
\int_0^1 x^2 \, dx = \frac{1}{3}
$$

> [!TIP]
> Callouts work too, with a title and their own content.

```js
const answer = 6 * 7;
```

With Post blocks on, code can name its file, mark lines, and show added and removed lines:

```js title="answer.js" {1} ins={2} del={3}
const answer = 6 * 7;
console.log(answer);
console.log('forty-two');
```

Code blocks side by side with a `tab` become tabs:

```sh tab="npm"
npm install
```

```sh tab="pnpm"
pnpm install
```

- [x] Render the post
- [ ] Deploy it

[^why]: Because the Delivery plan's M1 acceptance names exactly these.
