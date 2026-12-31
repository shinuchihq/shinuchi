// The Blocks page's HTML at /admin/blocks/ (CP-0008; Writer and CMS tab, Blocks page). The build
// writes it with what only the build knows: the repository, the branch the editor saves to, and
// whether saves wait for Publish Changes. browser/blocks.ts does the rest.
const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c] ?? c);

/** How a writer makes a block of their own. */
const GUIDE = 'https://github.com/shinuchihq/shinuchi/blob/main/docs/guides/blocks.md';

export interface BlocksPageInput {
  siteTitle: string;
  repo: string;
  branch: string;
  /** The site's folder in its repository, such as `sites/blog/`, or ''. */
  folder: string;
  /** Saves wait for Publish Changes (CP-0020). */
  waits: boolean;
}

export function blocksPage({ siteTitle, repo, branch, folder, waits }: BlocksPageInput): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Blocks – ${escapeHtml(siteTitle)}</title>
<link rel="stylesheet" href="/admin/admin-page.css">
<link rel="stylesheet" href="/admin/blocks/blocks.css">
<script type="module" src="/admin/editor-look.js"></script>
<script type="module" src="/admin/preview/blocks.js"></script>
</head>
<body>
<main id="blocks" data-repo="${escapeHtml(repo)}" data-branch="${escapeHtml(branch)}" data-folder="${escapeHtml(folder)}"${waits ? ' data-waits' : ''}>
<h1>Blocks</h1>
<p>To use a block, open a post or page, click in its <strong>Body</strong> where the block should go, and choose the block from the <strong>Insert</strong> menu above it.</p>
<p id="message" role="alert" hidden></p>
<p id="status" role="status" tabindex="-1">Reading your blocks…</p>
<section id="yours" aria-labelledby="yours-title" hidden>
<h2 id="yours-title">Your blocks</h2>
<p id="yours-empty" hidden>You haven’t added any blocks yet.</p>
<ul id="yours-list" class="cards"></ul>
<div id="missing" hidden>
<h3>Missing blocks</h3>
<p>Your posts and pages use these, but your site doesn’t have them. Their words show as a plain list until you add the block again.</p>
<ul id="missing-list"></ul>
</div>
<button type="button" id="refresh" class="quiet">Check again</button>
</section>
<section id="add" aria-labelledby="add-title" hidden>
<h2 id="add-title">Add a block</h2>
<p>A block is one text file, made by you or someone else. You see what it does before anything is saved. <a href="${GUIDE}" target="_blank" rel="noopener">How to make one</a></p>
<label for="file">Block file</label>
<input type="file" id="file" accept=".html,text/html">
<details>
<summary>Paste a block instead</summary>
<form id="paste">
<label for="pasted">The whole text of the file</label>
<textarea id="pasted" rows="8" spellcheck="false" autocomplete="off" required></textarea>
<button type="submit">Check this block</button>
</form>
</details>
<div id="problems" role="alert" tabindex="-1" hidden></div>
<div id="from-gallery" hidden>
<h3 id="gallery-title">From the gallery</h3>
<p id="gallery-status" role="status"></p>
<p id="gallery-filter" hidden><label for="category">Category</label> <select id="category"></select></p>
<ul id="gallery" class="cards" aria-labelledby="gallery-title"></ul>
</div>
</section>
<section id="included" aria-labelledby="included-title" hidden>
<h2 id="included-title">Blocks that come with Shinuchi</h2>
<ul id="included-list" class="cards"></ul>
</section>
</main>
<dialog id="dialog" aria-labelledby="dialog-title">
<h2 id="dialog-title" tabindex="-1"></h2>
<div id="dialog-body"></div>
<p id="dialog-status" role="alert" hidden></p>
<div class="buttons">
<button type="button" id="dialog-cancel" class="quiet">Cancel</button>
<button type="button" id="dialog-go"></button>
</div>
</dialog>
</body>
</html>
`;
}
