import { createDocument } from './model';
import type { YgsDocument, VectorObject, RasterObject, VectorPath, Color, PsdLayerMetadata, EditorObject } from './model';

export type V3Color =
  | { space: 'rgb'; r: number; g: number; b: number; a: number }
  | { space: 'cmyk'; c: number; m: number; y: number; k: number; a: number }
  | { space: 'gray'; value: number; a: number }
  | { space: 'spot'; name: string; alternate: V3Color }
  | { space: 'icc'; profile: string; components: number[]; a: number };

export type V3GradientStop = { offset: number; color: V3Color; opacity: number };
export type V3Gradient =
  | { type: 'linear'; start: { x: number; y: number }; end: { x: number; y: number }; stops: V3GradientStop[]; spread: string }
  | { type: 'radial'; center: { x: number; y: number }; radius_x: number; radius_y: number; focus: { x: number; y: number } | null; stops: V3GradientStop[]; spread: string }
  | { type: 'mesh'; rows: number; columns: number; patches: V3Color[][] };

export type V3Fill =
  | { type: 'solid'; color: V3Color }
  | { type: 'gradient'; gradient: V3Gradient }
  | { type: 'pattern'; asset_id: string }
  | { type: 'none' };

export type V3PathNode = {
  anchor: { x: number; y: number };
  inHandle: { x: number; y: number } | null;
  outHandle: { x: number; y: number } | null;
  kind: 'corner' | 'smooth' | 'symmetric';
};
export type V3PathSegment =
  | { type: 'move'; to: number }
  | { type: 'line'; to: number }
  | { type: 'cubic'; from: number; to: number }
  | { type: 'quadratic'; control: { x: number; y: number }; to: number };
export type V3Path = { nodes: V3PathNode[]; segments: V3PathSegment[]; closed: boolean; fill_rule: 'nonzero' | 'evenodd' };
export type V3TextData = {
  text: string; font_family: string; font_size: number; x: number; y: number; font_weight: string;
  font_style: string; letter_spacing: number; line_height: number;
  text_path_id: string | null; outlined: boolean;
};
export type V3Geometry =
  | { kind: 'path'; path: V3Path }
  | { kind: 'rectangle'; x: number; y: number; width: number; height: number; rx: number; ry: number }
  | { kind: 'ellipse'; cx: number; cy: number; rx: number; ry: number }
  | { kind: 'text'; data: V3TextData }
  | { kind: 'image'; asset_id: string; x: number; y: number; width: number; height: number }
  | { kind: 'group'; data: { child_ids: string[]; isolated: boolean } }
  | { kind: 'symbol_instance'; symbol_id: string }
  | { kind: 'unknown'; format: string; payload: string };

export type V3PsdLayerMetadata = {
  source_layer_id: number | null; section_type: string | null; blend_key: string | null;
  clipping: boolean; clipping_base_layer_id: string | null; transparency_protected: boolean; position_protected: boolean; composite_protected: boolean;
  source_bounds: { left:number; top:number; right:number; bottom:number } | null;
  user_mask: { bounds: { left:number; top:number; right:number; bottom:number } | null; default_color:number; disabled:boolean; inverted:boolean; relative:boolean; density:number|null; feather:number|null; channel_asset_id:string|null } | null;
  vector_mask: Record<string, unknown> | null; effects: Record<string, unknown> | null; text_engine_data: string | null;
  smart_object: Record<string, unknown> | null; adjustment: Record<string, unknown> | null; fill_data: Record<string, unknown> | null;
  additional_channels: Array<{ channel_id:number; asset_id:string|null; compression:string|null; bit_depth:number|null; byte_length:number|null }>;
  tagged_blocks: Array<{ signature:string; key:string; payload_base64:string|null }>;
  unknown_data: Array<{ signature:string; key:string; payload_base64:string|null }>;
};

const psdMetadataToV3 = (metadata: PsdLayerMetadata | null | undefined): V3PsdLayerMetadata | null => {
  if (!metadata) return null;
  return {
    source_layer_id: metadata.sourceLayerId ?? null, section_type: metadata.sectionType ?? null, blend_key: metadata.blendKey ?? null,
    clipping: metadata.clipping, clipping_base_layer_id: metadata.clippingBaseLayerId ?? null, transparency_protected: metadata.transparencyProtected, position_protected: metadata.positionProtected,
    composite_protected: metadata.compositeProtected, source_bounds: metadata.sourceBounds ?? null,
    user_mask: metadata.userMask ? {
      bounds: metadata.userMask.bounds ?? null, default_color: metadata.userMask.defaultColor,
      disabled: metadata.userMask.disabled, inverted: metadata.userMask.inverted, relative: metadata.userMask.relative,
      density: metadata.userMask.density ?? null, feather: metadata.userMask.feather ?? null,
      channel_asset_id: metadata.userMask.channelAssetId ?? null,
    } : null,
    vector_mask: metadata.vectorMask ?? null, effects: metadata.effects ?? null, text_engine_data: metadata.textEngineData ?? null,
    smart_object: metadata.smartObject ?? null, adjustment: metadata.adjustment ?? null, fill_data: metadata.fillData ?? null,
    additional_channels: metadata.additionalChannels.map(channel => ({
      channel_id: channel.channelId, asset_id: channel.assetId ?? null, compression: channel.compression ?? null,
      bit_depth: channel.bitDepth ?? null, byte_length: channel.byteLength ?? null,
    })),
    tagged_blocks: metadata.taggedBlocks.map(block => ({ signature:block.signature, key:block.key, payload_base64:block.payloadBase64 ?? null })),
    unknown_data: metadata.unknownData.map(block => ({ signature:block.signature, key:block.key, payload_base64:block.payloadBase64 ?? null })),
  };
};

