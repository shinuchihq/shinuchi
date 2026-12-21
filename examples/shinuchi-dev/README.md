# shinuchi.dev

The project's own site, built with Shinuchi like any writer's site. Its pages are the guides:
`scripts/guides.mjs` turns each `docs/guides/<name>.md` into `src/content/pages/<name>.md` before
every build, so the guides stay in one place and read the same on GitHub.

- `pnpm --filter shinuchi-dev build` builds it; the upstream `pnpm check` builds it and runs the
  static site checks, so a broken link between guides fails CI.
- It deploys with Workers Builds from this folder: build command `pnpm build`, deploy command
  `pnpm run deploy`.
