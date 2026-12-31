// CP-0007: how a scaled recipe quantity is written. Shared by recipe.js (cms/browser/start-recipe.ts)
// and its tests; it imports nothing, so the script stays small.
const DENOMINATORS = [2, 3, 4, 8];

/**
 * A quantity at a new size: as a fraction such as 3/4 or 1 1/2 where the writer used a fraction
 * and the value lands within 0.01 of halves, thirds, quarters or eighths; otherwise as a number
 * with three significant figures, such as 375, 0.75 or 333.
 */
export function scaledQuantity(value: number, fraction: boolean): string {
  if (fraction) {
    const whole = Math.floor(value + 1e-9);
    const rest = value - whole;
    for (const d of DENOMINATORS) {
      const n = Math.round(rest * d);
      if (Math.abs(rest - n / d) < 0.01) {
        if (n === 0) return String(whole);
        if (n === d) return String(whole + 1);
        return (whole > 0 ? `${String(whole)} ` : '') + `${String(n)}/${String(d)}`;
      }
    }
  }
  return String(Number(value.toPrecision(3)));
}