export type NativeDocumentV3Json = {
  magic: 'YGS3'; schema_version: 3; id: string; name: string; color_space: string;
  units?: 'px' | 'mm' | 'cm' | 'in' | 'pt'; resolution_dpi?: number;
  artboards: Array<{ id: string; name: string; x: number; y: number; width: number; height: number; layer_ids: string[]; background: V3Color | null }>;
  layers: Array<{ id: string; name: string; parent_id: string | null; object_ids: string[]; visible: boolean; locked: boolean; opacity: number; fill_opacity: number | null; blend_mode: string; kind: 'raster' | 'vector' | 'text' | 'adjustment' | 'group'; psd?: V3PsdLayerMetadata | null }>;
  objects: Array<{
    id: string; name: string; layer_id: string;
    transform: { matrix: [number, number, number, number, number, number]; opacity: number };
    projective_transform?: [number, number, number, number, number, number, number, number, number] | null;
    geometry: V3Geometry; fill: V3Fill | null;
    stroke: { paint: V3Fill; width: number; line_cap: string; line_join: string; miter_limit: number; dash_array: number[]; dash_offset: number };
    clip_path: { object_id: string; inverted: boolean } | null;
    mask: { object_id: string; luminance: boolean } | null;
    blend_mode: string; visible: boolean; locked: boolean;
  }>;
  assets: Array<{ id: string; mime_type: string; kind: 'image' | 'embedded_font' | 'pattern' | 'symbol' | 'icc_profile' | 'other'; data: number[]; external_uri: string | null; content_hash: string | null }>;
  guides?: Array<{ id: string; axis: 'x' | 'y'; position: number; locked: boolean; visible: boolean; color: V3Color | null; artboard_id: string | null; scope: 'artboard' | 'canvas' }>;
  color_management: YgsDocument['colorManagement'] | null;
  document_setup: YgsDocument['documentSetup'] | null;
  packaging: YgsDocument['packaging'] | null;
  spot_inks: Array<{ id: string; name: string; color: V3Color; kind: 'spot' | 'process' }>;
  adjustments: YgsDocument['adjustments'];
  source_files: Array<{ id: string; name: string; mime_type: string; asset_id: string; byte_length: number }>;
  source_payloads: Record<string, string>;
};

const decodeDataUrlBytes = (dataUrl: string, id: string): number[] => {
  const separator = dataUrl.indexOf(',');
  if (!dataUrl.startsWith('data:') || separator < 0 || !dataUrl.slice(0, separator).includes(';base64')) throw new Error(`源文件数据 URL 格式不受支持：${id}`);
  try { return Array.from(Uint8Array.from(atob(dataUrl.slice(separator + 1)), c => c.charCodeAt(0))); }
  catch { throw new Error(`源文件数据 URL 解码失败：${id}`); }
};

const encodeDataUrlBytes = (mimeType: string, bytes: number[]): string => {
  const data = new Uint8Array(bytes);
  let binary = '';
  for (let offset = 0; offset < data.length; offset += 0x8000) binary += String.fromCharCode(...data.subarray(offset, Math.min(offset + 0x8000, data.length)));
  return `data:${mimeType};base64,${btoa(binary)}`;
};

export const colorToV3 = (value: Color | null): V3Fill => {
  if (!value || value === 'none') return { type: 'none' };
  const raw = value.trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(raw);
  if (!match) return { type: 'none' };
  let hex = match[1];
  if (hex.length === 3) hex = hex.split('').map(c => c + c).join('');
  const r = Number.parseInt(hex.slice(0, 2), 16), g = Number.parseInt(hex.slice(2, 4), 16), b = Number.parseInt(hex.slice(4, 6), 16);
  const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
  return { type: 'solid', color: { space: 'rgb', r, g, b, a } };
};

const v3ColorToCss = (fill: V3Fill | null): Color | null => {
  if (!fill || fill.type !== 'solid' || fill.color.space !== 'rgb') return null;
  const { r, g, b, a } = fill.color;
  const hex = [r, g, b].map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  return a >= 1 ? `#${hex}` : `#${hex}${Math.round(a * 255).toString(16).padStart(2, '0')}`;
};

/**
 * Audits data that the current bridge cannot represent as first-class YGS3 fields.
 * This is deliberately conservative: a document with blockers must not be switched
 * to YGS3 as its sole source of truth yet.
 */
