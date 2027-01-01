// The widths of a picture beside a post (Build tab, Images, fonts and social cards).
const WIDTHS: readonly number[] = [480, 960, 1440];

/** The widths of one picture: none wider than the original, which stands in for 480 when smaller. */
export function widthsFor(original: number, widths: readonly number[] = WIDTHS): number[] {
  const made = widths.filter((w) => w <= original);
  return original < 480 ? [...made, original] : made;
}
