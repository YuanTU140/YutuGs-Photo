import { describe, expect, it } from 'vitest';
import { createDocument, createId, identityMatrix, type VectorObject } from './model';
import { nativeDocumentV3ToYgs2, ygs2ToNativeDocumentV3 } from './nativeDocumentV3';

describe('YGS2/YGS3 compatibility mapping', () => {
  it('maps core geometry to YGS3 and restores YGS2-only metadata', () => {
    const doc = createDocument('mapping fixture', 640, 480);
    const layer = doc.layers[0];
    const id = createId('rect');
    const rect: VectorObject = {
      id, name: 'Red rectangle', kind: 'rect',
      geometry: { x: 12, y: 24, width: 160, height: 90 },
      transform: identityMatrix(), opacity: 0.75, visible: true, locked: false,
      layerId: layer.id, fill: '#ff0000', stroke: '#000000', strokeWidth: 2,
    };
    doc.objects[id] = rect;
    layer.objectIds.push(id);
    doc.guides = [{ id: 'guide-1', axis: 'x', position: 20 }];
    const native = ygs2ToNativeDocumentV3(doc);
    expect(native.magic).toBe('YGS3');
    expect(native.objects[0].geometry).toMatchObject({ kind: 'rectangle', x: 12, y: 24, width: 160, height: 90 });
    const restored = nativeDocumentV3ToYgs2(native);
    expect(restored.guides).toEqual(doc.guides);
    expect(restored.objects[id]).toMatchObject({ kind: 'rect', opacity: 0.75, fill: '#ff0000' });
  });

  it('rejects a YGS3 document without a compatibility snapshot for reverse migration', () => {
    const doc = createDocument();
    const native = ygs2ToNativeDocumentV3(doc);
    delete native.source_payloads.ygs2_json;
    expect(() => nativeDocumentV3ToYgs2(native)).toThrow(/兼容快照/);
  });
});
