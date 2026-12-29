/**
 * Convert every OffscreenCanvas reachable from a PSD parser result into a
 * transferable ImageBitmap before postMessage. A single nested canvas left in
 * the object graph makes the entire structured-clone operation fail.
 */
export function preparePsdTransfer(root: Record<string, unknown>): Transferable[] {
  const transfer: Transferable[] = [];
  const visited = new WeakSet<object>();

  const visit = (value: unknown, owner?: Record<string, unknown>, key?: string): void => {
    if (!value || typeof value !== 'object') return;
    const candidate = value as { transferToImageBitmap?: () => ImageBitmap; getContext?: (...args: unknown[]) => unknown };
    if (typeof candidate.transferToImageBitmap === 'function' && typeof candidate.getContext === 'function') {
      const bitmap = candidate.transferToImageBitmap();
      transfer.push(bitmap);
      if (owner && key === 'canvas') {
        owner.__ygsBitmap = bitmap;
        delete owner.canvas;
      } else if (owner && key) {
        owner[key] = bitmap;
      }
      return;
    }

    if (visited.has(value)) return;
    visited.add(value);
    if (ArrayBuffer.isView(value) || value instanceof ArrayBuffer || (typeof ImageBitmap !== 'undefined' && value instanceof ImageBitmap)) return;

    if (Array.isArray(value)) {
      for (let index = 0; index < value.length; index++) visit(value[index], value as unknown as Record<string, unknown>, String(index));
      return;
    }

    const record = value as Record<string, unknown>;
    for (const property of Object.keys(record)) visit(record[property], record, property);
  };

  visit(root);
  return transfer;
}
