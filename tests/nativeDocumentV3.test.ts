import { describe, expect, it } from 'vitest';
import { createDocument, identityMatrix, type VectorObject } from '../src/core/model';
import { nativeDocumentV3ToYgs2, ygs2ToNativeDocumentV3 } from '../src/core/nativeDocumentV3';

describe('YGS3 native document schema compatibility', () => {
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
