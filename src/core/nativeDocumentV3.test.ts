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
    doc.colorManagement = { workingRgbProfile: 'sRGB IEC61966-2.1', outputCmykProfile: { name: 'FOGRA39', sha256: 'abc123' }, renderingIntent: 'relative-colorimetric', blackPointCompensation: true, totalInkLimit: 300 };
    doc.documentSetup = { applicationMode: 'photo', presetCategory: 'Print', orientation: 'landscape', bitDepth: 16, pixelAspectRatio: 'square', colorProfileName: 'sRGB', artboardColumns: 2, artboardSpacing: 20, bleedMm: { top: 3, right: 3, bottom: 3, left: 3 }, rasterEffectsPpi: 300, previewMode: 'overprint', alignNewObjectsToPixelGrid: false };
    doc.packaging = { bagType: 'stand-up pouch', capacity: '500g', widthCm: 18, heightCm: 28, leftMFoldCm: 3, rightMFoldCm: 3, bleedMm: 0.5 };
    doc.spotInks = [{ id: 'spot-1', name: 'PANTONE 186 C', color: '#c8102e', kind: 'spot' }];
    doc.adjustments = { [layer.id]: [{ id: 'adj-1', kind: 'levels', enabled: true, opacity: 0.8, parameters: { input: [0, 255] }, maskAssetId: null }] };
    doc.sourceFiles = [{ id: 'source-1', name: 'original.ai', mimeType: 'application/postscript', dataUrl: 'data:application/postscript;base64,QUJD', byteLength: 3 }];
    const native = ygs2ToNativeDocumentV3(doc);
    expect(native.magic).toBe('YGS3');
    expect(native.objects[0].geometry).toMatchObject({ kind: 'rectangle', x: 12, y: 24, width: 160, height: 90 });
    const restored = nativeDocumentV3ToYgs2(native);
    expect(restored.guides).toEqual(doc.guides);
    expect(native.spot_inks[0]).toMatchObject({ id: 'spot-1', name: 'PANTONE 186 C' });
    expect(native.source_files[0]).toMatchObject({ id: 'source-1', name: 'original.ai', byte_length: 3 });
    expect(restored.colorManagement).toEqual(doc.colorManagement);
    expect(restored.documentSetup).toEqual(doc.documentSetup);
    expect(restored.packaging).toEqual(doc.packaging);
    expect(restored.spotInks).toEqual(doc.spotInks);
    expect(restored.adjustments).toEqual(doc.adjustments);
    expect(restored.sourceFiles).toEqual(doc.sourceFiles);
    expect(restored.objects[id]).toMatchObject({ kind: 'rect', opacity: 0.75, fill: '#ff0000' });
  });

  it('rejects a YGS3 document without a compatibility snapshot for reverse migration', () => {
    const doc = createDocument();
    const native = ygs2ToNativeDocumentV3(doc);
    delete native.source_payloads.ygs2_json;
    expect(() => nativeDocumentV3ToYgs2(native)).toThrow(/兼容快照/);
  });
});