export type Ygs3MigrationAudit = {
  blockers: string[];
  canBecomeCanonical: boolean;
};

export function auditYgs2DocumentForV3Migration(doc: YgsDocument): Ygs3MigrationAudit {
  const blockers = new Set<string>();
  if (doc.colorMode !== 'RGB') blockers.add('文档色彩模式尚未完整映射到 YGS3 原生色彩管理');
  if (!['px', 'mm', 'cm', 'in', 'pt'].includes(doc.units) || !Number.isFinite(doc.resolutionDpi) || doc.resolutionDpi <= 0) blockers.add('文档单位或分辨率参数无效，无法迁移到 YGS3');
  if (doc.spotInks?.some(ink => !colorValueToV3(ink.color))) blockers.add('专色颜色格式尚未映射到 YGS3');
  if ((doc.guides ?? []).some(guide => guide.color && !colorValueToV3(guide.color))) blockers.add('参考线颜色包含尚未映射的颜色格式');
  for (const artboard of doc.artboards) {
    if (artboard.background !== 'transparent' && !colorValueToV3(artboard.background)) blockers.add(`画板背景颜色尚未映射到 YGS3：${artboard.id}`);
  }

  const supportedBlendModes = new Set(['normal', 'multiply', 'screen', 'overlay', 'darken', 'lighten', 'difference', 'erase', 'pass_through']);
  for (const layer of doc.layers) {
    const mode = layer.blendMode.trim().toLowerCase().replace(/[ -]+/g, '_');
    const canonicalMode = mode === 'passthrough' ? 'pass_through' : mode;
    if (!supportedBlendModes.has(canonicalMode)) blockers.add(`图层混合模式尚未映射到 YGS3：${layer.id}`);
  }

  for (const object of Object.values(doc.objects)) {
    if (object.kind === 'image') {
      const asset = doc.assets[object.assetId];
      if (!asset) blockers.add(`图像资源引用缺失：${object.id}`);
      else if (asset.byteLength > 0 && !asset.dataUrl && !asset.storageKey) blockers.add(`图像资源缺少可迁移的数据或存储地址：${asset.id}`);
      continue;
    }
    const colorNeedsMapping = (value: Color | null | undefined) =>
      Boolean(value && value !== 'none' && colorToV3(value).type === 'none');
    if (colorNeedsMapping(object.fill) || colorNeedsMapping(object.stroke)) blockers.add(`非十六进制颜色尚未映射到 YGS3：${object.id}`);
    if (object.filter) blockers.add(`滤镜属性尚未映射到 YGS3：${object.id}`);
    if (object.spotInkId) blockers.add(`对象专色引用尚未映射到 YGS3：${object.id}`);
  }

  // Run the real projection as part of the audit. Static field checks alone
  // are insufficient: malformed paints, dash arrays or embedded assets can
  // still make conversion throw even when no known blocker was recorded.
  try {
    ygs2ToNativeDocumentV3(doc);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    blockers.add(`YGS2→YGS3 实际转换失败：${detail}`);
  }

  return { blockers: [...blockers], canBecomeCanonical: blockers.size === 0 };
}

const colorValueToV3 = (value: Color | null): V3Color | null => {
  const fill = colorToV3(value);
  return fill.type === 'solid' ? fill.color : null;
};

const legacyGradientToV3 = (gradient: NonNullable<VectorObject['gradient']>): V3Gradient => {
  const radians = (gradient.angle ?? 0) * Math.PI / 180;
  const dx = Math.cos(radians) * 0.5;
  const dy = Math.sin(radians) * 0.5;
  const startColor = colorValueToV3(gradient.startColor);
  const endColor = colorValueToV3(gradient.endColor);
  if (!startColor || !endColor) throw new Error('YGS2 渐变包含无法映射的颜色');
  return {
    type: 'linear',
    start: { x: 0.5 - dx, y: 0.5 - dy },
    end: { x: 0.5 + dx, y: 0.5 + dy },
    stops: [
      { offset: 0, color: startColor, opacity: 1 },
      { offset: 1, color: endColor, opacity: 1 },
    ],
    spread: 'pad',
  };
};

export const paintToV3 = (color: Color | null, gradient?: VectorObject['gradient']): V3Fill => {
  if (gradient) return { type: 'gradient', gradient: legacyGradientToV3(gradient) };
  return colorToV3(color);
};

