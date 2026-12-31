import { calculator, display, paths, type Model } from '../../markdown/explorer-model.js';

const active = new WeakSet<HTMLElement>();

/** Both the editor iframe and the published page enhance the same static markup. */
export function activate(element: HTMLElement): void {
  if (active.has(element)) return;
  const inputs = [...element.querySelectorAll<HTMLInputElement>('input[type=range]')];
  const results = element.querySelectorAll('output');
  const curves = element.querySelectorAll('path[data-curve]');
  let block: Model;
  let compute: ReturnType<typeof calculator>;
  try {
    block = JSON.parse(element.dataset.model ?? '') as Model;
    if (inputs.length !== block.sliders.length || inputs.length > 8 || block.formulas.length > 4)
      return;
    compute = calculator(block);
  } catch {
    return;
  }
  function update() {
    const values = Object.fromEntries(
      block.sliders.map((s, i) => [s.name, inputs[i]?.valueAsNumber ?? s.start]),
    );
    if (block.mode === 'values') {
      results.forEach((out, i) => {
        out.textContent = display(compute[i]?.(values) ?? NaN);
      });
    } else {
      const drawing = paths(block, compute, values);
      curves.forEach((curve, i) => {
        curve.setAttribute('d', drawing[i] ?? '');
      });
    }
  }
  active.add(element);
  for (const input of inputs) {
    input.disabled = false;
    input.addEventListener('input', () => {
      const value = input.previousElementSibling;
      if (value) value.textContent = input.value;
      update();
    });
  }
}
