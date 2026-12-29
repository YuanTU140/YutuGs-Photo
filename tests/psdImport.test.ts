import { describe, expect, it } from 'vitest';
import { auditPsdLayerTree, classifyPsdLayer, estimatePsdLayerPixels, MAX_PSD_DECODED_PIXELS, normalizePsdOpacity } from '../src/io/psd';
import { MAX_PSD_FILE_BYTES, PSD_DECODE_MEMORY_LIMIT } from '../src/io/psdWorker';

describe('PSD layer import preparation', () => {
  it('keeps PSD input and decoder memory budgets bounded', () => {
    expect(MAX_PSD_FILE_BYTES).toBe(512 * 1024 * 1024);
    expect(PSD_DECODE_MEMORY_LIMIT).toBe(512 * 1024 * 1024);
  });
  it('normalizes ag-psd byte opacity instead of clamping it to one', () => {
    expect(normalizePsdOpacity(255)).toBe(1);
    expect(normalizePsdOpacity(128)).toBeCloseTo(128 / 255);
    expect(normalizePsdOpacity(0)).toBe(0);
    expect(normalizePsdOpacity(0.5)).toBe(0.5);
  });

  it('distinguishes group, adjustment and pixel layers', () => {
    expect(classifyPsdLayer({ children: [] })).toBe('group');
    expect(classifyPsdLayer({ adjustment: { type: 'levels' } })).toBe('adjustment');
    expect(classifyPsdLayer({ canvas: {} })).toBe('pixel');
  });

  it('audits nested PSD structures and reports unsupported editable features', () => {
    const audit = auditPsdLayerTree([
      {
        name: '组',
        children: [
          { name: '文字', text: { text: 'hello' }, left: 0, top: 0, right: 100, bottom: 40 },
          { name: '蒙版层', mask: { disabled: false }, vectorMask: { paths: [] }, effects: { dropShadow: {} }, clipping: true },
          { name: '智能对象', smartObject: { id: 'source' } },
          { name: '曲线', adjustment: { type: 'curves' } },
        ],
      },
    ]);
    expect(audit.total).toBe(5);
    expect(audit.groups).toBe(1);
    expect(audit.maxDepth).toBe(1);
    expect(audit.textLayers).toBe(1);
    expect(audit.userMasks).toBe(1);
    expect(audit.vectorMasks).toBe(1);
    expect(audit.layerEffects).toBe(1);
    expect(audit.clippingLayers).toBe(1);
    expect(audit.smartObjects).toBe(1);
    expect(audit.adjustmentLayers).toBe(1);
    expect(audit.warnings).toHaveLength(7);
  });

  it('uses a bounded aggregate decoded-pixel budget to reduce peak memory pressure', () => {
    expect(MAX_PSD_DECODED_PIXELS).toBe(16_000_000);
    expect(() => auditPsdLayerTree([{ __ygsBitmap: { width: 8001, height: 8000 } }])).toThrow(/安全上限/);
  });

  it('rejects PSDs whose decoded layer bitmaps exceed the aggregate pixel budget', () => {
    expect(() => auditPsdLayerTree([
      { __ygsBitmap: { width: 8000, height: 8000 } },
      { __ygsBitmap: { width: 8000, height: 8000 } },
    ])).toThrow(/总像素/);
  });

  it('keeps the full import, Base64 asset and renderer working set within a conservative pixel budget', () => {
    expect(MAX_PSD_DECODED_PIXELS).toBe(16_000_000);
    expect(() => estimatePsdLayerPixels([{ left: 0, top: 0, right: 5000, bottom: 4000 }])).toThrow(/预计图层及蒙版解码总像素/);
  });

  it('preflights aggregate layer and mask pixels before raster decoding', () => {
    expect(estimatePsdLayerPixels([
      { left: 0, top: 0, right: 1000, bottom: 1000, mask: { left: 0, top: 0, right: 1000, bottom: 1000 } },
      { left: 0, top: 0, right: 2000, bottom: 1000 },
    ])).toBe(4_000_000); // layer pixels + independent user-mask pixels + second layer pixels
    expect(() => estimatePsdLayerPixels([
      { left: 0, top: 0, right: 8000, bottom: 8000 },
      { left: 0, top: 0, right: 8000, bottom: 8000 },
    ])).toThrow(/预计图层及蒙版解码总像素/);
  });

  it('rejects excessive nesting, layer counts and unsafe layer bounds', () => {
    expect(() => auditPsdLayerTree([{ children: [{ children: [{ children: [] }] }] }], 500, 1)).toThrow(/嵌套/);
    expect(() => auditPsdLayerTree([{ name: '1' }, { name: '2' }], 1)).toThrow(/图层数量/);
    expect(() => auditPsdLayerTree([{ left: 0, top: 0, right: 20000, bottom: 20000 }])).toThrow(/边界/);
  });
});
