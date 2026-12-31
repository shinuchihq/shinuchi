// CP-0007: scaling a recipe. Without this script a card shows the quantities as written. Here its
// "Serves 4" becomes a labelled number input; each quantity is worked out again from the value the
// writer gave, so going back to the written servings restores the written text exactly. Text with
// no number, such as "salt to taste", never changes. One polite status line says what happened.
// On a print page (routes/print.astro) it also adds a Print button.
import { scaledQuantity as show } from '../../markdown/recipe-scale.js';

const MAX = 1000;

for (const card of document.querySelectorAll('.shell-block-recipe')) {
  const serves = card.querySelector<HTMLElement>('.shell-recipe-serves');
  const base = Number(serves?.dataset.servings);
  if (!serves || !Number.isInteger(base) || base < 1) continue;
  const quantities = [...card.querySelectorAll<HTMLElement>('.shell-recipe-q')].map((element) => ({
    element,
    written: element.textContent,
    value: Number(element.dataset.q),
    fraction: element.hasAttribute('data-fraction'),
  }));
  const label = document.createElement('label');
  const input = document.createElement('input');
  input.type = 'number';
  input.min = '1';
  input.max = String(MAX);
  input.step = '1';
  input.inputMode = 'numeric';
  input.value = String(base);
  label.append('Serves ', input);
  serves.replaceChildren(label);
  const status = document.createElement('p');
  status.className = 'shell-recipe-status';
  status.setAttribute('role', 'status');
  serves.parentElement?.after(status);
  input.addEventListener('input', () => {
    const n = input.valueAsNumber;
    if (!Number.isInteger(n) || n < 1 || n > MAX) {
      status.textContent = `Enter a whole number of servings from 1 to ${String(MAX)}.`;
      return;
    }
    for (const q of quantities)
      q.element.textContent = n === base ? q.written : show((q.value * n) / base, q.fraction);
    status.textContent = `Quantities for ${String(n)} serving${n === 1 ? '' : 's'}.`;
  });
}

const from = document.querySelector('.shell-print-recipe .shell-print-from');
if (from) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'shell-print-button';
  button.textContent = 'Print';
  button.addEventListener('click', () => {
    window.print();
  });
  from.append(' ', button);
}
