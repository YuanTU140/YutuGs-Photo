export type PsdLayerLike = {
  name?: unknown;
  left?: unknown;
  top?: unknown;
  right?: unknown;
  bottom?: unknown;
  opacity?: unknown;
  children?: unknown;
  canvas?: unknown;
  adjustment?: unknown;
  adjustmentLayer?: unknown;
  text?: unknown;
  mask?: unknown;
  realMask?: unknown;
  vectorMask?: unknown;
  effects?: unknown;
  clipping?: unknown;
  clippingMask?: unknown;
  placedLayer?: unknown;
  smartObject?: unknown;
  smartObjectData?: unknown;
  __ygsBitmap?: { width?: number; height?: number };
};

export type PsdLayerKind = 'group' | 'adjustment' | 'pixel' | 'text';

export type PsdLayerAudit = {
  total: number;
  groups: number;
  pixelLayers: number;
  adjustmentLayers: number;
  textLayers: number;
  userMasks: number;
  vectorMasks: number;
  layerEffects: number;
  clippingLayers: number;
  smartObjects: number;
  maxDepth: number;
  decodedPixels: number;
  warnings: string[];
};

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

export function normalizePsdOpacity(value: unknown): number {
  const numeric = typeof value === 'number' && Number.isFinite(value) ? value : 255;
  const normalized = numeric > 1 ? numeric / 255 : numeric;
  return Math.max(0, Math.min(1, normalized));
}

export function classifyPsdLayer(layer: PsdLayerLike): PsdLayerKind {
  if (Array.isArray(layer.children)) return 'group';
  if (layer.adjustment || layer.adjustmentLayer) return 'adjustment';
  if (isObject(layer.text) && typeof layer.text.text === 'string') return 'text';
  return 'pixel';
}

/**
 * Pixel budgets are deliberately separate:
 * - document canvas pixels are not decoded when skipCompositeImageData is true;
 * - layer + independent mask pixels determine the decoded raster working set.
 * The decoder itself has a 512 MiB allocation ceiling.
 */
export const MAX_PSD_DOCUMENT_PIXELS = 100_000_000;
export const MAX_PSD_DECODED_PIXELS = 64_000_000;

/** Estimates raster memory pressure from PSD layer bounds before pixel decoding. */
export function estimatePsdLayerPixels(layers: readonly PsdLayerLike[], maxDepth = 64): number {
  let total = 0;
  const area = (leftValue: unknown, topValue: unknown, rightValue: unknown, bottomValue: unknown): number => {
    const left = Number(leftValue ?? 0), top = Number(topValue ?? 0);
    const right = Number(rightValue ?? left), bottom = Number(bottomValue ?? top);
    if (![left, top, right, bottom].every(Number.isFinite)) throw new Error('PSD 图层边界包含无效数值');
    const width = Math.max(0, right - left), height = Math.max(0, bottom - top);
    if (width > 10000 || height > 10000 || width * height > MAX_PSD_DOCUMENT_PIXELS) {
      throw new Error('PSD 单个图层边界超过 10000 × 10000 / 1 亿像素安全上限');
    }
    return width * height;
  };
  const visit = (items: readonly PsdLayerLike[], depth: number): void => {
    if (depth > maxDepth) throw new Error(`PSD 图层组嵌套超过安全上限（${maxDepth} 层）`);
    for (const layer of items) {
      const children = Array.isArray(layer.children) ? layer.children as PsdLayerLike[] : null;
      if (!children) {
        total += area(layer.left, layer.top, layer.right, layer.bottom);
        for (const mask of [layer.mask, layer.realMask]) {
          if (isObject(mask)) total += area(mask.left ?? layer.left, mask.top ?? layer.top, mask.right ?? layer.right, mask.bottom ?? layer.bottom);
        }
      }
      if (total > MAX_PSD_DECODED_PIXELS) {
        throw new Error(`PSD 预计图层及蒙版解码总像素超过 ${MAX_PSD_DECODED_PIXELS.toLocaleString('zh-CN')} 安全上限；为避免内存耗尽，请减少图层或拆分文档后导入。`);
      }
      if (children) visit(children, depth + 1);
    }
  };
  visit(layers, 0);
  return total;
}

