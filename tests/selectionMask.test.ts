import { describe, expect, it } from 'vitest';
import { identityMatrix } from '../src/core/model';
import { blendRgbaWithSelectionMask, eraseRgbaWithSelectionMask, featherSelectionMask, rasterizeSelectionMask } from '../src/core/selectionMask';

const image = { id: 'img', name: 'img', kind: 'image' as const, assetId: 'asset', x: 0, y: 0, width: 10, height: 10, transform: identityMatrix(), opacity: 1, visible: true, locked: false, layerId: 'layer' };

describe('raster selection masks', () => {
  it('rasterizes a rectangular marquee into image pixel coordinates', () => {
    const mask = rasterizeSelectionMask(10, 10, image, { shape: 'rect', x: 2, y: 3, width: 4, height: 3 });
    expect(mask[3 * 10 + 2]).toBe(255);
    expect(mask[5 * 10 + 5]).toBe(255);
    expect(mask[0]).toBe(0);
  });

  it('rasterizes elliptical selections without selecting the corners', () => {
    const mask = rasterizeSelectionMask(10, 10, image, { shape: 'ellipse', x: 0, y: 0, width: 10, height: 10 });
    expect(mask[5 * 10 + 5]).toBe(255);
    expect(mask[0]).toBe(0);
  });

  it('feathers mask boundaries while preserving hard-mask behavior at radius zero', () => {
    const mask = new Uint8Array(25);
    for (let y = 1; y < 4; y++) for (let x = 1; x < 4; x++) mask[y * 5 + x] = 255;
    expect(Array.from(featherSelectionMask(mask, 5, 5, 0))).toEqual(Array.from(mask));
    const feathered = featherSelectionMask(mask, 5, 5, 2);
    expect(feathered[2 * 5 + 2]).toBeGreaterThan(feathered[0]);
    expect(feathered[0]).toBeGreaterThan(0);
    expect(feathered[0]).toBeLessThan(255);
  });

  it('blends processed pixels only through the soft selection mask', () => {
    const original = new Uint8ClampedArray([10, 20, 30, 255, 10, 20, 30, 255]);
    const processed = new Uint8ClampedArray([110, 120, 130, 255, 210, 220, 230, 255]);
    const result = blendRgbaWithSelectionMask(original, processed, new Uint8Array([255, 0]));
    expect(Array.from(result)).toEqual([110, 120, 130, 255, 10, 20, 30, 255]);
  });
  it('erases only selected pixel alpha and preserves unselected RGBA bytes', () => {
    const original = new Uint8ClampedArray([10, 20, 30, 255, 40, 50, 60, 128, 70, 80, 90, 200]);
    const erased = eraseRgbaWithSelectionMask(original, new Uint8Array([255, 0, 128]));
    expect(Array.from(erased)).toEqual([10, 20, 30, 0, 40, 50, 60, 128, 70, 80, 90, 100]);
    expect(Array.from(original)).toEqual([10, 20, 30, 255, 40, 50, 60, 128, 70, 80, 90, 200]);
  });

  it('rejects an erasure mask whose dimensions do not match the pixel buffer', () => {
    expect(() => eraseRgbaWithSelectionMask(new Uint8ClampedArray(4), new Uint8Array(2))).toThrow('incompatible lengths');
  });

  it('rasterizes marquee selections through a projective image transform', () => {
    const transformed = { ...image, projectiveTransform: [1, 0, 10, 0, 1, 0, 0, 0, 1] as [number, number, number, number, number, number, number, number, number] };
    const mask = rasterizeSelectionMask(10, 10, transformed, { shape: 'rect', x: 12, y: 3, width: 4, height: 3 });
    expect(mask[3 * 10 + 2]).toBe(255);
    expect(mask[3 * 10 + 0]).toBe(0);
  });

});
