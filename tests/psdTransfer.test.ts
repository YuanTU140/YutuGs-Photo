import { describe, expect, it } from 'vitest';
import { preparePsdTransfer } from '../src/io/psdTransfer';

class FakeBitmap {
  readonly width = 16;
  readonly height = 16;
  close() {}
}

class FakeOffscreenCanvas {
  readonly width = 16;
  readonly height = 16;
  bitmap = new FakeBitmap();
  getContext() { return {}; }
  transferToImageBitmap() { return this.bitmap as unknown as ImageBitmap; }
}

describe('PSD worker transferable preparation', () => {
  it('converts canvases on root and deeply nested PSD layer objects', () => {
    const rootCanvas = new FakeOffscreenCanvas();
    const nestedCanvas = new FakeOffscreenCanvas();
    const psd: Record<string, unknown> = {
      canvas: rootCanvas,
      children: [{ name: 'group', children: [{ name: 'layer', canvas: nestedCanvas }] }],
    };

    const transfer = preparePsdTransfer(psd);
    const group = (psd.children as Array<Record<string, unknown>>)[0];
    const layer = (group.children as Array<Record<string, unknown>>)[0];

    expect(transfer).toHaveLength(2);
    expect(psd.__ygsBitmap).toBe(rootCanvas.bitmap);
    expect(layer.__ygsBitmap).toBe(nestedCanvas.bitmap);
    expect('canvas' in psd).toBe(false);
    expect('canvas' in layer).toBe(false);
    expect(transfer).toContain(rootCanvas.bitmap);
    expect(transfer).toContain(nestedCanvas.bitmap);
  });

  it('handles cyclic metadata without recursion loops', () => {
    const canvas = new FakeOffscreenCanvas();
    const layer: Record<string, unknown> = { canvas };
    layer.self = layer;
    const transfer = preparePsdTransfer({ children: [layer] });
    expect(transfer).toHaveLength(1);
    expect(layer.__ygsBitmap).toBe(canvas.bitmap);
  });
});
