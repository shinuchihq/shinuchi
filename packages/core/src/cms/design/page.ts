// The Design screen's HTML at /admin/design/ (CP-0023; Writer and CMS tab, Design screen). The build
// writes it with the repository, the branch the editor saves to, and whether saves wait for Publish
// Changes. browser/design.ts does the rest.
import type { BlocksPageInput } from '../blocks/page.js';

const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** A radio button that looks like one part of a bar. */
const choice = (name: string, value: string, label: string, checked = false): string =>
  `<label><input type="radio" name="${name}" value="${value}"${checked ? ' checked' : ''}><span>${label}</span></label>`;

export function designPage({ siteTitle, repo, branch, folder, waits }: BlocksPageInput): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Design – ${escapeHtml(siteTitle)}</title>
<link rel="stylesheet" href="/admin/admin-page.css">
<link rel="stylesheet" href="/admin/design/design.css">
<script type="module" src="/admin/editor-look.js"></script>
<script type="module" src="/admin/preview/design.js"></script>
</head>
<body>
<main id="design" data-repo="${escapeHtml(repo)}" data-branch="${escapeHtml(branch)}" data-folder="${escapeHtml(folder)}"${waits ? ' data-waits' : ''}>
<h1>Design</h1>
<p id="message" role="alert" hidden></p>
<p id="status" role="status" tabindex="-1">Reading your design…</p>
<div id="screen" hidden>
<form id="controls" aria-label="Design" autocomplete="off">
<fieldset id="looks">
<legend>Look</legend>
<button type="button" id="mix" aria-describedby="mix-hint"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h3.5c5 0 6 10 11 10H21M3 17h3.5c1.7 0 2.9-1.1 3.9-2.6M13.6 9.6C14.6 8.1 15.8 7 17.5 7H21M18 4l3 3-3 3M18 14l3 3-3 3"/></svg><span id="mix-label">Mix a new look</span></button>
<p id="mix-hint" class="hint">A surprise every time, and always readable. It’s yours once you name and save it.</p>
<div id="look-list"></div>
<button type="button" id="mine" class="quiet">Use my colours and fonts</button>
</fieldset>
<div id="notes"></div>
<div id="groups"></div>
<div id="saving">
<p id="name-row" hidden><label for="name">Name of your look</label><input type="text" id="name" maxlength="64" aria-describedby="name-problem"></p>
<p id="name-problem" class="problem" role="alert" hidden></p>
<div class="buttons">
<button type="submit" id="save" disabled>Save</button>
<button type="button" id="undo" class="quiet" disabled>Undo changes</button>
<button type="button" id="delete" class="quiet" hidden>Delete this look</button>
</div>
</div>
</form>
<section id="preview" aria-label="Preview">
<div id="views">
<fieldset><legend>Page</legend>${choice('page', 'home', 'Home', true)}${choice('page', 'post', 'Post')}${choice('page', 'archive', 'Archive')}</fieldset>
<fieldset><legend>Screen</legend>${choice('screen', 'laptop', 'Laptop', true)}${choice('screen', 'large', 'Large screen')}${choice('screen', 'phone', 'Phone')}</fieldset>
<fieldset><legend>Colours</legend>${choice('scheme', 'light', 'Light', true)}${choice('scheme', 'dark', 'Dark')}</fieldset>
<div id="sample-row" hidden><label for="sample">Post</label><select id="sample"></select></div>
</div>
<p id="showing" class="unseen" role="status"></p>
<div id="stage"><iframe id="frame" title="Your site in this design" sandbox="allow-same-origin"></iframe></div>
<p class="hint">Your published posts. The preview turns to the page and screen where a setting shows. Nothing changes on your site until you save.</p>
</section>
</div>
</main>
</body>
</html>
`;
}
