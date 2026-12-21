// A writing-focused post form (CP-0018 A4; Writer and CMS tab, Admin page). While writing a post,
// only Title, Subtitle and Body show; every other field sits behind a "Post settings" button placed after the
// body. Sveltia has no field group that keeps its fields flat in the saved file (its object widget
// nests them: sveltiacms.app/en/docs/fields/object), and the front matter is frozen (§7.2), so this
// changes only the page: Sveltia's own nodes are never moved or removed.
//
// The button sets data-shell-writing on <html> while the settings are folded away, and
// shell-admin.css hides the other fields then. A field with an error stays in view, so a save that
// Sveltia refuses always shows why. The choice is kept in localStorage for the next post. A mutation
// observer puts the button back whenever Sveltia draws the form again.

const KEY = 'shell-post-settings';
/** status.ts's OPEN_POST_SETTINGS: a check that refuses a save asks for the settings to open. */
const OPEN_EVENT = 'shell-open-post-settings';
const BODY = "section.field[data-key-path='body']";
const BUTTON_CLASS = 'shell-post-settings';

/** Whether an address shows the post editor: a new post or an existing one. */
export function isPostEditor(hash: string): boolean {
  return /^#\/collections\/posts\/(new|entries\/)/.test(hash);
}

function readOpen(): boolean {
  try {
    return localStorage.getItem(KEY) === 'open';
  } catch {
    return false;
  }
}

function writeOpen(open: boolean): void {
  try {
    localStorage.setItem(KEY, open ? 'open' : 'closed');
  } catch {
    // Storage can be blocked; the choice then lasts for this page only.
  }
}

/** The root attribute and every button's state, for the current address and choice. */
export function apply(root: Document, hash: string, open: boolean): void {
  const editing = isPostEditor(hash);
  root.documentElement.toggleAttribute('data-shell-writing', editing && !open);
  if (!editing) return;
  for (const body of root.querySelectorAll<HTMLElement>(BODY)) {
    let button = body.nextElementSibling;
    if (!(button instanceof HTMLButtonElement) || !button.classList.contains(BUTTON_CLASS)) {
      button = root.createElement('button');
      button.setAttribute('type', 'button');
      button.className = BUTTON_CLASS;
      const label = root.createElement('span');
      label.textContent = 'Post settings';
      const detail = root.createElement('span');
      detail.className = 'detail';
      detail.textContent = 'Draft, publish time, tags, cover, email';
      button.append(label, detail);
      body.insertAdjacentElement('afterend', button);
    }
    const expanded = String(open);
    if (button.getAttribute('aria-expanded') !== expanded)
      button.setAttribute('aria-expanded', expanded);
  }
}

export function writingMode(): void {
  let open = readOpen();
  let queued = false;
  const run = (): void => {
    queued = false;
    apply(document, location.hash, open);
  };
  const queue = (): void => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(run);
  };
  document.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target === null || target.closest(`button.${BUTTON_CLASS}`) === null) return;
    open = !open;
    writeOpen(open);
    run();
  });
  document.addEventListener(OPEN_EVENT, () => {
    if (open) return;
    open = true;
    writeOpen(open);
    run();
  });
  new MutationObserver(queue).observe(document.body, { childList: true, subtree: true });
  addEventListener('hashchange', queue);
  queue();
}
