import { describe, expect, it } from 'vitest';
import { parsePathData } from '../src/io/svg';

describe('SVG elliptical arc path import', () => {
  it('converts an absolute elliptical arc into editable cubic segments', () => {
    const path = parsePathData('M0 0 A50 30 0 0 1 100 0');
    expect(path).not.toBeNull();
    expect(path!.segments[0]).toEqual({ type: 'move', to: 0 });
    expect(path!.segments.slice(1).every(segment => segment.type === 'cubic')).toBe(true);
    expect(path!.nodes.at(-1)?.anchor).toEqual({ x: 100, y: 0 });
    expect(path!.nodes.every(node =>
      Number.isFinite(node.anchor.x) && Number.isFinite(node.anchor.y) &&
      (!node.inHandle || (Number.isFinite(node.inHandle.x) && Number.isFinite(node.inHandle.y))) &&
      (!node.outHandle || (Number.isFinite(node.outHandle.x) && Number.isFinite(node.outHandle.y)))
    )).toBe(true);
  });

  it('supports relative arcs after a close command and repeated arc parameters', () => {
    const relative = parsePathData('M5 10 h5 v5 z m15 5 a10 6 15 0 1 15 12 10 6 15 0 1 15 12');
    expect(relative).not.toBeNull();
    expect(relative!.segments.filter(segment => segment.type === 'cubic')).toHaveLength(4);
    expect(relative!.nodes.at(-1)?.anchor).toEqual({ x: 50, y: 39 });
  });

  it('uses a straight line for zero radii and ignores coincident endpoints', () => {
    const path = parsePathData('M0 0 A0 10 0 0 1 20 0 A10 10 0 0 1 20 0');
    expect(path).not.toBeNull();
    expect(path!.segments).toEqual([{ type: 'move', to: 0 }, { type: 'line', to: 1 }]);
    expect(path!.nodes.at(-1)?.anchor).toEqual({ x: 20, y: 0 });
  });

  it('rejects invalid arc flags rather than silently importing a partial path', () => {
    expect(parsePathData('M0 0 A10 10 0 2 1 20 0')).toBeNull();
  });

  it('preserves the final endpoint exactly for rotated arcs', () => {
    const path = parsePathData('M10 20 A40 15 35 1 0 90 70');
    expect(path).not.toBeNull();
    expect(path!.nodes.at(-1)?.anchor).toEqual({ x: 90, y: 70 });
  });
});
