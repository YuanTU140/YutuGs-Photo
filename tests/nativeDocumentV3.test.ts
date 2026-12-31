import { describe, expect, it } from 'vitest';
import { createDocument, identityMatrix, type VectorObject } from '../src/core/model';
import { auditYgs2DocumentForV3Migration, nativeDocumentV3ToCanvasProjection, nativeDocumentV3ToYgs2, ygs2ToNativeDocumentV3 } from '../src/core/nativeDocumentV3';
import { toNativeEditCommandsV3 } from '../src/core/nativeCommandBridge';

describe('YGS3 native document schema compatibility', () => {
  it('round-trips names, transforms, gradient paints, stroke attributes and layer state', () => {
    const document = createDocument('Field parity');
    const layer = document.layers[0];
    layer.name = 'Artwork';
    layer.visible = false;
    layer.opacity = 0.65;
    layer.blendMode = 'multiply';
    layer.kind = 'group';
    layer.fillOpacity = 0.75;
    const object: VectorObject = {
      id: 'styled-rect',
      name: 'Brand panel',
      kind: 'rect',
      geometry: { x: 10, y: 20, width: 300, height: 180 },
      transform: [1, 0.25, -0.5, 1, 40, 60],
      projectiveTransform: [1, 0, 0, 0, 1, 0, 0.001, 0.002, 1],
      opacity: 0.8,
      visible: true,
      locked: false,
      layerId: layer.id,
      fill: null,
      gradient: { startColor: '#ff0000', endColor: '#0000ff', angle: 30 },
      stroke: '#00ff00',
      strokeWidth: 3.5,
      strokeLinecap: 'round',
      strokeLinejoin: 'bevel',
      strokeDasharray: '4 2',
      strokeMiterlimit: 7,
      compositeMode: 'erase',
    };
    document.objects[object.id] = object;
    layer.objectIds.push(object.id);

    const native = ygs2ToNativeDocumentV3(document);
    expect(native.objects[0].name).toBe('Brand panel');
    expect(native.objects[0].transform.matrix).toEqual([1, 0.25, -0.5, 1, 40, 60]);
    expect(native.objects[0].projective_transform).toEqual([1, 0, 0, 0, 1, 0, 0.001, 0.002, 1]);
    expect(native.objects[0].fill?.type).toBe('gradient');
    expect(native.objects[0].stroke.line_cap).toBe('round');
    expect(native.objects[0].stroke.line_join).toBe('bevel');
    expect(native.objects[0].stroke.dash_array).toEqual([4, 2]);
    expect(native.objects[0].blend_mode).toBe('erase');
    expect(native.layers[0]).toMatchObject({ kind: 'group', fill_opacity: 0.75 });

    const restored = nativeDocumentV3ToYgs2(native);
    const restoredObject = restored.objects[object.id] as VectorObject;
    expect(restoredObject.name).toBe('Brand panel');
    expect(restoredObject.transform).toEqual([1, 0.25, -0.5, 1, 40, 60]);
    expect(restoredObject.projectiveTransform).toEqual([1, 0, 0, 0, 1, 0, 0.001, 0.002, 1]);
    expect(restoredObject.gradient?.startColor).toBe('#ff0000');
    expect(restoredObject.gradient?.endColor).toBe('#0000ff');
    expect(restoredObject.stroke).toBe('#00ff00');
    expect(restoredObject.strokeLinecap).toBe('round');
    expect(restoredObject.strokeLinejoin).toBe('bevel');
    expect(restoredObject.strokeDasharray).toBe('4 2');
    expect(restoredObject.strokeMiterlimit).toBe(7);
    expect(restoredObject.compositeMode).toBe('erase');
    expect(restored.layers[0]).toMatchObject({ name: 'Artwork', visible: false, opacity: 0.65, blendMode: 'multiply', kind: 'group', fillOpacity: 0.75 });
  });

  it('preserves Photoshop Pass Through group blending through YGS3 validation and roundtrip', () => {
    const document = createDocument('Pass Through group');
    document.layers[0].kind = 'group';
    document.layers[0].blendMode = 'pass through';
    const audit = auditYgs2DocumentForV3Migration(document);
    expect(audit.blockers.some(item => item.includes('图层混合模式'))).toBe(false);
    const native = ygs2ToNativeDocumentV3(document);
    expect(native.layers[0].blend_mode).toBe('pass_through');
    const restored = nativeDocumentV3ToYgs2(native);
    expect(restored.layers[0].blendMode).toBe('pass through');
  });

  it('preserves PSD-native layer metadata through the YGS2/YGS3 bridge', () => {
    const document = createDocument('PSD layer metadata');
    document.layers[0].psd = {
      sourceLayerId: 91, sectionType: 'pixel', blendKey: 'mul ', clipping: true,
      transparencyProtected: true, positionProtected: false, compositeProtected: false,
      sourceBounds: { left: -12, top: 4, right: 188, bottom: 204 },
      userMask: { bounds: { left: 0, top: 0, right: 200, bottom: 200 }, defaultColor: 255,
        disabled: false, inverted: false, relative: false, density: 0.75, feather: 2.5, channelAssetId: null },
      vectorMask: { path: 'M0 0L10 10' }, effects: { dropShadow: { enabled: true } },
      textEngineData: 'EngineData payload', smartObject: { uniqueId: 'linked-123' },
      adjustment: { type: 'curves', points: [[0, 0], [255, 255]] }, fillData: { type: 'solid' },
      additionalChannels: [{ channelId: -2, compression: 'zip', bitDepth: 16, byteLength: 4096 }],
      taggedBlocks: [{ signature: '8BIM', key: 'luni', payloadBase64: 'AQID' }],
      unknownData: [{ signature: '8BIM', key: 'zzzz', payloadBase64: 'BAUG' }],
    };
    const native = ygs2ToNativeDocumentV3(document);
    expect(native.layers[0].psd).toMatchObject({
      source_layer_id: 91, clipping: true, blend_key: 'mul ',
      user_mask: { density: 0.75, feather: 2.5 }, effects: { dropShadow: { enabled: true } },
      smart_object: { uniqueId: 'linked-123' }, additional_channels: [{ channel_id: -2, bit_depth: 16 }],
      unknown_data: [{ key: 'zzzz', payload_base64: 'BAUG' }],
    });
    const restored = nativeDocumentV3ToYgs2(native);
    expect(restored.layers[0].psd).toEqual(document.layers[0].psd);
  });


  it('preserves artboard and canvas guides in the native model and roundtrip', () => {
    const document = createDocument('Guide migration');
    document.units = 'mm';
    document.resolutionDpi = 240;
    document.guides = [
      { id: 'guide-v', axis: 'x', position: 125, locked: true, visible: false, color: '#ff0000', artboardId: document.artboards[0].id, scope: 'artboard' },
      { id: 'guide-h', axis: 'y', position: 240, locked: false, visible: true, scope: 'canvas' },
    ];
    const native = ygs2ToNativeDocumentV3(document);
    expect(native.units).toBe('mm');
    expect(native.resolution_dpi).toBe(240);
    expect(native.guides).toHaveLength(2);
    expect(native.guides?.[0]).toMatchObject({ axis: 'x', position: 125, locked: true, visible: false, artboard_id: document.artboards[0].id, scope: 'artboard' });
    expect(native.guides?.[1]).toMatchObject({ axis: 'y', position: 240, scope: 'canvas' });
    const restored = nativeDocumentV3ToYgs2(native);
    expect(restored.guides).toEqual(document.guides);
    expect(restored.units).toBe('mm');
    expect(restored.resolutionDpi).toBe(240);
    expect(auditYgs2DocumentForV3Migration(document).blockers.some(item => item.includes('参考线'))).toBe(false);
  });

  it('preserves text baseline coordinates in the native model and roundtrip', () => {
    const document = createDocument('Text coordinates');
    const layer = document.layers[0];
    const text: VectorObject = {
      id: 'positioned-text', name: 'Headline', kind: 'text',
      geometry: { x: 125, y: 240, text: 'YGS3', fontSize: 48, fontFamily: 'Arial', fontWeight: 'bold' },
      transform: identityMatrix(), opacity: 1, visible: true, locked: false, layerId: layer.id,
      fill: '#111111', stroke: null, strokeWidth: 0,
    };
    document.objects[text.id] = text;
    layer.objectIds.push(text.id);
    const native = ygs2ToNativeDocumentV3(document);
    expect(native.objects[0].geometry.kind).toBe('text');
    if (native.objects[0].geometry.kind !== 'text') throw new Error('Expected text geometry');
    expect(native.objects[0].geometry.data).toMatchObject({ x: 125, y: 240 });
    const restored = nativeDocumentV3ToYgs2(native);
    expect((restored.objects[text.id] as VectorObject).geometry).toMatchObject({ x: 125, y: 240 });
  });

  it('projects native YGS3 layer additions and deletions into the compatibility renderer', () => {
    const native = ygs2ToNativeDocumentV3(createDocument('Layer projection'));
    const board = native.artboards[0];
    native.layers.push({
      id: 'native-added-layer', name: 'Native added layer', parent_id: null, object_ids: [],
      visible: true, locked: false, opacity: 1, fill_opacity: null, blend_mode: 'normal', kind: 'vector', psd: null,
    });
    board.layer_ids.push('native-added-layer');
    let restored = nativeDocumentV3ToYgs2(native);
    expect(restored.layers.some(layer => layer.id === 'native-added-layer')).toBe(true);
    expect(restored.artboards[0].layerIds).toContain('native-added-layer');

    native.layers = native.layers.filter(layer => layer.id !== 'native-added-layer');
    board.layer_ids = board.layer_ids.filter(id => id !== 'native-added-layer');
    restored = nativeDocumentV3ToYgs2(native);
    expect(restored.layers.some(layer => layer.id === 'native-added-layer')).toBe(false);
    expect(restored.artboards[0].layerIds).not.toContain('native-added-layer');
  });

  it('rejects malformed embedded asset data instead of silently dropping bytes', () => {
    const document = createDocument('Invalid asset');
    document.assets['broken-asset'] = {
      id: 'broken-asset', mimeType: 'image/png', byteLength: 4, contentHash: 'hash',
      storageKey: '', width: 1, height: 1, dataUrl: 'data:image/png;base64,%%%invalid%%%',
    };
    expect(() => ygs2ToNativeDocumentV3(document)).toThrow('资源数据 URL 解码失败');
  });

  it('rejects reverse conversion when a new YGS3 object has no legacy representation', () => {
    const native = ygs2ToNativeDocumentV3(createDocument('New object guard'));
    native.objects.push({
      id: 'new-object',
      name: 'New object',
      layer_id: native.layers[0].id,
      transform: { matrix: [1, 0, 0, 1, 0, 0], opacity: 1 },
      geometry: { kind: 'rectangle', x: 0, y: 0, width: 10, height: 10, rx: 0, ry: 0 },
      fill: { type: 'none' },
      stroke: { paint: { type: 'none' }, width: 0, line_cap: 'butt', line_join: 'miter', miter_limit: 4, dash_array: [], dash_offset: 0 },
      clip_path: null,
      mask: null,
      blend_mode: 'normal',
      visible: true,
      locked: false,
    });
    native.layers[0].object_ids.push('new-object');
    expect(() => nativeDocumentV3ToYgs2(native)).toThrow('新增对象尚未具备安全的 YGS2 回退映射');
  });

  it('blocks canonical migration when legacy-only data would be lost', () => {
    const document = createDocument('Migration audit');
    const layer = document.layers[0];
    layer.kind = 'adjustment';
    layer.fillOpacity = 0.7;
    const object: VectorObject = {
      id: 'legacy-object',
      name: 'Named object',
      kind: 'rect',
      geometry: { x: 1, y: 2, width: 30, height: 40 },
      transform: identityMatrix(),
      projectiveTransform: [1, 0, 0, 0, 1, 0, 0, 0, 1],
      opacity: 1,
      visible: true,
      locked: false,
      layerId: layer.id,
      fill: '#ff0000',
      stroke: '#000000',
      strokeWidth: 2,
      strokeLinecap: 'round',
      gradient: { startColor: '#ff0000', endColor: '#0000ff', angle: 45 },
      filter: { kind: 'brightness', amount: 1.2 },
    };
    document.objects[object.id] = object;
    layer.objectIds.push(object.id);
    document.guides = [{ id: 'guide-1', axis: 'x', position: 20 }];
    document.spotInks = [{ id: 'spot-1', name: 'Brand Red', color: '#ff0000', kind: 'spot' }];

    const audit = auditYgs2DocumentForV3Migration(document);
    expect(audit.canBecomeCanonical).toBe(false);
    expect(audit.blockers).toEqual(expect.arrayContaining([
      expect.stringContaining('滤镜属性'),
    ]));
    expect(audit.blockers.some(item => item.includes('透视变换'))).toBe(false);
    // Spot inks and color-management settings now have native YGS3 fields;
    // they must no longer be reported as data-loss blockers.
    expect(audit.blockers.some(item => item.includes('专色表'))).toBe(false);
    expect(audit.blockers.some(item => item.includes('色彩管理配置'))).toBe(false);
    const native = ygs2ToNativeDocumentV3(document);
    expect(native.spot_inks).toMatchObject([{ id: 'spot-1', name: 'Brand Red', kind: 'spot' }]);
    expect(native.color_management).toMatchObject({
      workingRgbProfile: 'sRGB IEC61966-2.1',
      renderingIntent: 'relative-colorimetric',
    });
    expect(audit.blockers.some(item => item.includes('图层类型'))).toBe(false);
    expect(audit.blockers.some(item => item.includes('图层填充不透明度'))).toBe(false);
    expect(audit.blockers.some(item => item.includes('对象名称'))).toBe(false);
    expect(audit.blockers.some(item => item.includes('渐变扩展属性'))).toBe(false);
    expect(audit.blockers.some(item => item.includes('描边端点'))).toBe(false);
  });

  it('reports real YGS2-to-YGS3 projection failures as migration blockers instead of throwing', () => {
    const document = createDocument('Projection failure audit');
    const layer = document.layers[0];
    const object: VectorObject = {
      id: 'malformed-dash',
      name: 'Malformed dash',
      kind: 'rect',
      geometry: { x: 0, y: 0, width: 20, height: 20 },
      transform: identityMatrix(),
      opacity: 1,
      visible: true,
      locked: false,
      layerId: layer.id,
      fill: '#ffffff',
      stroke: '#000000',
      strokeWidth: 2,
      strokeDasharray: '4 nope',
    };
    document.objects[object.id] = object;
    layer.objectIds.push(object.id);

    expect(() => auditYgs2DocumentForV3Migration(document)).not.toThrow();
    const audit = auditYgs2DocumentForV3Migration(document);
    expect(audit.canBecomeCanonical).toBe(false);
    expect(audit.blockers.some(item => item.includes('YGS2→YGS3 实际转换失败') && item.includes('虚线'))).toBe(true);
  });

  it('blocks image objects whose raster bytes have neither embedded data nor a storage reference', () => {
    const document = createDocument('Missing raster payload');
    const layer = document.layers[0];
    document.assets['asset-missing-payload'] = {
      id: 'asset-missing-payload',
      mimeType: 'image/png',
      byteLength: 128,
      contentHash: '',
      storageKey: '',
      width: 10,
      height: 10,
    };
    document.objects['image-missing-payload'] = {
      id: 'image-missing-payload',
      name: 'Missing image bytes',
      kind: 'image',
      assetId: 'asset-missing-payload',
      x: 0,
      y: 0,
      width: 10,
      height: 10,
      transform: identityMatrix(),
      opacity: 1,
      visible: true,
      locked: false,
      layerId: layer.id,
    };
    layer.objectIds.push('image-missing-payload');

    const audit = auditYgs2DocumentForV3Migration(document);
    expect(audit.canBecomeCanonical).toBe(false);
    expect(audit.blockers).toContain('图像资源缺少可迁移的数据或存储地址：asset-missing-payload');
  });

  it('allows canonical migration when color-management metadata is represented natively', () => {
    const document = createDocument('Baseline');
    const audit = auditYgs2DocumentForV3Migration(document);
    expect(audit.canBecomeCanonical).toBe(true);
    expect(audit.blockers).not.toContain('色彩管理配置仍只保存在 YGS2 兼容快照');
    expect(ygs2ToNativeDocumentV3(document).color_management).toEqual(document.colorManagement);
  });

  it('preserves editable path nodes, Bézier handles and even-odd fill rule', () => {
    const document = createDocument('Editable path');
    const layer = document.layers[0];
    const pathId = 'path-evenodd';
    const path: VectorObject = {
      id: pathId,
      name: 'Compound path',
      kind: 'path',
      geometry: {
        nodes: [
          { anchor: { x: 0, y: 0 }, inHandle: null, outHandle: { x: 12, y: 0 }, kind: 'smooth' },
          { anchor: { x: 30, y: 20 }, inHandle: { x: 18, y: 20 }, outHandle: null, kind: 'smooth' },
        ],
        segments: [{ type: 'move', to: 0 }, { type: 'cubic', from: 0, to: 1 }],
        closed: false,
        fillRule: 'evenodd',
      },
      transform: identityMatrix(),
      opacity: 1,
      visible: true,
      locked: false,
      layerId: layer.id,
      fill: '#ff0000',
      stroke: null,
      strokeWidth: 0,
    };
    document.objects[pathId] = path;
    layer.objectIds.push(pathId);

    const native = ygs2ToNativeDocumentV3(document);
    const nativePath = native.objects[0].geometry;
    expect(nativePath.kind).toBe('path');
    if (nativePath.kind !== 'path') throw new Error('Expected native path geometry');
    expect(nativePath.path.fill_rule).toBe('evenodd');
    expect(nativePath.path.nodes).toHaveLength(2);
    expect(nativePath.path.nodes[0].outHandle).toEqual({ x: 12, y: 0 });
    expect(nativePath.path.nodes[1].inHandle).toEqual({ x: 18, y: 20 });

    const restored = nativeDocumentV3ToYgs2(native);
    const restoredPath = restored.objects[pathId];
    expect(restoredPath.kind).toBe('path');
    if (restoredPath.kind !== 'path') throw new Error('Expected restored path geometry');
    expect(restoredPath.geometry.fillRule).toBe('evenodd');
    expect(restoredPath.geometry.nodes).toHaveLength(2);
    expect(restoredPath.geometry.nodes[0]).toEqual({
      anchor: { x: 0, y: 0 },
      inHandle: null,
      outHandle: { x: 12, y: 0 },
      kind: 'smooth',
    });
    expect(restoredPath.geometry.nodes[1]).toEqual({
      anchor: { x: 30, y: 20 },
      inHandle: { x: 18, y: 20 },
      outHandle: null,
      kind: 'smooth',
    });
  });

  it('creates a display-only canvas projection for native imports without a YGS2 snapshot', () => {
    const source = createDocument('Native CDR projection', 420, 297);
    const layer = source.layers[0];
    const shape: VectorObject = {
      id: 'cdr-rect', name: 'Imported rectangle', kind: 'rect',
      geometry: { x: 12, y: 18, width: 90, height: 45 },
      transform: identityMatrix(), opacity: 0.8, visible: true, locked: false, layerId: layer.id,
      fill: '#cc3300', stroke: '#222222', strokeWidth: 1.5,
    };
    source.objects[shape.id] = shape;
    layer.objectIds.push(shape.id);
    const native = ygs2ToNativeDocumentV3(source);
    delete native.source_payloads.ygs2_json;
    native.name = 'Imported CDR';
    native.units = 'mm';

    native.objects.push({
      ...native.objects[0], id: 'cdr-unknown', name: 'Preserved unknown shape',
      geometry: { kind: 'unknown', format: 'cdr', payload: 'opaque-source-payload' },
    });
    native.layers[0].object_ids.push('cdr-unknown');

    const projection = nativeDocumentV3ToCanvasProjection(native);
    expect(projection.id).toBe(native.id);
    expect(projection.name).toBe('Imported CDR');
    expect(projection.units).toBe('mm');
    expect(projection.artboards[0]).toMatchObject({ width: 420, height: 297 });
    expect(projection.objects['cdr-rect']).toMatchObject({ name: 'Imported rectangle', kind: 'rect' });
    expect(projection.layers[0].objectIds).toEqual(['cdr-rect']);
    expect(projection.objects['cdr-unknown']).toBeUndefined();
    expect(native.objects.some(item => item.id === 'cdr-unknown')).toBe(true);
    expect(native.source_payloads.ygs2_json).toBeUndefined();
  });

  it('keeps the strict lossless restore API strict when no source snapshot exists', () => {
    const native = ygs2ToNativeDocumentV3(createDocument('No legacy snapshot'));
    delete native.source_payloads.ygs2_json;
    expect(() => nativeDocumentV3ToYgs2(native)).toThrow('没有 YGS2 兼容快照');
    expect(nativeDocumentV3ToCanvasProjection(native).name).toBe('No legacy snapshot');
  });

});


