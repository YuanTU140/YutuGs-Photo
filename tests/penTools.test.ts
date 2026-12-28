import { describe, expect, it } from 'vitest';
import type { VectorPath } from '../src/core/model';
import {
  addPathAnchorAt,
  convertPathAnchorAt,
  createThreePointCurvePath,
  removePathAnchorAt,
  smoothPathNodes,
} from '../src/features/tools/penTools';

const linePath = (): VectorPath => ({
  nodes: [
    { anchor: { x: 0, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
    { anchor: { x: 100, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
  ],
  segments: [{ type: 'move', to: 0 }, { type: 'line', to: 1 }],
  closed: false,
  fillRule: 'nonzero',
});

describe('pen tool path operations', () => {
  it('creates a three-point curve that passes through the requested midpoint', () => {
    const path = createThreePointCurvePath({ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 50, y: 30 });
    expect(path.nodes).toHaveLength(2);
    expect(path.segments[1].type).toBe('cubic');
    const control = path.nodes[0].outHandle!;
    const endControl = path.nodes[1].inHandle!;
    expect(control).toEqual(endControl);
    const midpoint = {
      x: 0.125 * 0 + 0.375 * control.x + 0.375 * endControl.x + 0.125 * 100,
      y: 0.375 * control.y + 0.375 * endControl.y,
    };
    expect(midpoint.x).toBeCloseTo(50);
    expect(midpoint.y).toBeCloseTo(30);
  });

  it('inserts an anchor on a line without losing the original endpoints', () => {
    const path = addPathAnchorAt(linePath(), { x: 50, y: 2 }, 10);
    expect(path?.nodes).toHaveLength(3);
    expect(path?.nodes[1].anchor.x).toBeCloseTo(50);
    expect(path?.segments).toEqual([{ type: 'move', to: 0 }, { type: 'line', to: 1 }, { type: 'line', to: 2 }]);
  });

  it('splits a cubic segment into two cubic segments when adding an anchor', () => {
    const cubic: VectorPath = {
      nodes: [
        { anchor: { x: 0, y: 0 }, inHandle: null, outHandle: { x: 0, y: 100 }, kind: 'smooth' },
        { anchor: { x: 100, y: 0 }, inHandle: { x: 100, y: 100 }, outHandle: null, kind: 'smooth' },
      ],
      segments: [{ type: 'move', to: 0 }, { type: 'cubic', from: 0, to: 1 }],
      closed: false,
      fillRule: 'nonzero',
    };
    const split = addPathAnchorAt(cubic, { x: 50, y: 75 }, 8);
    expect(split?.nodes).toHaveLength(3);
    expect(split?.segments).toEqual([
      { type: 'move', to: 0 },
      { type: 'cubic', from: 0, to: 1 },
      { type: 'cubic', from: 1, to: 2 },
    ]);
    expect(split?.nodes[1].anchor.x).toBeCloseTo(50);
    expect(split?.nodes[1].anchor.y).toBeCloseTo(75);
  });

  it('deletes an anchor and rebuilds the open path', () => {
    const inserted = addPathAnchorAt(linePath(), { x: 50, y: 0 })!;
    const removed = removePathAnchorAt(inserted, { x: 50, y: 0 });
    expect(removed?.nodes).toHaveLength(2);
    expect(removed?.segments).toEqual([{ type: 'move', to: 0 }, { type: 'line', to: 1 }]);
  });

  it('converts corner points to symmetric points and back', () => {
    const path = convertPathAnchorAt(linePath(), { x: 0, y: 0 });
    expect(path?.nodes[0].kind).toBe('symmetric');
    expect(path?.nodes[0].inHandle).not.toBeNull();
    const corner = convertPathAnchorAt(path!, { x: 0, y: 0 });
    expect(corner?.nodes[0].kind).toBe('corner');
    expect(corner?.nodes[0].outHandle).toBeNull();
  });

  it('smooths interior nodes while preserving endpoints', () => {
    const path = smoothPathNodes([
      { anchor: { x: 0, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
      { anchor: { x: 50, y: 20 }, inHandle: null, outHandle: null, kind: 'corner' },
      { anchor: { x: 100, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
    ]);
    expect(path[0].kind).toBe('corner');
    expect(path[1].kind).toBe('smooth');
    expect(path[1].inHandle).not.toBeNull();
    expect(path[2].kind).toBe('corner');
  });
});
