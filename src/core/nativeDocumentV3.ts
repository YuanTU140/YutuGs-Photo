import type { YgsDocument, VectorObject, RasterObject, VectorPath, Color } from './model';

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
  text: string; font_family: string; font_size: number; font_weight: string;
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

export type NativeDocumentV3Json = {
  magic: 'YGS3'; schema_version: 3; id: string; name: string; color_space: string;
  artboards: Array<{ id: string; name: string; x: number; y: number; width: number; height: number; layer_ids: string[]; background: V3Color | null }>;
  layers: Array<{ id: string; name: string; parent_id: string | null; object_ids: string[]; visible: boolean; locked: boolean; opacity: number; blend_mode: string }>;
  objects: Array<{
    id: string; name: string; layer_id: string;
    transform: { matrix: [number, number, number, number, number, number]; opacity: number };
    geometry: V3Geometry; fill: V3Fill | null;
    stroke: { paint: V3Fill; width: number; line_cap: string; line_join: string; miter_limit: number; dash_array: number[]; dash_offset: number };
    clip_path: { object_id: string; inverted: boolean } | null;
    mask: { object_id: string; luminance: boolean } | null;
    blend_mode: string; visible: boolean; locked: boolean;
  }>;
  assets: Array<{ id: string; mime_type: string; kind: 'image' | 'embedded_font' | 'pattern' | 'symbol' | 'icc_profile' | 'other'; data: number[]; external_uri: string | null; content_hash: string | null }>;
  source_payloads: Record<string, string>;
};

const colorToV3 = (value: Color | null): V3Fill => {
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

/** Maps a validated YGS2 application document into the Rust-compatible YGS3 JSON schema. */
export function ygs2ToNativeDocumentV3(doc: YgsDocument): NativeDocumentV3Json {
  const objects = Object.values(doc.objects).map((object): NativeDocumentV3Json['objects'][number] => {
    const base = {
      id: object.id, name: object.id, layer_id: object.layerId,
      transform: { matrix: [...object.transform] as [number, number, number, number, number, number], opacity: object.opacity },
      fill: 'fill' in object ? colorToV3(object.fill) : null,
      stroke: { paint: 'stroke' in object ? colorToV3(object.stroke) : { type: 'none' } as V3Fill,
        width: 'strokeWidth' in object ? object.strokeWidth : 0, line_cap: 'butt', line_join: 'miter', miter_limit: 4, dash_array: [], dash_offset: 0 },
      clip_path: null, mask: null, blend_mode: 'normal', visible: object.visible, locked: object.locked,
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
    return { ...base, geometry: { kind: 'text', data: { text: g.text, font_family: g.fontFamily, font_size: g.fontSize, font_weight: g.fontWeight ?? 'normal', font_style: g.fontStyle ?? 'normal', letter_spacing: g.letterSpacing ?? 0, line_height: 0, text_path_id: null, outlined: false } } };
  });

  const assets = Object.values(doc.assets).map(asset => {
    let data: number[] = [];
    if (asset.dataUrl?.startsWith('data:')) {
      const encoded = asset.dataUrl.slice(asset.dataUrl.indexOf(',') + 1);
      try { data = Array.from(Uint8Array.from(atob(encoded), c => c.charCodeAt(0))); } catch { data = []; }
    }
    return { id: asset.id, mime_type: asset.mimeType, kind: 'image' as const, data, external_uri: asset.storageKey || null, content_hash: asset.contentHash || null };
  });

  return {
    magic: 'YGS3', schema_version: 3, id: doc.id, name: doc.name, color_space: doc.colorMode.toLowerCase(),
    artboards: doc.artboards.map(a => ({ id: a.id, name: a.name, x: a.x, y: a.y, width: a.width, height: a.height, layer_ids: [...a.layerIds], background: colorToV3(a.background === 'transparent' ? null : a.background)?.type === 'solid' ? (colorToV3(a.background as Color) as Extract<V3Fill, {type:'solid'}>).color : null })),
    layers: doc.layers.map(l => ({ id: l.id, name: l.name, parent_id: l.parentId, object_ids: [...l.objectIds], visible: l.visible, locked: l.locked, opacity: l.opacity, blend_mode: l.blendMode || 'normal' })),
    objects,
    assets,
    // Snapshot is an explicit compatibility envelope for YGS2-only fields (guides,
    // adjustments, print setup, projective transforms, spot inks and metadata).
    source_payloads: { ygs2_json: JSON.stringify(doc) },
  };
}

/** Restores YGS2-only fields from the compatibility envelope, then overlays editable core fields from YGS3. */
export function nativeDocumentV3ToYgs2(native: NativeDocumentV3Json): YgsDocument {
  if (native.magic !== 'YGS3' || native.schema_version !== 3) throw new Error('不支持的 YGS3 文档版本');
  const snapshot = native.source_payloads?.ygs2_json;
  if (!snapshot) throw new Error('该 YGS3 文档没有 YGS2 兼容快照，不能执行无损回退');
  const restored = JSON.parse(snapshot) as YgsDocument;
  restored.id = native.id; restored.name = native.name;
  for (const item of native.objects) {
    const original = restored.objects[item.id];
    if (!original) continue;
    original.visible = item.visible; original.locked = item.locked; original.opacity = item.transform.opacity;
    if (item.geometry.kind === 'path' && original.kind === 'path') {
      const path = item.geometry.path;
      original.geometry = { nodes: path.nodes, segments: path.segments, closed: path.closed, fillRule: path.fill_rule };
    }
    else if (item.geometry.kind === 'rectangle' && original.kind === 'rect') original.geometry = { x: item.geometry.x, y: item.geometry.y, width: item.geometry.width, height: item.geometry.height };
    else if (item.geometry.kind === 'ellipse' && original.kind === 'ellipse') original.geometry = { x: item.geometry.cx - item.geometry.rx, y: item.geometry.cy - item.geometry.ry, width: item.geometry.rx * 2, height: item.geometry.ry * 2 };
    else if (item.geometry.kind === 'image' && original.kind === 'image') Object.assign(original, { assetId: item.geometry.asset_id, x: item.geometry.x, y: item.geometry.y, width: item.geometry.width, height: item.geometry.height });
    if (original.kind !== 'image') {
      const vector = original as VectorObject;
      vector.fill = v3ColorToCss(item.fill); vector.stroke = v3ColorToCss(item.stroke.paint); vector.strokeWidth = item.stroke.width;
    }
  }
  return restored;
}