const v3FillToLegacy = (fill: V3Fill | null): { color: Color | null; gradient: VectorObject['gradient'] } => {
  if (!fill || fill.type === 'none') return { color: null, gradient: null };
  if (fill.type === 'solid') return { color: v3ColorToCss(fill), gradient: null };
  if (fill.type === 'gradient' && fill.gradient.type === 'linear' && fill.gradient.stops.length === 2) {
    if (fill.gradient.spread !== 'pad' || fill.gradient.stops.some(stop => stop.opacity !== 1)) {
      throw new Error('当前 YGS2 渐变模型无法无损保存渐变扩展方式或透明度');
    }
    const [first, last] = fill.gradient.stops;
    const startColor = v3ColorToCss({ type: 'solid', color: first.color });
    const endColor = v3ColorToCss({ type: 'solid', color: last.color });
    if (startColor && endColor) {
      const dx = fill.gradient.end.x - fill.gradient.start.x;
      const dy = fill.gradient.end.y - fill.gradient.start.y;
      return {
        color: null,
        gradient: { startColor, endColor, angle: Math.atan2(dy, dx) * 180 / Math.PI },
      };
    }
  }
  throw new Error('该 YGS3 填充类型无法无损映射到当前 YGS2 画布模型');
};

const parseDashArray = (value: string | null | undefined): number[] => {
  if (!value || value.trim().toLowerCase() === 'none') return [];
  const parts = value.trim().split(/[\s,]+/).filter(Boolean).map(Number);
  if (parts.some(part => !Number.isFinite(part) || part < 0)) {
    throw new Error(`无效的描边虚线参数：${value}`);
  }
  return parts;
};

/** Maps a validated YGS2 application document into the Rust-compatible YGS3 JSON schema. */
export function ygs2ToNativeDocumentV3(doc: YgsDocument): NativeDocumentV3Json {
  const objects = Object.values(doc.objects).map((object): NativeDocumentV3Json['objects'][number] => {
    const vectorForPaint = object.kind === 'image' ? null : object as VectorObject;
    const base = {
      id: object.id,
      name: object.name,
      layer_id: object.layerId,
      transform: { matrix: [...object.transform] as [number, number, number, number, number, number], opacity: object.opacity },
      projective_transform: object.projectiveTransform ? [...object.projectiveTransform] as [number, number, number, number, number, number, number, number, number] : null,
      fill: vectorForPaint ? paintToV3(vectorForPaint.fill, vectorForPaint.gradient) : null,
      stroke: {
        paint: vectorForPaint ? paintToV3(vectorForPaint.stroke, vectorForPaint.strokeGradient) : { type: 'none' } as V3Fill,
        width: vectorForPaint?.strokeWidth ?? 0,
        line_cap: vectorForPaint?.strokeLinecap ?? 'butt',
        line_join: vectorForPaint?.strokeLinejoin ?? 'miter',
        miter_limit: vectorForPaint?.strokeMiterlimit ?? 4,
        dash_array: parseDashArray(vectorForPaint?.strokeDasharray),
        dash_offset: 0,
      },
      clip_path: null,
      mask: null,
      blend_mode: vectorForPaint?.compositeMode ?? 'normal',
      visible: object.visible,
      locked: object.locked,
    };
    if (object.kind === 'image') {
      const image = object as RasterObject;
      return { ...base, geometry: { kind: 'image', asset_id: image.assetId, x: image.x, y: image.y, width: image.width, height: image.height } };
    }
    const vector = object as VectorObject;
    if (vector.kind === 'path') {
      const path = vector.geometry as VectorPath;
      return { ...base, geometry: { kind: 'path', path: { nodes: path.nodes, segments: path.segments, closed: path.closed, fill_rule: path.fillRule } } };
    }
    if (vector.kind === 'rect') {
      const g = vector.geometry as { x: number; y: number; width: number; height: number };
      return { ...base, geometry: { kind: 'rectangle', ...g, rx: 0, ry: 0 } };
    }
    if (vector.kind === 'ellipse') {
      const g = vector.geometry as { x: number; y: number; width: number; height: number };
      return { ...base, geometry: { kind: 'ellipse', cx: g.x + g.width / 2, cy: g.y + g.height / 2, rx: g.width / 2, ry: g.height / 2 } };
    }
    const g = vector.geometry as { x: number; y: number; text: string; fontSize: number; fontFamily: string; fontWeight?: string; fontStyle?: string; letterSpacing?: number };
    return { ...base, geometry: { kind: 'text', data: { text: g.text, font_family: g.fontFamily, font_size: g.fontSize, x: g.x, y: g.y, font_weight: g.fontWeight ?? 'normal', font_style: g.fontStyle ?? 'normal', letter_spacing: g.letterSpacing ?? 0, line_height: 0, text_path_id: null, outlined: false } } };
  });

  const assets: NativeDocumentV3Json['assets'] = Object.values(doc.assets).map(asset => {
    let data: number[] = [];
    if (asset.dataUrl) {
      const separator = asset.dataUrl.indexOf(',');
      if (!asset.dataUrl.startsWith('data:') || separator < 0 || !asset.dataUrl.slice(0, separator).includes(';base64')) {
        throw new Error(`资源数据 URL 格式不受支持，拒绝静默丢失资源：${asset.id}`);
      }
      try {
        data = Array.from(Uint8Array.from(atob(asset.dataUrl.slice(separator + 1)), c => c.charCodeAt(0)));
      } catch {
        throw new Error(`资源数据 URL 解码失败，拒绝生成不完整的 YGS3 资源：${asset.id}`);
      }
    } else if (asset.byteLength > 0 && !asset.storageKey) {
      throw new Error(`资源缺少可读取的数据或外部存储地址：${asset.id}`);
    }
    return { id: asset.id, mime_type: asset.mimeType, kind: 'image' as const, data, external_uri: asset.storageKey || null, content_hash: asset.contentHash || null };
  });

  return {
    magic: 'YGS3',
    schema_version: 3,
    id: doc.id,
    name: doc.name,
    color_space: doc.colorMode.toLowerCase(),
    units: doc.units,
    resolution_dpi: doc.resolutionDpi,
    artboards: doc.artboards.map(a => ({
      id: a.id, name: a.name, x: a.x, y: a.y, width: a.width, height: a.height,
      layer_ids: [...a.layerIds],
      background: a.background === 'transparent' ? null : colorValueToV3(a.background),
    })),
    layers: doc.layers.map(l => ({
      id: l.id, name: l.name, parent_id: l.parentId, object_ids: [...l.objectIds],
      visible: l.visible, locked: l.locked, opacity: l.opacity,
      fill_opacity: l.fillOpacity ?? null,
      blend_mode: (() => { const mode = (l.blendMode || 'normal').trim().toLowerCase().replace(/[ -]+/g, '_'); return mode === 'passthrough' ? 'pass_through' : mode; })(),
      kind: l.kind === 'pixel' ? 'raster' : l.kind,
      psd: psdMetadataToV3(l.psd),
    })),
    objects,
    assets,
    guides: (doc.guides ?? []).map(guide => ({ id: guide.id, axis: guide.axis, position: guide.position, locked: guide.locked ?? false, visible: guide.visible ?? true, color: guide.color ? colorValueToV3(guide.color) : null, artboard_id: guide.artboardId ?? null, scope: guide.scope ?? 'artboard' })),
    color_management: doc.colorManagement ? { ...doc.colorManagement, outputCmykProfile: doc.colorManagement.outputCmykProfile ? { ...doc.colorManagement.outputCmykProfile } : null } : null,
    document_setup: doc.documentSetup ? { ...doc.documentSetup, bleedMm: { ...doc.documentSetup.bleedMm } } : null,
    packaging: doc.packaging ? { ...doc.packaging } : null,
    spot_inks: (doc.spotInks ?? []).map(ink => {
      const color = colorValueToV3(ink.color);
      if (!color) throw new Error(`专色包含无法映射的颜色：${ink.id}`);
      return { id: ink.id, name: ink.name, color, kind: ink.kind };
    }),
    adjustments: Object.fromEntries(Object.entries(doc.adjustments ?? {}).map(([key, values]) => [key, values.map(value => ({ ...value, parameters: { ...value.parameters } }))])),
    source_files: (doc.sourceFiles ?? []).map(file => {
      const assetId = `source-file:${file.id}`;
      if (assets.some(asset => asset.id === assetId)) throw new Error(`源文件资源 ID 冲突：${file.id}`);
      assets.push({ id: assetId, mime_type: file.mimeType, kind: 'other', data: decodeDataUrlBytes(file.dataUrl, file.id), external_uri: null, content_hash: null });
      return { id: file.id, name: file.name, mime_type: file.mimeType, asset_id: assetId, byte_length: file.byteLength };
    }),
    source_payloads: { ygs2_json: JSON.stringify(doc) },
  };
};

