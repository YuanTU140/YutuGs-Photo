/** Canonical YGS v2 document model. Coordinates are document-space CSS pixels. */
export type Id = string;
export type Point = { x: number; y: number };
export type Matrix = [number, number, number, number, number, number];
export type ProjectiveMatrix = [number, number, number, number, number, number, number, number, number];
export type Color = string;
export type PathNode = {
  anchor: Point;
  inHandle: Point | null;
  outHandle: Point | null;
  kind: 'corner' | 'smooth' | 'symmetric';
};
export type PathSegment =
  | { type: 'move'; to: number }
  | { type: 'line'; to: number }
  | { type: 'cubic'; to: number; from: number }
  | { type: 'quadratic'; to: number; control: Point };
export type VectorPath = {
  nodes: PathNode[];
  segments: PathSegment[];
  closed: boolean;
  fillRule: 'nonzero' | 'evenodd';
};
export type BaseObject = { id: Id; name: string; transform: Matrix; projectiveTransform?: ProjectiveMatrix; opacity: number; visible: boolean; locked: boolean; layerId: Id };
export type VectorWarpMesh = { columns: number; rows: number; bounds: { x:number; y:number; width:number; height:number }; points: Point[]; columnPositions?: number[]; rowPositions?: number[] };
export type PuppetWarpPin = { id: Id; source: Point; target: Point; radius: number };
export type VectorObject = BaseObject & {
  /** Editable non-destructive mesh warp, stored in object-local coordinates. */
  warpMesh?: VectorWarpMesh | null;
  /** Editable local puppet pins for vector deformation. */
  puppetPins?: PuppetWarpPin[];
  kind: 'path' | 'rect' | 'ellipse' | 'text';
  geometry: VectorPath | { x: number; y: number; width: number; height: number } | { x: number; y: number; text: string; fontSize: number; fontFamily: string; fontWeight?: string; fontStyle?: string; letterSpacing?: number };
  fill: Color | null; stroke: Color | null; strokeWidth: number;
  strokeLinecap?: 'butt' | 'round' | 'square'; strokeLinejoin?: 'miter' | 'round' | 'bevel'; strokeDasharray?: string | null; strokeMiterlimit?: number;
  compositeMode?: 'normal' | 'erase';
  /** Stable spot-ink identifier; the spot plate is exported as a separate vector SVG. */
  spotInkId?: Id | null;
  filter?: { kind: 'gaussian-blur' | 'brightness' | 'hue-rotate'; amount: number } | null;
  gradient?: { startColor: Color; endColor: Color; angle?: number } | null; strokeGradient?: { startColor: Color; endColor: Color; angle?: number } | null;
};
export type RasterObject = BaseObject & { kind: 'image'; assetId: Id; x: number; y: number; width: number; height: number; /** Embedded grayscale layer-mask image asset; white reveals and black conceals. */ maskAssetId?: Id | null };
export type EditorObject = VectorObject | RasterObject;
export type PsdLayerBounds = { left: number; top: number; right: number; bottom: number };
export type PsdChannelMetadata = { channelId: number; assetId?: Id | null; compression?: 'raw' | 'rle' | 'zip' | 'zip_prediction' | string | null; bitDepth?: 1 | 8 | 16 | 32 | null; byteLength?: number | null };
export type PsdTaggedBlock = { signature: string; key: string; payloadBase64?: string | null };
export type PsdMaskMetadata = { bounds?: PsdLayerBounds | null; defaultColor: number; disabled: boolean; inverted: boolean; relative: boolean; density?: number | null; feather?: number | null; channelAssetId?: Id | null };
export type PsdLayerMetadata = {
  sourceLayerId?: number | null; sectionType?: 'open_folder' | 'closed_folder' | 'bounding_divider' | 'pixel' | 'unknown' | string | null;
  blendKey?: string | null; clipping: boolean; clippingBaseLayerId?: Id | null; transparencyProtected: boolean; positionProtected: boolean; compositeProtected: boolean;
  sourceBounds?: PsdLayerBounds | null; userMask?: PsdMaskMetadata | null; vectorMask?: Record<string, unknown> | null;
  effects?: Record<string, unknown> | null; textEngineData?: string | null; smartObject?: Record<string, unknown> | null;
  adjustment?: Record<string, unknown> | null; fillData?: Record<string, unknown> | null;
  additionalChannels: PsdChannelMetadata[]; taggedBlocks: PsdTaggedBlock[]; unknownData: PsdTaggedBlock[];
};
export type Layer = { id: Id; name: string; visible: boolean; locked: boolean; opacity: number; objectIds: Id[]; parentId: Id | null; blendMode: string; fillOpacity?: number; kind: 'pixel' | 'vector' | 'adjustment' | 'group'; psd?: PsdLayerMetadata | null };
export type Artboard = { id: Id; name: string; x: number; y: number; width: number; height: number; background: Color | 'transparent'; layerIds: Id[] };
export type Guide = { id: Id; axis: 'x' | 'y'; position: number; locked?: boolean; visible?: boolean; color?: Color; /** Owning artboard for artboard-local guides. */ artboardId?: Id | null; /** Canvas guides use document-space coordinates and span the workspace. */ scope?: 'artboard' | 'canvas' };
export type RasterAsset = { id: Id; mimeType: string; byteLength: number; contentHash: string; storageKey: string; width: number; height: number; dataUrl?: string };
export type Adjustment = { id: Id; kind: 'levels' | 'curves' | 'hue-saturation' | 'brightness-contrast' | 'gaussian-blur'; enabled: boolean; opacity: number; parameters: Record<string, number | number[]>; maskAssetId: Id | null };
export type ColorManagementSettings = { workingRgbProfile: string; outputCmykProfile: { name: string; sha256: string } | null; renderingIntent: 'perceptual'|'relative-colorimetric'|'saturation'|'absolute-colorimetric'; blackPointCompensation: boolean; totalInkLimit: number };
export type DocumentSetup = {
  applicationMode: 'photo' | 'illustration';
  presetCategory: 'Photo' | 'Print' | 'Art & Illustration' | 'Web' | 'Mobile' | 'Film & Video';
  orientation: 'landscape' | 'portrait';
  bitDepth: 8 | 16 | 32;
  pixelAspectRatio: 'square' | '1.33' | '0.9' | 'custom';
  pixelAspectCustom?: number;
  colorProfileName: string;
  artboardColumns: number;
  artboardSpacing: number;
  bleedMm: { top: number; right: number; bottom: number; left: number };
  rasterEffectsPpi: 72 | 150 | 300;
  previewMode: 'default' | 'pixel' | 'overprint';
  alignNewObjectsToPixelGrid: boolean;
};
export type SpotInk = { id: Id; name: string; color: Color; kind: 'spot' | 'process'; };
export type YgsDocument = {
  magic: 'YGS2'; schemaVersion: 2; appVersion: string; id: Id; name: string;
  units: 'px' | 'mm' | 'cm' | 'in' | 'pt'; resolutionDpi: number; colorMode: 'RGB' | 'CMYK' | 'Grayscale';
  artboards: Artboard[]; layers: Layer[]; objects: Record<Id, EditorObject>; assets: Record<Id, RasterAsset>;
  /** Original imported source documents retained inside YGS for recovery and future format adapters. */
  sourceFiles?: Array<{ id: Id; name: string; mimeType: string; dataUrl: string; byteLength: number }>;
  guides?: Guide[];
  spotInks?: SpotInk[];
  documentSetup?: DocumentSetup;
  packaging?: { bagType: string; capacity?: string; widthCm: number; heightCm: number; leftMFoldCm: number; rightMFoldCm: number; bleedMm: number };
  adjustments: Record<Id, Adjustment[]>; colorManagement?: ColorManagementSettings; metadata: { createdAt: string; modifiedAt: string };
};
export type SelectionState = { objectIds: Id[]; activeObjectId: Id | null; artboardId: Id | null };
export const identityMatrix = (): Matrix => [1, 0, 0, 1, 0, 0];
export const createId = (prefix = 'id'): Id => `${prefix}_${crypto.randomUUID()}`;
export function createDocument(name = '未命名设计', width = 1920, height = 1080): YgsDocument {
  const now = new Date().toISOString();
  const artboardId = createId('artboard');
  const layerId = createId('layer');
  return {
    magic: 'YGS2', schemaVersion: 2, appVersion: '2.0.0-alpha.2', id: createId('doc'), name,
    units: 'px', resolutionDpi: 300, colorMode: 'RGB',
    artboards: [{ id: artboardId, name: '画板 1', x: 0, y: 0, width, height, background: '#ffffff', layerIds: [layerId] }],
    layers: [{ id: layerId, name: '图层 1', visible: true, locked: false, opacity: 1, objectIds: [], parentId: null, blendMode: 'normal', kind: 'vector' }],
    objects: {}, assets: {}, guides: [], spotInks: [], adjustments: {}, colorManagement: { workingRgbProfile: 'sRGB IEC61966-2.1', outputCmykProfile: null, renderingIntent: 'relative-colorimetric', blackPointCompensation: true, totalInkLimit: 300 }, metadata: { createdAt: now, modifiedAt: now },
  };
}
