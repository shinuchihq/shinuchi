import { plantsThatFit } from './plants';

for (const bed of document.querySelectorAll<HTMLElement>('.almanac-bed')) {
  const input = bed.querySelector('input');
  const output = bed.querySelector('output');
  if (input === null || output === null) continue;
  input.disabled = false;
  input.addEventListener('input', () => {
    const spacing = input.valueAsNumber;
    const plants = plantsThatFit(Number(bed.dataset.length), Number(bed.dataset.width), spacing);
    output.textContent = `${String(plants)} plants, ${String(spacing)} cm apart`;
  });
}
