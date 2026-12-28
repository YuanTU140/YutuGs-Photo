import { describe, expect, it } from 'vitest';
import type { RasterAsset, RasterObject } from '../src/core/model';
import { createDocument } from '../src/core/model';
import { dispatch, createHistory, redo, undo } from '../src/core/history';
import { reduceDocument } from '../src/core/commands';
import { encodeYgs, decodeYgs } from '../src/persistence/ygs';

function fixture() {
  let document = createDocument('mask test', 2, 2);
  const layer = document.layers[0];
  const source: RasterAsset = { id: 'source', mimeType: 'image/png', byteLength: 1, contentHash: '', storageKey: 'embedded:source', width: 2, height: 2, dataUrl: 'data:image/png;base64,AA==' };
  document = { ...document, assets: { source } };
  const image: RasterObject = { id: 'image', name: 'source image', kind: 'image', assetId: source.id, x: 0, y: 0, width: 2, height: 2, transform: [1,0,0,1,0,0], opacity: 1, visible: true, locked: false, layerId: layer.id };
  document = reduceDocument(document, { type: 'object.add', object: image });
  return { document, image };
}

describe('raster layer mask commands', () => {
  it('applies a persistent mask asset and supports undo and redo', () => {
    const { document, image } = fixture();
    const history = createHistory(document);
    const mask: RasterAsset = { id: 'mask', mimeType: 'image/png', byteLength: 1, contentHash: '', storageKey: 'embedded:mask', width: 2, height: 2, dataUrl: 'data:image/png;base64,AA==' };
    const applied = dispatch(history, { type: 'raster.mask.update', objectId: image.id, asset: mask });
    expect((applied.document.objects[image.id] as RasterObject).maskAssetId).toBe(mask.id);
    expect(applied.document.assets[mask.id]).toEqual(mask);
    const reverted = undo(applied);
    expect((reverted.document.objects[image.id] as RasterObject).maskAssetId).toBeUndefined();
    expect(reverted.document.assets[mask.id]).toBeUndefined();
    const restored = redo(reverted);
    expect((restored.document.objects[image.id] as RasterObject).maskAssetId).toBe(mask.id);
    expect(restored.document.assets[mask.id]).toEqual(mask);
  });

  it('deletes selected pixels by replacing the raster asset and supports undo and redo', () => {
    const { document, image } = fixture();
    const history = createHistory(document);
    const replacement: RasterAsset = { id: 'pixels-after-delete', mimeType: 'image/png', byteLength: 2, contentHash: '', storageKey: 'embedded:pixels-after-delete', width: 2, height: 2, dataUrl: 'data:image/png;base64,AQ==' };
    const changed = dispatch(history, { type: 'raster.assets.replace', replacements: [{ objectId: image.id, asset: replacement }] });
    expect((changed.document.objects[image.id] as RasterObject).assetId).toBe(replacement.id);
    expect(changed.document.assets[replacement.id]).toEqual(replacement);
    const reverted = undo(changed);
    expect((reverted.document.objects[image.id] as RasterObject).assetId).toBe('source');
    expect(reverted.document.assets.source).toBeDefined();
    const restored = redo(reverted);
    expect((restored.document.objects[image.id] as RasterObject).assetId).toBe(replacement.id);
  });

  it('persists the mask reference and embedded mask asset through YGS save and reopen', async () => {
    const { document, image } = fixture();
    const mask: RasterAsset = { id: 'mask', mimeType: 'image/png', byteLength: 1, contentHash: '', storageKey: 'embedded:mask', width: 2, height: 2, dataUrl: 'data:image/png;base64,AA==' };
    const applied = reduceDocument(document, { type: 'raster.mask.update', objectId: image.id, asset: mask });
    const reopened = await decodeYgs(await encodeYgs(applied));
    expect((reopened.objects[image.id] as RasterObject).maskAssetId).toBe(mask.id);
    expect(reopened.assets[mask.id]).toEqual(mask);
  });

  it('rejects a mask whose dimensions do not match the source image', () => {
    const { document, image } = fixture();
    const mask: RasterAsset = { id: 'wrong-mask', mimeType: 'image/png', byteLength: 1, contentHash: '', storageKey: 'embedded:wrong-mask', width: 1, height: 2, dataUrl: 'data:image/png;base64,AA==' };
    expect(() => reduceDocument(document, { type: 'raster.mask.update', objectId: image.id, asset: mask })).toThrow('matching the source image dimensions');
  });

  it('can clear an existing mask without deleting the original image asset', () => {
    const { document, image } = fixture();
    const mask: RasterAsset = { id: 'mask', mimeType: 'image/png', byteLength: 1, contentHash: '', storageKey: 'embedded:mask', width: 2, height: 2, dataUrl: 'data:image/png;base64,AA==' };
    const applied = reduceDocument(document, { type: 'raster.mask.update', objectId: image.id, asset: mask });
    const cleared = reduceDocument(applied, { type: 'raster.mask.update', objectId: image.id, asset: null });
    expect((cleared.objects[image.id] as RasterObject).maskAssetId).toBeNull();
    expect(cleared.assets.source).toBeDefined();
    expect(cleared.assets.mask).toBeUndefined();
  });
});
