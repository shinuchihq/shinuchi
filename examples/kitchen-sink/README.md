# Kitchen sink

The example site with every 1.0 feature switched on (§6.1). CI builds it, runs `shinuchi check`
and the end-to-end tests against it, and Workers Builds deploys it, at
https://shinuchi-kitchen-sink.gk01.workers.dev until `demo.shinuchi.dev` exists.

| What                                                                                                                             | Where                                |
| -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| A figure, a table, footnotes, inline and display math, a callout, code, a task list, a cover, tags, an alias and a test email    | `src/content/posts/reference-post/`  |
| Two authors, a video card, strikethrough, an autolink, nested and numbered lists, a break, a small heading, raw HTML and a quote | `src/content/posts/field-notes/`     |
| An unlisted post, which the manifest names only by a hash (D28)                                                                  | `src/content/posts/unlisted-note/`   |
| A draft with its test switch on, for the draft-privacy check                                                                     | `src/content/posts/draft-privacy/`   |
| A post published by the schedule (F-SCHEDULE)                                                                                    | `src/content/posts/scheduled-check/` |
| A page, and a page in the wide layout                                                                                            | `src/content/pages/`                 |
| Math, a redirect, header and footer links, a social link and the test address                                                    | `src/settings/`                      |
| Two themes to choose from in the editor, neither chosen                                                                          | `src/themes/`                        |
| A rule in `custom.css`                                                                                                           | `src/styles/custom.css`              |

The newsletter stays off here: its From address must be on the site's own domain, which this
`workers.dev` address isn't. The M4 field tests run it on a test site of their own.
