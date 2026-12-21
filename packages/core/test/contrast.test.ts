// The contrast check (§10.3; Theme and visuals tab, Colour tokens).
import { describe, expect, it } from 'vitest';
import { DEFAULT_PALETTES } from '../src/settings/schemas.js';
import {
  checkContrast,
  contrast,
  contrastMessage,
  nearestPassing,
  surface,
} from '../src/theme/contrast.js';

describe('contrast', () => {
  it('matches the Theme tab’s figures for the default palettes', () => {
    const { light, dark } = DEFAULT_PALETTES;
    expect(contrast(light.text, light.background)).toBeCloseTo(16.49, 1);
    expect(contrast(dark.text, dark.background)).toBeCloseTo(15.41, 1);
    expect(contrast(light.accent, light.background)).toBeCloseTo(6.25, 1);
    expect(contrast(dark.accent, dark.background)).toBeCloseTo(8.34, 1);
    expect(contrast(light.border, light.background)).toBeCloseTo(3.55, 1);
    expect(surface(light)).toBe('#f0efec');
    expect(surface(dark)).toBe('#201f1e');
  });

  it('passes the default palettes', () => {
    expect(checkContrast(DEFAULT_PALETTES)).toEqual([]);
  });

  it('gives one warning per colour, with one suggestion that passes every pair', () => {
    const failures = checkContrast({
      light: { ...DEFAULT_PALETTES.light, accent: '#ff6b6b' },
      dark: DEFAULT_PALETTES.dark,
    });
    expect(failures).toHaveLength(1);
    const [failure] = failures;
    if (failure === undefined) throw new Error('no failure');
    expect(failure.pairs.map((p) => p.against)).toEqual([
      'the background',
      'the surface',
      'button text',
    ]);
    expect(contrastMessage(failure)).toMatch(
      /^src\/settings\/design\.json → colors\.light\.accent: #ff6b6b measures 2\.66:1 against the background \(#fbfaf7\), which needs 4\.5:1; 2\.41:1 against the surface \(#f0efec\), which needs 4\.5:1; 2\.66:1 against button text \(#fbfaf7\), which needs 4\.5:1\. The nearest colour that passes is #[0-9a-f]{6}\.$/,
    );
    for (const pair of failure.pairs) {
      expect(contrast(failure.suggestion ?? '', pair.otherColor)).toBeGreaterThanOrEqual(
        pair.needs,
      );
    }
  });

  it('finds a passing colour by moving lightness, darker or lighter', () => {
    const darker = nearestPassing('#999999', [{ against: '#ffffff', needs: 4.5 }]);
    expect(contrast(darker ?? '', '#ffffff')).toBeGreaterThanOrEqual(4.5);
    const lighter = nearestPassing('#555555', [{ against: '#000000', needs: 7 }]);
    expect(contrast(lighter ?? '', '#000000')).toBeGreaterThanOrEqual(7);
  });
});