/** Applies YGS3 edits back to the legacy canvas projection without silently dropping unsupported objects. */
export function nativeDocumentV3ToYgs2(native: NativeDocumentV3Json): YgsDocument {
  if (native.magic !== 'YGS3' || native.schema_version !== 3) throw new Error('不支持的 YGS3 文档版本');
  const snapshot = native.source_payloads?.ygs2_json;
  if (!snapshot) throw new Error('该 YGS3 文档没有 YGS2 兼容快照，不能执行无损回退');
  const restored = JSON.parse(snapshot) as YgsDocument;
  restored.id = native.id;
  restored.name = native.name;
  restored.units = native.units ?? 'px';
  restored.resolutionDpi = native.resolution_dpi ?? 300;
  restored.guides = (native.guides ?? []).map(guide => ({ id: guide.id, axis: guide.axis, position: guide.position, locked: guide.locked, visible: guide.visible, color: guide.color ? (v3ColorToCss({ type: 'solid', color: guide.color }) ?? undefined) : undefined, artboardId: guide.artboard_id ?? undefined, scope: guide.scope }));
  restored.colorManagement = native.color_management ? { ...native.color_management, outputCmykProfile: native.color_management.outputCmykProfile ? { ...native.color_management.outputCmykProfile } : null } : undefined;
  restored.documentSetup = native.document_setup ? { ...native.document_setup, bleedMm: { ...native.document_setup.bleedMm } } : undefined;
  restored.packaging = native.packaging ? { ...native.packaging } : undefined;
  restored.spotInks = (native.spot_inks ?? []).map(ink => {
    const color = v3ColorToCss({ type: 'solid', color: ink.color });
    if (!color) throw new Error(`YGS3 专色无法无损回退到 YGS2 RGB 颜色模型：${ink.id}`);
    return { id: ink.id, name: ink.name, kind: ink.kind, color };
  });
  restored.adjustments = Object.fromEntries(Object.entries(native.adjustments ?? {}).map(([key, values]) => [key, values.map(value => ({ ...value, parameters: { ...value.parameters } }))]));
  restored.sourceFiles = (native.source_files ?? []).map(file => {
    const asset = native.assets.find(item => item.id === file.asset_id);
    if (!asset) throw new Error(`YGS3 源文件资源缺失：${file.id}`);
    if (asset.external_uri && asset.data.length === 0) throw new Error(`YGS3 源文件尚在外部存储，当前兼容画布无法无损读取：${file.id}`);
    return { id: file.id, name: file.name, mimeType: file.mime_type, byteLength: file.byte_length, dataUrl: encodeDataUrlBytes(file.mime_type, asset.data) };
  });

  const nativeObjectIds = new Set(native.objects.map(item => item.id));
  for (const id of Object.keys(restored.objects)) {
    if (!nativeObjectIds.has(id)) delete restored.objects[id];
  }

  for (const item of native.objects) {
    const original = restored.objects[item.id];
    if (!original) {
      throw new Error(`YGS3 新增对象尚未具备安全的 YGS2 回退映射：${item.id}`);
    }
    original.name = item.name;
    original.layerId = item.layer_id;
    original.transform = [...item.transform.matrix] as YgsDocument['objects'][string]['transform'];
    original.projectiveTransform = item.projective_transform ? [...item.projective_transform] : undefined;
    original.visible = item.visible;
    original.locked = item.locked;
    original.opacity = item.transform.opacity;

    if (item.geometry.kind === 'path' && original.kind === 'path') {
      const path = item.geometry.path;
      original.geometry = { nodes: path.nodes, segments: path.segments, closed: path.closed, fillRule: path.fill_rule };
    } else if (item.geometry.kind === 'rectangle' && original.kind === 'rect') {
      original.geometry = { x: item.geometry.x, y: item.geometry.y, width: item.geometry.width, height: item.geometry.height };
    } else if (item.geometry.kind === 'ellipse' && original.kind === 'ellipse') {
      original.geometry = { x: item.geometry.cx - item.geometry.rx, y: item.geometry.cy - item.geometry.ry, width: item.geometry.rx * 2, height: item.geometry.ry * 2 };
    } else if (item.geometry.kind === 'image' && original.kind === 'image') {
      Object.assign(original, { assetId: item.geometry.asset_id, x: item.geometry.x, y: item.geometry.y, width: item.geometry.width, height: item.geometry.height });
    } else if (item.geometry.kind === 'text' && original.kind === 'text') {
      const text = item.geometry.data;
      const geometry = original.geometry as { x: number; y: number; text: string; fontSize: number; fontFamily: string; fontWeight?: string; fontStyle?: string; letterSpacing?: number };
      Object.assign(geometry, { x: text.x, y: text.y, text: text.text, fontFamily: text.font_family, fontSize: text.font_size, fontWeight: text.font_weight, fontStyle: text.font_style, letterSpacing: text.letter_spacing });
    } else {
      throw new Error(`YGS3 对象类型与 YGS2 兼容对象不一致：${item.id}`);
    }

    if (original.kind !== 'image') {
      const vector = original as VectorObject;
      const fill = v3FillToLegacy(item.fill);
      const stroke = v3FillToLegacy(item.stroke.paint);
      vector.fill = fill.color;
      vector.gradient = fill.gradient;
      vector.stroke = stroke.color;
      vector.strokeGradient = stroke.gradient;
      vector.strokeWidth = item.stroke.width;
      vector.strokeLinecap = item.stroke.line_cap as VectorObject['strokeLinecap'];
      vector.strokeLinejoin = item.stroke.line_join as VectorObject['strokeLinejoin'];
      vector.strokeMiterlimit = item.stroke.miter_limit;
      vector.strokeDasharray = item.stroke.dash_array.length ? item.stroke.dash_array.join(' ') : null;
      vector.compositeMode = item.blend_mode as VectorObject['compositeMode'];
    }
  }

  for (const layer of native.layers) {
    const original = restored.layers.find(item => item.id === layer.id);
    if (!original) {
      if (layer.psd) throw new Error(`YGS3 新增图层的 PSD 专有元数据尚未具备 YGS2 回退映射：${layer.id}`);
      restored.layers.push({
        id: layer.id, name: layer.name, parentId: layer.parent_id,
        objectIds: [...layer.object_ids], visible: layer.visible, locked: layer.locked,
        opacity: layer.opacity, fillOpacity: layer.fill_opacity ?? undefined,
        blendMode: layer.blend_mode === 'pass_through' ? 'pass through' : layer.blend_mode,
        kind: layer.kind === 'raster' ? 'pixel' : layer.kind === 'text' ? 'vector' : layer.kind,
        psd: null,
      });
      continue;
    }
    original.name = layer.name;
    original.parentId = layer.parent_id;
    original.objectIds = [...layer.object_ids];
    original.visible = layer.visible;
    original.locked = layer.locked;
    original.opacity = layer.opacity;
    original.fillOpacity = layer.fill_opacity ?? undefined;
    original.blendMode = layer.blend_mode === 'pass_through' ? 'pass through' : layer.blend_mode;
    original.psd = layer.psd ? {
      sourceLayerId: layer.psd.source_layer_id, sectionType: layer.psd.section_type, blendKey: layer.psd.blend_key,
      clipping: layer.psd.clipping, clippingBaseLayerId: layer.psd.clipping_base_layer_id ?? undefined, transparencyProtected: layer.psd.transparency_protected, positionProtected: layer.psd.position_protected,
      compositeProtected: layer.psd.composite_protected, sourceBounds: layer.psd.source_bounds,
      userMask: layer.psd.user_mask ? { bounds: layer.psd.user_mask.bounds, defaultColor: layer.psd.user_mask.default_color,
        disabled: layer.psd.user_mask.disabled, inverted: layer.psd.user_mask.inverted, relative: layer.psd.user_mask.relative,
        density: layer.psd.user_mask.density, feather: layer.psd.user_mask.feather, channelAssetId: layer.psd.user_mask.channel_asset_id } : null,
      vectorMask: layer.psd.vector_mask, effects: layer.psd.effects, textEngineData: layer.psd.text_engine_data,
      smartObject: layer.psd.smart_object, adjustment: layer.psd.adjustment, fillData: layer.psd.fill_data,
      additionalChannels: layer.psd.additional_channels.map(channel => ({ channelId:channel.channel_id, assetId:channel.asset_id ?? undefined,
        compression:channel.compression, bitDepth:channel.bit_depth as 1|8|16|32|null, byteLength:channel.byte_length })),
      taggedBlocks: layer.psd.tagged_blocks.map(block => ({ signature:block.signature, key:block.key, payloadBase64:block.payload_base64 })),
      unknownData: layer.psd.unknown_data.map(block => ({ signature:block.signature, key:block.key, payloadBase64:block.payload_base64 })),
    } : null;
    original.kind = layer.kind === 'raster' ? 'pixel' : layer.kind === 'text' ? 'vector' : layer.kind;
  }
  restored.adjustments = structuredClone(native.adjustments ?? {});
  const nativeLayerIds = new Set(native.layers.map(item => item.id));
  restored.layers = restored.layers.filter(layer => nativeLayerIds.has(layer.id));

  for (const artboard of native.artboards) {
    const original = restored.artboards.find(item => item.id === artboard.id);
    if (!original) throw new Error(`YGS3 新增画板尚未具备安全的 YGS2 回退映射：${artboard.id}`);
    Object.assign(original, {
      name: artboard.name, x: artboard.x, y: artboard.y, width: artboard.width, height: artboard.height,
      layerIds: [...artboard.layer_ids],
      background: artboard.background ? v3ColorToCss({ type: 'solid', color: artboard.background }) ?? 'transparent' : 'transparent',
    });
  }
  return restored;
}


