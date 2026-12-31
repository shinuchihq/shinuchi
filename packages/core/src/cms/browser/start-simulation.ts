// CP-0007, phase 4: a simulation's start. Without this script the still picture links to the sealed
// frame by itself. Here a plain click or Enter opens the frame in the picture's place, and nothing
// is fetched before that. The sandbox attribute repeats what the frame's own policy says
// (csp/config.ts), so the page is safe on a host that drops the header.
//
// A sealed block (CP-0008) has no link, since its file may open only here: its picture becomes a
// button.
for (const written of document.querySelectorAll<HTMLElement>(
  '.shell-prose .shell-simulation-start',
)) {
  let start = written;
  if (!(written instanceof HTMLAnchorElement)) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = written.className;
    Object.assign(button.dataset, written.dataset);
    button.append(...written.childNodes);
    button.querySelector('span')?.removeAttribute('hidden');
    written.replaceWith(button);
    start = button;
  }
  const address = start.dataset.frame ?? start.getAttribute('href') ?? '';
  const block = start.parentElement;
  const stop = document.createElement('button');
  stop.type = 'button';
  stop.className = 'shell-button';
  stop.textContent = start === written ? 'Stop the simulation' : 'Stop';
  let frame: HTMLIFrameElement | undefined;
  const end = () => {
    frame?.remove();
    stop.remove();
    frame = undefined;
    block?.classList.remove('shell-simulation-on');
  };
  start.addEventListener('click', (event) => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (frame) return;
    frame = document.createElement('iframe');
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.referrerPolicy = 'no-referrer';
    frame.title = start.querySelector('img')?.alt ?? '';
    frame.height = start.dataset.height ?? '';
    // Where the host serves the file (§8.1, auto-trailing-slash). The redirect from .html would cost
    // a round trip, and Chromium refuses it in a frame on a plain http preview.
    frame.src = address.replace(/\.html$/, '');
    // A class, not the hidden attribute, so paper can still show the picture (print.css).
    block?.classList.add('shell-simulation-on');
    start.after(frame, stop);
    frame.focus();
  });
  stop.addEventListener('click', () => {
    end();
    start.focus();
  });
  // Coming back to the page shows the picture again, not a simulation nobody asked for.
  addEventListener('pagehide', end);
}
