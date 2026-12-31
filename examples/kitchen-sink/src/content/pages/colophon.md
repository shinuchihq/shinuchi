---
title: Colophon
draft: false
description: How this example is made, on a wide page.
layout: wide
---

This page uses the wide layout. The site is built by Astro with the `@shinuchi/core` integration, served as static files by Cloudflare, and edited at `/admin` with Sveltia CMS.

| Part | Where it runs | What it costs |
| --- | --- | --- |
| Pages, feeds and images | Cloudflare's static assets | Nothing, at any traffic |
| Sign-in, subscriptions and sends | One Worker | Nothing, within the Free plan |
| Subscribers | D1 | Nothing, within the Free plan |

```block explorer
mode: values
description: Double a number.
sliders:
  - name: n
    label: Number
    min: 0
    max: 10
    step: 0.5
    start: 3
formulas:
  - label: Double
    formula: n * 2
```
