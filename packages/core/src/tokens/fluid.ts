// Sizes that grow with the screen (Theme and visuals tab, Type and spacing scales). No Node imports:
// the Design screen's preview uses them too.

const fixed = (value: number): string => String(Number(value.toFixed(3)));

/** `min` rem up to a screen `from` rem wide, `max` rem from one `to` rem wide, and even growth between. */
export function between(min: number, max: number, from: number, to: number): string {
  const growth = (max - min) / (to - from);
  return `clamp(${fixed(min)}rem, ${fixed(min - growth * from)}rem + ${fixed(100 * growth)}vw, ${fixed(max)}rem)`;
}

/**
 * Steps −1 to 5 for a text of `px` pixels on a large screen. At 20 they are the medium scale's own:
 * 17 px on a phone, each step 1.2 times the last there and 1.25 times on a large screen.
 */
export function textSteps(px: number): string[] {
  const [phone, large] = [(px / 2 + 7) / 16, px / 16];
  return [-1, 0, 1, 2, 3, 4, 5].map((step) =>
    between(phone * 1.2 ** step, large * 1.25 ** step, 20, 80),
  );
}
