// CP-0007: a Copy button on each code block of a page with Post blocks on. It appears only where the
// Clipboard API can write after a click (https://developer.mozilla.org/en-US/docs/Web/API/Clipboard/writeText),
// copies the code as written (marks, titles and other tabs aren't part of it) and says so once done.
const DONE_MS = 2000;
// Undefined outside secure contexts, whatever the DOM types say.
const clipboard = navigator.clipboard as Clipboard | undefined;
if (typeof clipboard?.writeText === 'function') {
  for (const pre of document.querySelectorAll('.shell-prose pre.astro-code')) {
    const code = pre.querySelector('code');
    if (code === null) continue;
    const bar = document.createElement('div');
    bar.className = 'shell-copy-bar';
    const status = document.createElement('span');
    status.setAttribute('role', 'status');
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'shell-copy';
    button.textContent = 'Copy';
    let timer = 0;
    button.addEventListener('click', () => {
      status.textContent = '';
      clipboard.writeText(code.textContent).then(
        () => {
          status.textContent = 'Copied';
          clearTimeout(timer);
          timer = window.setTimeout(() => (status.textContent = ''), DONE_MS);
        },
        () => {
          status.textContent = 'Couldn’t copy. Select the code instead.';
        },
      );
    });
    bar.append(status, button);
    pre.before(bar);
  }
}
