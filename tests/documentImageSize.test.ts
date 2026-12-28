import { describe, expect, it } from 'vitest';
import { createDocument, identityMatrix } from '../src/core/model';
import { applyDocumentImageSize, getDocumentPixelBounds } from '../src/core/documentImageSize';

describe('document-wide image size', () => {
  it('reports the union of all artboard pixel bounds', () => {
    const doc = createDocument('multi', 100, 80);
    doc.artboards.push({ ...doc.artboards[0], id: 'board-2', x: 140, y: 20, width: 60, height: 40 });
    expect(getDocumentPixelBounds(doc)).toEqual({ x: 0, y: 0, width: 200, height: 80 });
  });

  it('resamples all artboards and object geometry as one document operation', () => {
    const doc = createDocument('single', 100, 80);
    const layerId = doc.layers[0].id;
    doc.objects.image = {
      id: 'image', name: 'image', kind: 'image', assetId: 'asset', x: 10, y: 12, width: 30, height: 20,
      transform: identityMatrix(), opacity: 1, visible: true, locked: false, layerId,
    };
    const next = applyDocumentImageSize(doc, { width: 200, height: 160, resolutionDpi: 300, resample: true });
    expect(next.artboards[0]).toMatchObject({ x: 0, y: 0, width: 200, height: 160 });
    expect(next.objects.image).toMatchObject({ x: 10, y: 12, width: 30, height: 20, transform: [2, 0, 0, 2, 0, 0] });
    expect(next.resolutionDpi).toBe(300);
    expect(doc.artboards[0].width).toBe(100);
  });

  it('changes physical resolution without changing pixel geometry when resampling is off', () => {
    const doc = createDocument('single', 1200, 800);
    const next = applyDocumentImageSize(doc, { width: 1200, height: 800, resolutionDpi: 150, resample: false });
    expect(next.resolutionDpi).toBe(150);
    expect(next.artboards[0].width).toBe(1200);
    expect(next.artboards[0].height).toBe(800);
  });

  it('scales vector object transforms while preserving local path node geometry', () => {
    const doc = createDocument('path', 100, 100);
    const layerId = doc.layers[0].id;
    doc.objects.path = {
      id: 'path', name: 'path', kind: 'path',
      geometry: { nodes: [{ anchor: { x: 10, y: 20 }, inHandle: null, outHandle: { x: 12, y: 22 }, kind: 'smooth' }], segments: [], closed: false, fillRule: 'nonzero' },
      transform: identityMatrix(), opacity: 1, visible: true, locked: false, layerId, fill: '#000000', stroke: null, strokeWidth: 0,
    };
    const next = applyDocumentImageSize(doc, { width: 200, height: 300, resolutionDpi: 300, resample: true });
    const path = next.objects.path;
    expect(path.kind).toBe('path');
    if (path.kind === 'path') { expect(path.transform).toEqual([2, 0, 0, 3, 0, 0]); expect(path.geometry).toMatchObject({ nodes: [{ anchor: { x: 10, y: 20 }, outHandle: { x: 12, y: 22 } }] }); }
  });
});
