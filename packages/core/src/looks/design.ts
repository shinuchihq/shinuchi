// The settings a build under a look uses (CP-0023). No Node imports: the Design screen's preview uses
// it too.
import type { Settings } from '../settings/schemas.js';
import { lookFonts } from './fonts.js';
import type { ChosenLook } from './read.js';

/** A look holds the whole design, so the older settings it covers are not read. */
export function designUnder(
  { look }: Pick<ChosenLook, 'look'>,
  original: Settings['design'],
): Settings['design'] {
  const { colors, measure, radius } = look;
  const fonts = lookFonts(look);
  return {
    ...original,
    colors: { light: { ...colors.light }, dark: { ...colors.dark } },
    fonts: {
      body: fonts.body && { ...fonts.body },
      heading: fonts.heading && { ...fonts.heading },
    },
    measure,
    radius,
    postWidth: 'narrow',
  };
}
