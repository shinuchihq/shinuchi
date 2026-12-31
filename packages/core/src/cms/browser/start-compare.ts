// CP-0007: the comparison divider. Without this script, or before it runs, a comparison is two
// labelled figures. Here the second is laid over the first and clipped at the divider, which a
// native range input moves: arrow keys, Home and End, touch and pointer come with it
// (https://developer.mozilla.org/en-US/docs/Web/HTML/Reference/Elements/input/range). Moving it
// changes one custom property, set through the CSSOM, which the page's CSP allows; nothing is
// fetched and nothing moves around it.
for (const block of document.querySelectorAll<HTMLElement>('.shell-prose .shell-block-compare')) {
  const figures = block.querySelectorAll(':scope > figure');
  const [first, second] = figures;
  if (figures.length !== 2 || !first || !second) continue;
  if (!first.querySelector('img') || !second.querySelector('img')) continue;
  const label = (figure: Element) => figure.querySelector('figcaption')?.textContent ?? '';
  const frame = document.createElement('div');
  frame.className = 'shell-compare-frame';
  const line = document.createElement('span');
  line.className = 'shell-compare-line';
  const range = document.createElement('input');
  range.type = 'range';
  range.min = '0';
  range.max = '100';
  range.value = '50';
  range.className = 'shell-compare-range';
  range.setAttribute('aria-label', `Divider between ${label(first)} and ${label(second)}`);
  const move = () => {
    block.style.setProperty('--shell-compare', range.value + '%');
  };
  range.addEventListener('input', move);
  move();
  frame.append(first, second, line);
  block.append(frame, range);
  block.classList.add('shell-compare-on');
}
