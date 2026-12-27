import { describe, expect, it } from 'vitest';
import { formatDocumentValue, fromDocumentPixels, pixelsPerUnit, toDocumentPixels } from '../src/core/units';

describe('document unit conversion', () => {
  it('converts pixels to physical units using document DPI', () => {
    expect(fromDocumentPixels(300, 'in', 300)).toBe(1);
    expect(fromDocumentPixels(300, 'mm', 300)).toBeCloseTo(25.4);
    expect(fromDocumentPixels(300, 'cm', 300)).toBeCloseTo(2.54);
    expect(fromDocumentPixels(300, 'pt', 300)).toBe(72);
  });
  it('round-trips values without changing document-space geometry', () => {
    for (const unit of ['px', 'mm', 'cm', 'in', 'pt'] as const) {
      const value = 1234.567;
      expect(toDocumentPixels(fromDocumentPixels(value, unit, 240), unit, 240)).toBeCloseTo(value, 9);
    }
  });
  it('uses a safe DPI fallback and formats display values', () => {
    expect(pixelsPerUnit('in', 0)).toBe(300);
    expect(formatDocumentValue(300, 'in', 300)).toBe(1);
  });
});
