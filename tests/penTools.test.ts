import { describe, expect, it } from 'vitest';
import type { VectorPath } from '../src/core/model';
import {
  addPathAnchorAt,
  convertPathAnchorAt,
  createThreePointCurvePath,
  fitFreehandPath,
  constrainPenHandle,
  setPathNodeHandle,
  setPathNodeDirection,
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
  it('creates a three-point circular arc that passes through the requested point', () => {
    const start = { x: 0, y: 0 }, end = { x: 100, y: 0 }, through = { x: 50, y: 30 };
    const path = createThreePointCurvePath(start, end, through);
    expect(path.nodes.length).toBeGreaterThan(2);
    expect(path.segments.slice(1).every(segment => segment.type === 'cubic')).toBe(true);
    let closest = Number.POSITIVE_INFINITY;
    for (let index = 1; index < path.nodes.length; index++) {
      const from = path.nodes[index - 1], to = path.nodes[index];
      const p0 = from.anchor, p1 = from.outHandle!, p2 = to.inHandle!, p3 = to.anchor;
      for (let sample = 0; sample <= 100; sample++) {
        const t = sample / 100, u = 1 - t;
        const x = u ** 3 * p0.x + 3 * u ** 2 * t * p1.x + 3 * u * t ** 2 * p2.x + t ** 3 * p3.x;
        const y = u ** 3 * p0.y + 3 * u ** 2 * t * p1.y + 3 * u * t ** 2 * p2.y + t ** 3 * p3.y;
        closest = Math.min(closest, Math.hypot(x - through.x, y - through.y));
      }
    }
    expect(closest).toBeLessThan(0.08);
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

  it('splits a quadratic segment while preserving quadratic segment references', () => {
    const quadratic: VectorPath = {
      nodes: [
        { anchor: { x: 0, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
        { anchor: { x: 100, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
      ],
      segments: [
        { type: 'move', to: 0 },
        { type: 'quadratic', to: 1, control: { x: 50, y: 100 } },
      ],
      closed: false,
      fillRule: 'nonzero',
    };
    const split = addPathAnchorAt(quadratic, { x: 50, y: 50 }, 8);
    expect(split?.nodes).toHaveLength(3);
    expect(split?.nodes[1].anchor.x).toBeCloseTo(50, 3);
    expect(split?.nodes[1].anchor.y).toBeCloseTo(50, 3);
    expect(split?.segments[0]).toEqual({ type: 'move', to: 0 });
    expect(split?.segments[1].type).toBe('quadratic');
    expect(split?.segments[2].type).toBe('quadratic');
    if (split?.segments[1].type === 'quadratic' && split.segments[2].type === 'quadratic') {
      expect(split.segments[1].to).toBe(1);
      expect(split.segments[1].control.x).toBeCloseTo(25, 2);
      expect(split.segments[1].control.y).toBeCloseTo(50, 2);
      expect(split.segments[2].to).toBe(2);
      expect(split.segments[2].control.x).toBeCloseTo(75, 2);
      expect(split.segments[2].control.y).toBeCloseTo(50, 2);
    }
  });

  it('inserts an anchor on the closing segment without reindexing existing vertices', () => {
    const closed: VectorPath = {
      nodes: [
        { anchor: { x: 0, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
        { anchor: { x: 100, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
        { anchor: { x: 50, y: 100 }, inHandle: null, outHandle: null, kind: 'corner' },
      ],
      segments: [
        { type: 'move', to: 0 },
        { type: 'line', to: 1 },
        { type: 'line', to: 2 },
        { type: 'line', to: 0 },
      ],
      closed: true,
      fillRule: 'nonzero',
    };
    const split = addPathAnchorAt(closed, { x: 25, y: 50 }, 8);
    expect(split?.nodes).toHaveLength(4);
    expect(split?.nodes[3].anchor.x).toBeCloseTo(25);
    expect(split?.nodes[3].anchor.y).toBeCloseTo(50);
    expect(split?.segments.slice(-2)).toEqual([
      { type: 'line', to: 3 },
      { type: 'line', to: 0 },
    ]);
  });

  it('removes an interior anchor without flattening adjacent cubic segments', () => {
    const path: VectorPath = {
      nodes: [
        { anchor: { x: 0, y: 0 }, inHandle: null, outHandle: { x: 20, y: 30 }, kind: 'smooth' },
        { anchor: { x: 50, y: 40 }, inHandle: { x: 35, y: 30 }, outHandle: { x: 65, y: 50 }, kind: 'smooth' },
        { anchor: { x: 100, y: 0 }, inHandle: { x: 80, y: 30 }, outHandle: null, kind: 'smooth' },
      ],
      segments: [
        { type: 'move', to: 0 },
        { type: 'cubic', from: 0, to: 1 },
        { type: 'cubic', from: 1, to: 2 },
      ],
      closed: false,
      fillRule: 'nonzero',
    };
    const removed = removePathAnchorAt(path, { x: 50, y: 40 });
    expect(removed?.nodes).toHaveLength(2);
    expect(removed?.segments).toEqual([
      { type: 'move', to: 0 },
      { type: 'cubic', from: 0, to: 1 },
    ]);
    expect(removed?.nodes[0].outHandle).toEqual(path.nodes[0].outHandle);
    expect(removed?.nodes[1].inHandle).toEqual(path.nodes[2].inHandle);
  });

  it('fits freehand samples into a reduced editable cubic path', () => {
    const points = Array.from({ length: 101 }, (_, i) => ({
      x: i,
      y: Math.sin(i / 12) * 18 + Math.sin(i / 3) * 0.2,
    }));
    const fitted = fitFreehandPath(points, 1);
    expect(fitted).not.toBeNull();
    expect(fitted!.nodes.length).toBeLessThan(points.length);
    expect(fitted!.segments.some(segment => segment.type === 'cubic')).toBe(true);
    expect(fitted!.nodes[0].anchor).toEqual(points[0]);
    expect(fitted!.nodes.at(-1)?.anchor).toEqual(points.at(-1));
  });

  it('closes a fitted freehand path with a real closing segment', () => {
    const fitted = fitFreehandPath([
      { x: 0, y: 0 },
      { x: 20, y: -4 },
      { x: 40, y: 0 },
      { x: 42, y: 20 },
      { x: 20, y: 34 },
      { x: 0, y: 20 },
    ], 0.5, true);
    expect(fitted?.closed).toBe(true);
    expect(fitted?.segments.at(-1)).toEqual({ type: 'cubic', from: fitted!.nodes.length - 1, to: 0 });
  });

  it('constrains pen handles to 45-degree increments when Shift is held', () => {
    const constrained = constrainPenHandle({ x: 0, y: 0 }, { x: 10, y: 8 });
    expect(constrained.x).toBeCloseTo(Math.hypot(10, 8) / Math.sqrt(2));
    expect(constrained.y).toBeCloseTo(Math.hypot(10, 8) / Math.sqrt(2));
  });

  it('keeps Illustrator smooth handles collinear while preserving opposite handle length', () => {
    const path: VectorPath = {
      nodes: [{ anchor: { x: 0, y: 0 }, inHandle: { x: -12, y: 0 }, outHandle: { x: 20, y: 0 }, kind: 'smooth' }],
      segments: [{ type: 'move', to: 0 }],
      closed: false,
      fillRule: 'nonzero',
    };
    const moved = setPathNodeHandle(path, 0, 'out', { x: 0, y: 30 });
    expect(moved.nodes[0].outHandle).toEqual({ x: 0, y: 30 });
    expect(moved.nodes[0].inHandle?.x).toBeCloseTo(0);
    expect(moved.nodes[0].inHandle?.y).toBeCloseTo(-12);
  });

  it('converts a corner anchor into a smooth point by dragging its direction handle', () => {
    const path: VectorPath = {
      nodes: [{ anchor: { x: 10, y: 10 }, inHandle: null, outHandle: null, kind: 'corner' }],
      segments: [{ type: 'move', to: 0 }],
      closed: false,
      fillRule: 'nonzero',
    };
    const converted = setPathNodeDirection(path, 0, { x: 30, y: 20 });
    expect(converted.nodes[0].kind).toBe('smooth');
    expect(converted.nodes[0].outHandle).toEqual({ x: 30, y: 20 });
    expect(converted.nodes[0].inHandle).toEqual({ x: -10, y: 0 });
  });

  it('breaks the opposite Illustrator handle when modifier is requested', () => {
    const path: VectorPath = {
      nodes: [{ anchor: { x: 10, y: 10 }, inHandle: { x: 0, y: 10 }, outHandle: { x: 20, y: 10 }, kind: 'symmetric' }],
      segments: [{ type: 'move', to: 0 }],
      closed: false,
      fillRule: 'nonzero',
    };
    const broken = setPathNodeHandle(path, 0, 'out', { x: 25, y: 15 }, true);
    expect(broken.nodes[0].outHandle).toEqual({ x: 25, y: 15 });
    expect(broken.nodes[0].inHandle).toEqual({ x: 0, y: 10 });
    expect(broken.nodes[0].kind).toBe('corner');
    const linked = setPathNodeHandle(path, 0, 'out', { x: 25, y: 15 });
    expect(linked.nodes[0].inHandle).toEqual({ x: -5, y: 5 });
  });

  it('restores a quadratic curve when deleting its midpoint split anchor', () => {
    const original: VectorPath = {
      nodes: [
        { anchor: { x: 0, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
        { anchor: { x: 100, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
      ],
      segments: [{ type: 'move', to: 0 }, { type: 'quadratic', to: 1, control: { x: 50, y: 100 } }],
      closed: false,
      fillRule: 'nonzero',
    };
    const split = addPathAnchorAt(original, { x: 50, y: 50 }, 8)!;
    const restored = removePathAnchorAt(split, { x: 50, y: 50 });
    expect(restored?.nodes).toHaveLength(2);
    expect(restored?.segments).toHaveLength(2);
    expect(restored?.segments[0]).toEqual({ type: 'move', to: 0 });
    const restoredCurve = restored?.segments[1];
    expect(restoredCurve?.type).toBe('quadratic');
    if (restoredCurve?.type !== 'quadratic') throw new Error('Expected restored quadratic segment');
    expect(restoredCurve.to).toBe(1);
    expect(restoredCurve.control.x).toBeCloseTo(50, 2);
    expect(restoredCurve.control.y).toBeCloseTo(100, 2);
  });

  it('deletes the first anchor of a closed path and preserves its closure', () => {
    const square: VectorPath = {
      nodes: [
        { anchor: { x: 0, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
        { anchor: { x: 100, y: 0 }, inHandle: null, outHandle: null, kind: 'corner' },
        { anchor: { x: 100, y: 100 }, inHandle: null, outHandle: null, kind: 'corner' },
        { anchor: { x: 0, y: 100 }, inHandle: null, outHandle: null, kind: 'corner' },
      ],
      segments: [
        { type: 'move', to: 0 },
        { type: 'line', to: 1 },
        { type: 'line', to: 2 },
        { type: 'line', to: 3 },
        { type: 'line', to: 0 },
      ],
      closed: true,
      fillRule: 'nonzero',
    };
    const removed = removePathAnchorAt(square, { x: 0, y: 0 });
    expect(removed?.nodes).toHaveLength(3);
    expect(removed?.closed).toBe(true);
    expect(removed?.segments).toEqual([
      { type: 'move', to: 0 },
      { type: 'line', to: 1 },
      { type: 'line', to: 2 },
      { type: 'line', to: 0 },
    ]);
  });

  it('converts an open endpoint to a one-sided direction handle and back', () => {
    const path = convertPathAnchorAt(linePath(), { x: 0, y: 0 });
    expect(path?.nodes[0].kind).toBe('smooth');
    expect(path?.nodes[0].inHandle).toBeNull();
    expect(path?.nodes[0].outHandle).not.toBeNull();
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
    expect(path[0].kind).toBe('smooth');
    expect(path[0].outHandle).not.toBeNull();
    expect(path[1].kind).toBe('smooth');
    expect(path[1].inHandle).not.toBeNull();
    expect(path[2].kind).toBe('smooth');
    expect(path[2].inHandle).not.toBeNull();
  });
});