/**
 * Builds a deliberately lossy *display-only* compatibility projection for native
 * documents that do not carry a YGS2 source snapshot (for example, freshly imported
 * CDR files). The Rust YGS3 session remains authoritative; unsupported native object
 * kinds and paints stay in YGS3 and are not rewritten or deleted by this projection.
 */
export function nativeDocumentV3ToCanvasProjection(native: NativeDocumentV3Json): YgsDocument {
  if (native.magic !== 'YGS3' || native.schema_version !== 3) throw new Error('不支持的 YGS3 文档版本');
  if (native.source_payloads?.ygs2_json) return nativeDocumentV3ToYgs2(native);

  const firstBoard = native.artboards[0];
  const seed = createDocument(native.name, firstBoard?.width ?? 1920, firstBoard?.height ?? 1080);
  seed.id = native.id;
  seed.name = native.name;
  seed.units = native.units ?? 'px';
  seed.resolutionDpi = native.resolution_dpi ?? 300;
  seed.colorMode = native.color_space.toLowerCase().includes('cmyk') ? 'CMYK' : 'RGB';
  seed.artboards = native.artboards.map(board => ({
    id: board.id, name: board.name, x: board.x, y: board.y, width: board.width, height: board.height,
    layerIds: [...board.layer_ids],
    background: board.background ? (v3ColorToCss({ type: 'solid', color: board.background }) ?? 'transparent') : 'transparent',
  }));
  seed.layers = native.layers.map(layer => ({
    id: layer.id, name: layer.name, parentId: layer.parent_id, objectIds: [], visible: layer.visible,
    locked: layer.locked, opacity: layer.opacity, fillOpacity: layer.fill_opacity ?? undefined,
    blendMode: layer.blend_mode === 'pass_through' ? 'pass through' : layer.blend_mode,
    kind: layer.kind === 'raster' ? 'pixel' : layer.kind === 'text' ? 'vector' : layer.kind,
    psd: null,
  }));
  seed.objects = {};
  seed.assets = {};
  const displayObjects: NativeDocumentV3Json['objects'] = [];
  for (const item of native.objects) {
    const base = {
      id: item.id, name: item.name, transform: [...item.transform.matrix] as EditorObject['transform'],
      projectiveTransform: item.projective_transform ? [...item.projective_transform] as NonNullable<EditorObject['projectiveTransform']> : undefined,
      opacity: item.transform.opacity, visible: item.visible, locked: item.locked, layerId: item.layer_id,
    };
    let object: EditorObject | null = null;
    const geometry = item.geometry;
    try {
      if (geometry.kind === 'image') {
        const asset = native.assets.find(value => value.id === geometry.asset_id);
        if (!asset || asset.external_uri || !asset.data.length) continue;
        const mime = asset.mime_type || 'application/octet-stream';
        seed.assets[asset.id] = {
          id: asset.id, mimeType: mime, byteLength: asset.data.length, contentHash: asset.content_hash ?? '',
          storageKey: `embedded:${asset.id}`, width: Math.max(1, Math.ceil(geometry.width)),
          height: Math.max(1, Math.ceil(geometry.height)), dataUrl: encodeDataUrlBytes(mime, asset.data),
        };
        object = { ...base, kind: 'image', assetId: asset.id, x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height };
      } else if (geometry.kind === 'path' || geometry.kind === 'rectangle' || geometry.kind === 'ellipse' || geometry.kind === 'text') {
        const fill = v3FillToLegacy(item.fill);
        const stroke = v3FillToLegacy(item.stroke.paint);
        if (item.fill && item.fill.type !== 'none' && !fill.color && !fill.gradient) throw new Error('原生填充颜色无法安全投影');
        if (item.stroke.paint.type !== 'none' && !stroke.color && !stroke.gradient) throw new Error('原生描边颜色无法安全投影');
        const paint = {
          fill: fill.color, gradient: fill.gradient, stroke: stroke.color, strokeGradient: stroke.gradient,
          strokeWidth: item.stroke.width, strokeLinecap: item.stroke.line_cap as VectorObject['strokeLinecap'],
          strokeLinejoin: item.stroke.line_join as VectorObject['strokeLinejoin'], strokeMiterlimit: item.stroke.miter_limit,
          strokeDasharray: item.stroke.dash_array.length ? item.stroke.dash_array.join(' ') : null,
          compositeMode: item.blend_mode as VectorObject['compositeMode'],
        };
        if (geometry.kind === 'path') object = { ...base, ...paint, kind: 'path', geometry: { nodes: geometry.path.nodes, segments: geometry.path.segments, closed: geometry.path.closed, fillRule: geometry.path.fill_rule } };
        if (geometry.kind === 'rectangle') object = { ...base, ...paint, kind: 'rect', geometry: { x: geometry.x, y: geometry.y, width: geometry.width, height: geometry.height } };
        if (geometry.kind === 'ellipse') object = { ...base, ...paint, kind: 'ellipse', geometry: { x: geometry.cx - geometry.rx, y: geometry.cy - geometry.ry, width: geometry.rx * 2, height: geometry.ry * 2 } };
        if (geometry.kind === 'text') {
          const text = geometry.data;
          object = { ...base, ...paint, kind: 'text', geometry: { x: text.x, y: text.y, text: text.text, fontFamily: text.font_family, fontSize: text.font_size, fontWeight: text.font_weight, fontStyle: text.font_style, letterSpacing: text.letter_spacing } };
        }
      }
    } catch {
      // A display projection must never coerce an unsupported native paint to a different one.
      object = null;
    }
    if (!object) continue;
    seed.objects[object.id] = object;
    displayObjects.push(item);
  }
  const displayIds = new Set(displayObjects.map(item => item.id));
  seed.layers = seed.layers.map(layer => {
    const nativeLayer = native.layers.find(item => item.id === layer.id)!;
    return { ...layer, objectIds: nativeLayer.object_ids.filter(id => displayIds.has(id)) };
  });
  seed.guides = (native.guides ?? []).map(guide => ({
    id: guide.id, axis: guide.axis, position: guide.position, locked: guide.locked, visible: guide.visible,
    color: guide.color ? (v3ColorToCss({ type: 'solid', color: guide.color }) ?? undefined) : undefined,
    artboardId: guide.artboard_id ?? undefined, scope: guide.scope,
  }));
  const displayNative: NativeDocumentV3Json = {
    ...native, objects: displayObjects,
    layers: native.layers.map(layer => ({ ...layer, object_ids: layer.object_ids.filter(id => displayIds.has(id)), psd: null })),
    spot_inks: [], source_files: [],
    source_payloads: { ...native.source_payloads, ygs2_json: JSON.stringify(seed) },
  };
  return nativeDocumentV3ToYgs2(displayNative);
}
