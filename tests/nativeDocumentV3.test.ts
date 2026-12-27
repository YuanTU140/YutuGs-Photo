import { describe, expect, it } from 'vitest';
import { createDocument, identityMatrix, type VectorObject } from '../src/core/model';
import { auditYgs2DocumentForV3Migration, nativeDocumentV3ToYgs2, ygs2ToNativeDocumentV3 } from '../src/core/nativeDocumentV3';

describe('YGS3 native document schema compatibility', () => {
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
    };
    document.objects[object.id] = object;
    layer.objectIds.push(object.id);
    document.guides = [{ id: 'guide-1', axis: 'x', position: 20 }];
    document.spotInks = [{ id: 'spot-1', name: 'Brand Red', color: '#ff0000', kind: 'spot' }];

    const audit = auditYgs2DocumentForV3Migration(document);
    expect(audit.canBecomeCanonical).toBe(false);
    expect(audit.blockers).toEqual(expect.arrayContaining([
      expect.stringContaining('图层类型'),
      expect.stringContaining('图层填充不透明度'),
      expect.stringContaining('对象名称'),
      expect.stringContaining('透视变换'),
      expect.stringContaining('渐变扩展属性'),
      expect.stringContaining('描边端点'),
      expect.stringContaining('参考线'),
      expect.stringContaining('专色表'),
      expect.stringContaining('色彩管理配置'),
    ]));
  });

  it('does not report a document as migration-safe while YGS2-only print metadata remains', () => {
    const audit = auditYgs2DocumentForV3Migration(createDocument('Baseline'));
    expect(audit.canBecomeCanonical).toBe(false);
    expect(audit.blockers).toContain('色彩管理配置仍只保存在 YGS2 兼容快照');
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
});
