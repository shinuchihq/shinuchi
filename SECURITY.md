# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately through GitHub: on this repository, choose **Security**,
then **Report a vulnerability**
([direct link](https://github.com/shinuchihq/shinuchi/security/advisories/new)). Please don't
open a public issue.

Within 30 days of a report, we either release a fix or publish an advisory that explains the
problem and how to protect your site.

## Supported versions

| Version                           | Gets fixes                                      |
| --------------------------------- | ----------------------------------------------- |
| Newest minor of the current major | Yes                                             |
| The previous major                | Security fixes for 6 months after the new major |
| Anything older                    | No                                              |

Every version before 1.0.0 is a release candidate for testing, and none is supported for real sites.

## Scope

The packages in this repository (`@shinuchi/core`, `@shinuchi/worker`, `@shinuchi/providers` and
`@shinuchi/cli`) and the starter site in `template/`. A writer's own site settings, content and
Cloudflare, GitHub and email accounts are the writer's to secure; the guides explain the defaults.
