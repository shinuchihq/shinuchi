// Astro's processor imports Prism's highlighter even though the site colours code with Shiki. Prism
// expects a page as it loads, and inside a worker it answers every message itself, so the preview's
// bundle puts this in its place (Writer and CMS tab, Preview pane).
export function runHighlighterWithAstro(): never {
  throw new Error('The CMS preview colours code with Shiki, as the site does, not Prism.');
}
