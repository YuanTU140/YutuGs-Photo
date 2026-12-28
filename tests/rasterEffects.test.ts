import { describe, expect, it } from 'vitest';
import { applyCurvesRgba, applyLevelsRgba, desaturateRgba, invertRgba, resampleRgba, type RgbaPixels } from '../src/core/rasterEffects';

const pixel = (values: number[]): RgbaPixels => ({ width: values.length / 4, height: 1, data: new Uint8ClampedArray(values) });

describe('raster pixel operations', () => {
  it('inverts RGB while preserving alpha', () => {
    expect(Array.from(invertRgba(pixel([10, 20, 30, 0, 0, 127, 255, 64])).data)).toEqual([245, 235, 225, 0, 255, 128, 0, 64]);
  });
  it('desaturates using weighted luminance and preserves alpha', () => {
    expect(Array.from(desaturateRgba(pixel([255, 0, 0, 77])).data)).toEqual([54, 54, 54, 77]);
  });
  it('keeps neutral levels unchanged and maps black/white points', () => {
    const image = pixel([0, 128, 255, 255]);
    expect(Array.from(applyLevelsRgba(image, { channel: 'rgb', black: 0, white: 255, gamma: 1 }).data)).toEqual([0, 128, 255, 255]);
    expect(Array.from(applyLevelsRgba(image, { channel: 'red', black: 10, white: 245, gamma: 1 }).data)).toEqual([0, 128, 255, 255]);
  });
  it('applies a composite curve and preserves alpha', () => {
    const image = pixel([64, 128, 192, 91]);
    const result = applyCurvesRgba(image, { rgb: [[0, 0], [128, 200], [255, 255]] });
    expect(result.data[0]).toBe(100);
    expect(result.data[1]).toBe(200);
    expect(result.data[2]).toBe(228);
    expect(result.data[3]).toBe(91);
  });
  it('resamples nearest-neighbor with exact source samples', () => {
    const result = resampleRgba(pixel([10, 20, 30, 255, 200, 210, 220, 128]), 4, 1, 'nearest');
    expect(Array.from(result.data)).toEqual([10,20,30,255,10,20,30,255,200,210,220,128,200,210,220,128]);
  });
  it('rejects invalid curves and invalid dimensions', () => {
    expect(() => applyCurvesRgba(pixel([1, 2, 3, 4]), { rgb: [[1, 1], [255, 255]] })).toThrow();
    expect(() => resampleRgba(pixel([1, 2, 3, 4]), 0, 1)).toThrow();
  });
});
