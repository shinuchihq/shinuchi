// Get started and the subscriber tools open inside the editor, in a same-origin frame
// (registerCustomPage; Writer and CMS tab, Admin page). This gives them the editor's look: its light
// or dark theme, which follows the editor's own Appearance setting rather than the system's, and its
// colours and type, copied from the CSS variables Sveltia sets on the editor's <html>. A page opened
// on its own keeps the system's theme and admin-page.css's own colours, and gets a link to the editor,
// where the menu and Publish Changes are. Each page loads this module beside its script.

/** The Sveltia variables admin-page.css reads, each with a fallback of its own. */
const VARIABLES = [
  '--sui-font-family-default',
  '--sui-primary-foreground-color',
  '--sui-secondary-foreground-color',
  '--sui-primary-background-color',
  '--sui-secondary-background-color',
  '--sui-tertiary-background-color',
  '--sui-primary-border-color',
  '--sui-secondary-border-color',
  '--sui-control-background-color',
  '--sui-control-border-color',
  '--sui-primary-accent-color',
  '--sui-primary-accent-color-text',
  '--sui-primary-accent-color-inverted',
  '--sui-focus-ring-color',
] as const;

export function followEditor(win: Window = window): boolean {
  let editor: HTMLElement;
  try {
    if (win.parent === win) return false;
    editor = win.parent.document.documentElement;
  } catch {
    return false; // another origin's frame: keep the system's look
  }
  const own = win.document.documentElement;
  own.dataset.framed = '';
  const copy = (): void => {
    const theme = editor.dataset.theme;
    if (theme === 'dark' || theme === 'light') own.dataset.theme = theme;
    else delete own.dataset.theme;
    const style = win.parent.getComputedStyle(editor);
    for (const name of VARIABLES) {
      const value = style.getPropertyValue(name).trim();
      if (value === '') own.style.removeProperty(name);
      else own.style.setProperty(name, value);
    }
  };
  copy();
  // Sveltia changes the theme by setting attributes on its <html>, at once and without a reload.
  new MutationObserver(copy).observe(editor, { attributes: true });
  return true;
}

/** The way from a page opened on its own to the editor. */
function linkToEditor(): void {
  const nav = document.createElement('nav');
  const link = document.createElement('a');
  nav.className = 'to-editor';
  nav.ariaLabel = 'Editor';
  link.href = '/admin/';
  link.textContent = 'Back to the editor';
  nav.append(link);
  document.body.prepend(nav);
}

if (typeof document !== 'undefined' && !followEditor()) linkToEditor();