describe('YGS3 native path edit command translation', () => {
  function fixture() {
    const document = createDocument('Native path command fixture');
    const layer = document.layers[0];
    const path: VectorObject = {
      id: 'native-editable-path',
      name: 'Editable path',
      kind: 'path',
      geometry: {
        nodes: [
          { anchor: { x: 10, y: 20 }, inHandle: null, outHandle: { x: 14, y: 20 }, kind: 'smooth' },
          { anchor: { x: 80, y: 20 }, inHandle: { x: 76, y: 20 }, outHandle: null, kind: 'corner' },
        ],
        segments: [{ type: 'move', to: 0 }, { type: 'cubic', from: 0, to: 1 }],
        closed: false,
        fillRule: 'nonzero',
      },
      transform: identityMatrix(), opacity: 1, visible: true, locked: false,
      layerId: layer.id, fill: '#000000', stroke: '#000000', strokeWidth: 1,
    };
    document.objects[path.id] = path;
    layer.objectIds.push(path.id);
    return { document, path };
  }

  it('translates anchor and Bézier handle changes to Rust set_path_node commands', () => {
    const { document, path } = fixture();
    const native = ygs2ToNativeDocumentV3(document);
    const geometry = structuredClone(path.geometry) as import('../src/core/model').VectorPath;
    geometry.nodes[0] = { ...geometry.nodes[0], anchor: { x: 12, y: 24 }, outHandle: { x: 18, y: 25 } };

    expect(toNativeEditCommandsV3({
      type: 'object.update', id: path.id, patch: { geometry },
    }, native)).toEqual([{
      command: 'set_path_node', object_id: path.id, node_index: 0, node: geometry.nodes[0],
    }]);
  });

  it('translates multi-anchor edits as one atomic native command batch', () => {
    const { document, path } = fixture();
    const native = ygs2ToNativeDocumentV3(document);
    const geometry = structuredClone(path.geometry) as import('../src/core/model').VectorPath;
    geometry.nodes[0].anchor = { x: 11, y: 21 };
    geometry.nodes[1].anchor = { x: 82, y: 22 };

    const commands = toNativeEditCommandsV3({
      type: 'object.update.batch', patches: [{ id: path.id, patch: { geometry } }],
    }, native);
    expect(commands).toHaveLength(2);
    expect(commands?.map(command => command.command)).toEqual(['set_path_node', 'set_path_node']);
  });

  it('translates path topology changes to a validated Rust path-geometry command', () => {
    const { document, path } = fixture();
    const native = ygs2ToNativeDocumentV3(document);
    const geometry = structuredClone(path.geometry) as import('../src/core/model').VectorPath;
    geometry.nodes.splice(1, 0, {
      anchor: { x: 45, y: 35 }, inHandle: null, outHandle: null, kind: 'corner',
    });
    geometry.segments = [
      { type: 'move', to: 0 },
      { type: 'line', to: 1 },
      { type: 'cubic', from: 1, to: 2 },
    ];

    expect(toNativeEditCommandsV3({
      type: 'object.update', id: path.id, patch: { geometry },
    }, native)).toEqual([{
      command: 'set_path_geometry',
      object_id: path.id,
      path: {
        nodes: geometry.nodes,
        segments: geometry.segments,
        closed: false,
        fill_rule: 'nonzero',
      },
    }]);
  });

  it('refuses non-finite path coordinates rather than mutating native state', () => {
    const { document, path } = fixture();
    const native = ygs2ToNativeDocumentV3(document);
    const geometry = structuredClone(path.geometry) as import('../src/core/model').VectorPath;
    geometry.nodes[0].anchor.x = Number.NaN;

    expect(toNativeEditCommandsV3({
      type: 'object.update', id: path.id, patch: { geometry },
    }, native)).toBeNull();
  });
});