export function auditPsdLayerTree(layers: readonly PsdLayerLike[], maxLayers = 500, maxDepth = 64): PsdLayerAudit {
  const result: PsdLayerAudit = {
    total: 0, groups: 0, pixelLayers: 0, adjustmentLayers: 0, textLayers: 0,
    userMasks: 0, vectorMasks: 0, layerEffects: 0, clippingLayers: 0,
    smartObjects: 0, maxDepth: 0, decodedPixels: 0, warnings: [],
  };
  const visit = (items: readonly PsdLayerLike[], depth: number): void => {
    if (depth > maxDepth) throw new Error(`PSD 图层组嵌套超过安全上限（${maxDepth} 层）`);
    result.maxDepth = Math.max(result.maxDepth, depth);
    for (const layer of items) {
      result.total++;
      if (result.total > maxLayers) throw new Error(`PSD 图层数量超过安全上限（${maxLayers} 层）`);
      const kind = classifyPsdLayer(layer);
      const bitmapWidth = Number(layer.__ygsBitmap?.width ?? 0);
      const bitmapHeight = Number(layer.__ygsBitmap?.height ?? 0);
      if (bitmapWidth > 0 && bitmapHeight > 0) {
        result.decodedPixels += bitmapWidth * bitmapHeight;
        if (result.decodedPixels > MAX_PSD_DECODED_PIXELS) throw new Error(`PSD 所有图层解码后的总像素超过 ${MAX_PSD_DECODED_PIXELS.toLocaleString('zh-CN')} 安全上限；为避免软件内存耗尽，请减少图层或拆分文档后导入。`);
      }
      if (kind === 'group') result.groups++;
      else if (kind === 'adjustment') result.adjustmentLayers++;
      else if (kind === 'text') result.textLayers++;
      else result.pixelLayers++;
      if (typeof layer.text === 'string') result.textLayers++;
      if (isObject(layer.mask) || isObject(layer.realMask)) result.userMasks++;
      if (isObject(layer.vectorMask)) result.vectorMasks++;
      if (isObject(layer.effects)) result.layerEffects++;
      if (layer.clipping === true || layer.clippingMask === true) result.clippingLayers++;
      if (isObject(layer.placedLayer) || isObject(layer.smartObject) || isObject(layer.smartObjectData)) result.smartObjects++;
      const width = Number(layer.right ?? 0) - Number(layer.left ?? 0);
      const height = Number(layer.bottom ?? 0) - Number(layer.top ?? 0);
      if (!Number.isFinite(width) || !Number.isFinite(height) || width < 0 || height < 0 || width > 10000 || height > 10000 || width * height > MAX_PSD_DOCUMENT_PIXELS) {
        throw new Error('PSD 单个图层边界无效或超过 10000 × 10000 / 1 亿像素安全上限');
      }
      if (Array.isArray(layer.children)) visit(layer.children as PsdLayerLike[], depth + 1);
    }
  };
  visit(layers, 0);
  if (result.textLayers) result.warnings.push(`${result.textLayers} 个文字图层已转换为可编辑文字对象；多字体样式片段、文字变形和路径文字仍需进一步映射。`);
  if (result.adjustmentLayers) result.warnings.push(`${result.adjustmentLayers} 个调整图层当前只保留图层位置，Photoshop 调整参数尚未映射到 YGS。`);
  if (result.userMasks) result.warnings.push(`${result.userMasks} 个像素蒙版尚未转换为 YGS 原生蒙版。`);
  if (result.vectorMasks) result.warnings.push(`${result.vectorMasks} 个矢量蒙版尚未转换为 YGS 原生路径蒙版。`);
  if (result.layerEffects) result.warnings.push(`${result.layerEffects} 个图层样式/效果尚未完整映射。`);
  if (result.clippingLayers) result.warnings.push(`${result.clippingLayers} 个剪贴关系尚未转换为 YGS 剪贴结构。`);
  if (result.smartObjects) result.warnings.push(`${result.smartObjects} 个智能对象尚未转换为可编辑智能对象。`);
  return result;
}

/** Copies Photoshop descriptors into a bounded JSON-safe payload without duplicating pixel buffers. */
export function serializePsdDescriptor(value: unknown, maxBytes = 2 * 1024 * 1024): Record<string, unknown> | null {
  if (!isObject(value)) return null;
  try {
    const json = JSON.stringify(value, (key, item: unknown) => {
      if (['canvas', 'imageData', 'pixels', 'pixelData', 'thumbnail', 'preview', 'data'].includes(key)) return undefined;
      if (ArrayBuffer.isView(item)) return Array.from(new Uint8Array(item.buffer, item.byteOffset, item.byteLength));
      if (item instanceof ArrayBuffer) return Array.from(new Uint8Array(item));
      return item;
    });
    if (!json || new TextEncoder().encode(json).byteLength > maxBytes) return { _ygs_truncated: true, _ygs_reason: 'descriptor_exceeds_limit' };
    const parsed: unknown = JSON.parse(json);
    return isObject(parsed) ? parsed : null;
  } catch {
    return { _ygs_truncated: true, _ygs_reason: 'descriptor_not_serializable' };
  }
}
