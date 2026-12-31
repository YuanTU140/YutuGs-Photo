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

  it('translates object movement and multi-object transforms to native matrix commands', () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Transform bridge'));
    const layer = document.layers[0];
    const object = {
      id: 'shape-a', name: 'Shape A', layer_id: layer.id,
      transform: { matrix: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number], opacity: 0.8 },
      geometry: { kind: 'rectangle' as const, x: 0, y: 0, width: 20, height: 10, rx: 0, ry: 0 },
      fill: null,
      stroke: { paint: { type: 'none' as const }, width: 0, line_cap: 'butt', line_join: 'miter', miter_limit: 4, dash_array: [], dash_offset: 0 },
      clip_path: null, mask: null, blend_mode: 'normal', visible: true, locked: false,
    };
    document.objects.push(object);
    layer.object_ids.push(object.id);
    expect(toNativeEditCommandsV3({
      type: 'object.transform', id: object.id, matrix: [1, 0, 0, 1, 25, 40],
    }, document)).toEqual([{
      command: 'set_object_transform', object_id: object.id,
      transform: { matrix: [1, 0, 0, 1, 25, 40], opacity: 0.8 },
    }]);
    expect(toNativeEditCommandsV3({ type: 'object.reorder', id: object.id, direction: 'up' }, document)).toEqual([]);
    expect(toNativeEditCommandsV3({
      type: 'object.projective.batch',
      transforms: [{ id: object.id, matrix: [1, 0, 0, 0, 1, 0, 0.001, 0.002, 1] }],
    }, document)).toEqual([{
      command: 'set_object_projective_transform', object_id: object.id,
      transform: [1, 0, 0, 0, 1, 0, 0.001, 0.002, 1],
    }]);

  });

  it('translates native layer creation and deletion without a full-document reset', () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Layer lifecycle'));
    const layer = { id: 'layer-new', name: 'New layer', parentId: null, objectIds: [], visible: true, locked: false, opacity: 1, blendMode: 'normal', kind: 'vector' as const };
    expect(toNativeEditCommandsV3({ type: 'layer.add', layer, artboardId: document.artboards[0].id }, document)).toEqual([{
      command: 'insert_layer',
      artboard_id: document.artboards[0].id,
      layer_index: document.artboards[0].layer_ids.length,
      layer: expect.objectContaining({ id: layer.id, name: layer.name, object_ids: [], kind: 'vector' }),
    }]);
    expect(toNativeEditCommandsV3({ type: 'layer.delete', id: document.layers[0].id }, document)).toEqual([{
      command: 'delete_layer', layer_id: document.layers[0].id,
    }]);
  });

  it('refuses unsupported blend modes rather than silently degrading them', () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Unsupported blend'));
    expect(toNativeEditCommandsV3({
      type: 'layer.update', id: document.layers[0].id, patch: { blendMode: 'color-dodge' },
    }, document)).toBeNull();
  });


  it('routes object creation and paint edits through lossless native commands', () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Object bridge'));
    const layer = document.layers[0];
    const object = {
      id: 'rect-new', name: 'New rectangle', kind: 'rect' as const, layerId: layer.id,
      transform: [1, 0, 0, 1, 0, 0] as [number, number, number, number, number, number],
      opacity: 1, visible: true, locked: false,
      geometry: { x: 10, y: 20, width: 80, height: 40 },
      fill: '#ff0000', stroke: '#000000', strokeWidth: 2,
    };
    const added = toNativeEditCommandsV3({ type: 'object.add', object }, document);
    expect(added).toHaveLength(1);
    expect(added?.[0]).toMatchObject({
      command: 'insert_object', layer_index: 0,
      object: { id: 'rect-new', layer_id: layer.id, geometry: { kind: 'rectangle', x: 10, y: 20, width: 80, height: 40 } },
    });

    const withObject = { ...document, objects: [...document.objects, (added?.[0] as any).object], layers: [{ ...layer, object_ids: ['rect-new'] }] };
    const fill = toNativeEditCommandsV3({ type: 'object.update', id: 'rect-new', patch: { fill: '#00ff00' } }, withObject);
    expect(fill).toHaveLength(1);
    expect(fill?.[0]).toMatchObject({ command: 'set_object_fill', object_id: 'rect-new', fill: { type: 'solid' } });

    const stroke = toNativeEditCommandsV3({ type: 'object.update', id: 'rect-new', patch: { stroke: '#0000ff', strokeWidth: 5 } }, withObject);
    expect(stroke).toHaveLength(1);
    expect(stroke?.[0]).toMatchObject({ command: 'set_object_stroke', object_id: 'rect-new', stroke: { width: 5, paint: { type: 'solid' } } });
  });

  it('blocks geometry edits that cannot be represented without losing native data', () => {
    const document = ygs2ToNativeDocumentV3(createDocument('Geometry guard'));
    expect(() => toNativeEditCommandsV3({
      type: 'object.update', id: 'missing', patch: { geometry: { x: 1, y: 2, width: 3, height: 4 } } as never,
    }, document)).toThrow('YGS3 对象不存在：missing');
  });

  it('adds a layer without projecting existing YGS3-only objects through YGS2', () => {
    const document = ygs2ToNativeDocumentV3(createDocument('YGS3-only layer addition'));
    const layerId = document.layers[0].id;
    document.objects.push({
      id: 'native-only-object', name: 'Native only', layer_id: layerId,
      transform: { matrix: [1, 0, 0, 1, 0, 0], opacity: 1 },
      geometry: { kind: 'unknown', format: 'cdr', payload: '{"native":"preserve"}' },
      fill: null,
      stroke: { paint: { type: 'none' }, width: 0, line_cap: 'butt', line_join: 'miter', miter_limit: 4, dash_array: [], dash_offset: 0 },
      clip_path: null, mask: null, blend_mode: 'normal', visible: true, locked: false,
    });
    document.layers[0].object_ids.push('native-only-object');
    const newLayer = { id: 'layer-native-add', name: 'New native layer', parentId: null, objectIds: [], visible: true, locked: false, opacity: 1, blendMode: 'normal', kind: 'vector' as const };
    expect(toNativeEditCommandsV3({
      type: 'layer.add', layer: newLayer, artboardId: document.artboards[0].id,
    }, document)).toEqual([expect.objectContaining({
      command: 'insert_layer',
      layer: expect.objectContaining({ id: newLayer.id, name: newLayer.name }),
    })]);
  });

});
