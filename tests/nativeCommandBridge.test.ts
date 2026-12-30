import { describe, expect, it } from 'vitest';
import { createDocument } from '../src/core/model';
import { ygs2ToNativeDocumentV3 } from '../src/core/nativeDocumentV3';
import { toNativeEditCommandsV3 } from '../src/core/nativeCommandBridge';

describe('YGS3 native command bridge', () => {
  it('translates layer visibility, lock, opacity, fill opacity, blend mode and order', () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Layer bridge'));
    const layer = document.layers[0];
    const commands = toNativeEditCommandsV3({
      type: 'layer.update',
      id: layer.id,
      patch: { name: 'Artwork', visible: false, locked: true, opacity: 0.7, fillOpacity: 0.4, blendMode: 'multiply' },
    }, document);
    expect(commands).toEqual([
      { command: 'rename_layer', layer_id: layer.id, name: 'Artwork' },
      { command: 'set_layer_visibility', layer_id: layer.id, visible: false },
      { command: 'set_layer_locked', layer_id: layer.id, locked: true },
      { command: 'set_layer_opacity', layer_id: layer.id, opacity: 0.7 },
      { command: 'set_layer_fill_opacity', layer_id: layer.id, fill_opacity: 0.4 },
      { command: 'set_layer_blend_mode', layer_id: layer.id, blend_mode: 'multiply' },
    ]);
    expect(toNativeEditCommandsV3({
      type: 'layer.reorder', id: layer.id, artboardId: document.artboards[0].id, toIndex: 0,
    }, document)).toEqual([{
      command: 'reorder_layer', layer_id: layer.id, artboard_id: document.artboards[0].id, target_index: 0,
    }]);
  });

  it('refuses unsupported blend modes rather than silently degrading them', () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Unsupported blend'));
    expect(toNativeEditCommandsV3({
      type: 'layer.update', id: document.layers[0].id, patch: { blendMode: 'color-dodge' },
    }, document)).toBeNull();
  });

  it('does not emit a command for an object reorder already at the requested edge', () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Empty layer'));
    expect(toNativeEditCommandsV3({
      type: 'object.reorder', id: 'missing', direction: 'up',
    }, document)).toThrow();
  });
});
