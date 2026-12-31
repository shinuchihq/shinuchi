# Contributing to Shinuchi

Thank you for helping. Shinuchi is built to a written design that the maintainers keep, so every
change bigger than a fix starts with an issue.

## Before you start

- Open an issue first for anything bigger than a fix, so we can agree on the approach before you
  write code.
- The promises, the public interfaces and the budgets are frozen for 1.x: the content format, the
  URLs, the settings, the Worker's API, the database schema, and the provider and module contracts,
  with no JavaScript on pages and no outside requests. A change to one goes through a Change
  Proposal, which the maintainers write with you in the issue. The owner decides.
- Everything else is internal, and changes through an ordinary pull request that keeps
  `pnpm check` passing.

## References in the code

Comments and commit messages cite the design: `§9.4` is one of its sections, and `CP-0016` is a Change
Proposal, a recorded decision. The design isn't public, so you can't look these up, and you don't need
to: the comment itself should say what matters. If one doesn't, that's a bug, so ask in an issue.

## Setting up

- Node 24, as `.node-version` says, and the pnpm version in `package.json` → `packageManager`.
- Run `pnpm install`, then `pnpm check`. A change is done only when `pnpm check` passes.
- Every dependency is pinned to an exact version, and pnpm installs no release younger than 7 days.

## Commits

- Use Conventional Commits, such as `feat(worker): confirm endpoint`.
- Sign off every commit with `git commit -s`. This adds a `Signed-off-by:` line with your name and
  email, certifying the Developer Certificate of Origin below. CI fails a pull request with a
  commit whose sign-off does not match its author. If you forgot, run
  `git rebase --signoff main` and push with `--force-with-lease`.
- Never commit secrets or real email addresses. Tests use `example.com`.

## The licence of what you send

You keep the copyright to what you contribute, and give it under
[Apache-2.0](LICENSES/Apache-2.0.txt). That is the licence the sign-off below refers to. It lets your
work be released as part of Shinuchi, which is under the [Functional Source License](LICENSING.md) from
version 1.1, and under other terms later.

## Pull requests

Say what changed and why, the decisions you took, the checks you ran, and anything left open.

## Developer Certificate of Origin

```text
Developer Certificate of Origin
Version 1.1

Copyright (C) 2004, 2006 The Linux Foundation and its contributors.

Everyone is permitted to copy and distribute verbatim copies of this
license document, but changing it is not allowed.


Developer's Certificate of Origin 1.1

By making a contribution to this project, I certify that:

(a) The contribution was created in whole or in part by me and I
    have the right to submit it under the open source license
    indicated in the file; or

(b) The contribution is based upon previous work that, to the best
    of my knowledge, is covered under an appropriate open source
    license and I have the right under that license to submit that
    work with modifications, whether created in whole or in part
    by me, under the same open source license (unless I am
    permitted to submit under a different license), as indicated
    in the file; or

(c) The contribution was provided directly to me by some other
    person who certified (a), (b) or (c) and I have not modified
    it.

(d) I understand and agree that this project and the contribution
    are public and that a record of the contribution (including all
    personal information I submit with it, including my sign-off) is
    maintained indefinitely and may be redistributed consistent with
    this project or the open source license(s) involved.
```
