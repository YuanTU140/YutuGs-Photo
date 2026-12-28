import { describe, expect, it } from 'vitest';
import type { RasterObject, VectorPath } from '../src/core/model';
import { pointInVectorPath, rasterizePathSelectionMask } from '../src/core/vectorSelection';

const square: VectorPath = {
  nodes: [
    { anchor: { x: 1, y: 1 }, inHandle: null, outHandle: null, kind: 'corner' },
    { anchor: { x: 3, y: 1 }, inHandle: null, outHandle: null, kind: 'corner' },
    { anchor: { x: 3, y: 3 }, inHandle: null, outHandle: null, kind: 'corner' },
    { anchor: { x: 1, y: 3 }, inHandle: null, outHandle: null, kind: 'corner' },
  ],
  segments: [{ type: 'move', to: 0 }, { type: 'line', to: 1 }, { type: 'line', to: 2 }, { type: 'line', to: 3 }, { type: 'line', to: 0 }],
  closed: true,
  fillRule: 'nonzero',
};

const image: RasterObject = {
  id: 'image', name: 'test', kind: 'image', assetId: 'asset', x: 0, y: 0, width: 4, height: 4,
  transform: [1, 0, 0, 1, 0, 0], opacity: 1, visible: true, locked: false, layerId: 'layer',
};

describe('vector path pixel selection', () => {
  it('uses a closed path as a real point-in-path selection', () => {
    expect(pointInVectorPath({ x: 2, y: 2 }, square)).toBe(true);
    expect(pointInVectorPath({ x: 0.5, y: 2 }, square)).toBe(false);
  });

  it('rasterizes the selected interior into a white-reveal mask', () => {
    const mask = rasterizePathSelectionMask(4, 4, image, square);
    expect(mask).toHaveLength(16);
    expect(mask[5]).toBe(255);
    expect(mask[0]).toBe(0);
    expect(mask[15]).toBe(0);
  });

  it('supports inverted path selections', () => {
    const mask = rasterizePathSelectionMask(4, 4, image, square, true);
    expect(mask[5]).toBe(0);
    expect(mask[0]).toBe(255);
  });

  it('rejects open paths instead of silently creating an invalid mask', () => {
    expect(() => rasterizePathSelectionMask(4, 4, image, { ...square, closed: false })).toThrow('闭合路径');
  });
});
