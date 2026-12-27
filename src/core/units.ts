/** Unit conversion helpers for document-space CSS pixels. The document geometry stays in px. */
export type DocumentUnit = 'px' | 'mm' | 'cm' | 'in' | 'pt';

export function pixelsPerUnit(unit: DocumentUnit, dpi: number): number {
  const resolution = Number.isFinite(dpi) && dpi > 0 ? dpi : 300;
  switch (unit) {
    case 'px': return 1;
    case 'mm': return resolution / 25.4;
    case 'cm': return resolution / 2.54;
    case 'in': return resolution;
    case 'pt': return resolution / 72;
  }
}

export function fromDocumentPixels(value: number, unit: DocumentUnit, dpi: number): number {
  return value / pixelsPerUnit(unit, dpi);
}

export function toDocumentPixels(value: number, unit: DocumentUnit, dpi: number): number {
  return value * pixelsPerUnit(unit, dpi);
}

export function formatDocumentValue(value: number, unit: DocumentUnit, dpi: number, precision = 2): number {
  return Number(fromDocumentPixels(value, unit, dpi).toFixed(precision));
}
