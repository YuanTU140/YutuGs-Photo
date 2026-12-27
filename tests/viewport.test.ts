import { describe, expect, it } from 'vitest';
import { screenToDocument, zoomAt } from '../src/core/viewport';

describe('vector viewport zoom', () => {
  it('supports zoom levels well below the former 5 percent minimum', () => {
    const viewport = { panX: 20, panY: 30, zoom: 0.5 };
    const next = zoomAt(viewport, { x: 200, y: 120 }, 0.0000000001);
    expect(next.zoom).toBe(0.000001);
  });

  it('supports zoom levels well above the former 800 percent maximum', () => {
    const viewport = { panX: 20, panY: 30, zoom: 0.5 };
    const next = zoomAt(viewport, { x: 200, y: 120 }, 10000000);
    expect(next.zoom).toBe(1000000);
  });

  it('keeps the document point under the cursor fixed while zooming', () => {
    const viewport = { panX: -140, panY: 65, zoom: 0.75 };
    const anchor = { x: 325, y: 210 };
    const before = screenToDocument(anchor, viewport);
    const afterViewport = zoomAt(viewport, anchor, 18.5);
    const after = screenToDocument(anchor, afterViewport);
    expect(after.x).toBeCloseTo(before.x, 9);
    expect(after.y).toBeCloseTo(before.y, 9);
  });
});
