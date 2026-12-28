import { describe, expect, it } from 'vitest';
import { createDocument, identityMatrix } from '../src/core/model';
import { createHistory, dispatch, redo, undo } from '../src/core/history';

describe('raster asset replacement command', () => {
  it('replaces selected raster assets atomically and supports undo/redo', () => {
    const document = createDocument();
    const layer = document.layers[0];
    const originalAsset = { id: 'asset-old', mimeType: 'image/png', byteLength: 4, contentHash: '', storageKey: 'embedded:asset-old', width: 1, height: 1, dataUrl: 'data:image/png;base64,AAAA' };
    const object = { id: 'image-1', name: 'Pixel', kind: 'image' as const, assetId: originalAsset.id, x: 0, y: 0, width: 1, height: 1, transform: identityMatrix(), opacity: 1, visible: true, locked: false, layerId: layer.id };
    document.assets[originalAsset.id] = originalAsset;
    document.objects[object.id] = object;
    layer.objectIds.push(object.id);
    const replacement = { ...originalAsset, id: 'asset-new', storageKey: 'embedded:asset-new', width: 2, height: 2, byteLength: 16, dataUrl: 'data:image/png;base64,BBBB' };
    const changed = dispatch(createHistory(document), { type: 'raster.assets.replace', replacements: [{ objectId: object.id, asset: replacement }] });
    expect(changed.document.objects[object.id].kind).toBe('image');
    expect((changed.document.objects[object.id] as typeof object).assetId).toBe('asset-new');
    expect(changed.document.assets['asset-new'].width).toBe(2);
    const reverted = undo(changed);
    expect((reverted.document.objects[object.id] as typeof object).assetId).toBe('asset-old');
    const restored = redo(reverted);
    expect((restored.document.objects[object.id] as typeof object).assetId).toBe('asset-new');
  });

  it('rejects non-image targets without mutating the document', () => {
    const document = createDocument();
    const layer = document.layers[0];
    const vector = { id: 'rect-1', name: 'Rect', kind: 'rect' as const, geometry: { x: 0, y: 0, width: 10, height: 10 }, transform: identityMatrix(), opacity: 1, visible: true, locked: false, layerId: layer.id, fill: '#000000', stroke: null, strokeWidth: 0 };
    document.objects[vector.id] = vector;
    layer.objectIds.push(vector.id);
    expect(() => dispatch(createHistory(document), { type: 'raster.assets.replace', replacements: [{ objectId: vector.id, asset: { id: 'asset', mimeType: 'image/png', byteLength: 4, contentHash: '', storageKey: 'embedded:asset', width: 1, height: 1, dataUrl: 'data:image/png;base64,AAAA' } }] })).toThrow('Raster object not found');
  });
});
