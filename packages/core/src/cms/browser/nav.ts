// The collection's New button names what it makes: New Post, New Page, New Author, New Tag (M5.9;
// Writer and CMS tab, Admin page). Sveltia's button says only New, and no setting changes it.
//
// The button is found by its keyboard shortcut, Cmd or Ctrl+E, which Sveltia gives only that button
// and which doesn't depend on the editor's language. Its own text is left alone, because Sveltia
// owns those nodes: the name goes into data-shell-label, which shell-admin.css draws in place of the
// text, and into aria-label, so the name a screen reader or voice control uses is the one on screen.
// The button's collection comes from the address, #/collections/<name>. A mutation observer puts
// the name back whenever Sveltia draws the button again.

const BUTTON = "button[aria-keyshortcuts$='+E']";

/** The collection an address shows, or undefined. */
export function collectionOf(hash: string): string | undefined {
  const name = /^#\/collections\/([^/?]+)/.exec(hash)?.[1];
  return name === undefined ? undefined : decodeURIComponent(name);
}

/** Names each New button on the page for the collection shown. */
function nameButtons(root: ParentNode, label: string | undefined): void {
  for (const button of root.querySelectorAll<HTMLButtonElement>(BUTTON)) {
    if (label === undefined) continue;
    if (button.getAttribute('aria-label') !== label) button.setAttribute('aria-label', label);
    // On a phone the button is a round icon with no text, which keeps its icon only.
    const drawn = button.querySelector(':scope > .label') !== null;
    if (drawn && button.dataset.shellLabel !== label) button.dataset.shellLabel = label;
  }
}

export function nameNewButtons(labels: Record<string, string>): void {
  let queued = false;
  const apply = (): void => {
    queued = false;
    const name = collectionOf(location.hash);
    nameButtons(document, name === undefined ? undefined : labels[name]);
  };
  const queue = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(apply);
  };
  new MutationObserver(queue).observe(document.body, { childList: true, subtree: true });
  addEventListener('hashchange', queue);
  queue();
}
