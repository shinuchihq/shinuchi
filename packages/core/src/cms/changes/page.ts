// The Changes page's HTML at /admin/changes/ (CP-0028; Writer and CMS tab, Changes page). The build
// writes it with the repository, the branch the editor saves to and the one the site publishes from.
// browser/changes.ts does the rest.
import type { BlocksPageInput } from '../blocks/page.js';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

export function changesPage({
  siteTitle,
  repo,
  branch,
  live,
  folder,
  waits,
}: BlocksPageInput & { live: string }): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Changes – ${escapeHtml(siteTitle)}</title>
<link rel="stylesheet" href="/admin/admin-page.css">
<link rel="stylesheet" href="/admin/changes/changes.css">
<script type="module" src="/admin/editor-look.js"></script>
<script type="module" src="/admin/preview/changes.js"></script>
</head>
<body>
<main id="changes" data-repo="${escapeHtml(repo)}" data-branch="${escapeHtml(branch)}" data-live="${escapeHtml(live)}" data-folder="${escapeHtml(folder)}"${waits ? ' data-waits' : ''}>
<h1>Changes</h1>
<p id="message" role="alert" hidden></p>
<p id="intro" hidden>You have saved these, but readers can’t see them yet. <strong>Undo</strong> puts one back to how it is on your site now. To put them all live, select <strong>Publish Changes</strong> at the top.</p>
<ul id="list" class="list" aria-label="Saved changes" hidden></ul>
<p id="all-row" hidden><button type="button" id="all" class="quiet"></button></p>
<div id="done"><p id="status" role="status" tabindex="-1">Looking for your changes…</p><button type="button" id="put-back" class="quiet" hidden>Put it back</button></div>
<section id="drafts" aria-labelledby="drafts-title" hidden>
<h2 id="drafts-title">Drafts</h2>
<p>Readers won’t see these, even after you publish.</p>
<ul id="draft-list" class="list" aria-labelledby="drafts-title"></ul>
</section>
</main>
<dialog id="dialog" aria-labelledby="dialog-title">
<h2 id="dialog-title"></h2>
<div id="dialog-body"></div>
<p id="dialog-status" role="alert" hidden></p>
<div class="buttons">
<button type="button" id="dialog-go"></button>
<button type="button" id="dialog-cancel" class="quiet" autofocus></button>
</div>
</dialog>
</body>
</html>
`;
}
