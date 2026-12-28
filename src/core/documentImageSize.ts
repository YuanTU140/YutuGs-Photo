import type { EditorObject, YgsDocument } from './model';

export type DocumentImageSizeOptions = {
  width: number;
  height: number;
  resolutionDpi: number;
  resample: boolean;
};

export function getDocumentPixelBounds(document: YgsDocument) {
  if (!document.artboards.length) return { x: 0, y: 0, width: 0, height: 0 };
  const minX = Math.min(...document.artboards.map(board => board.x));
  const minY = Math.min(...document.artboards.map(board => board.y));
  const maxX = Math.max(...document.artboards.map(board => board.x + board.width));
  const maxY = Math.max(...document.artboards.map(board => board.y + board.height));
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

function scaleObject(object: EditorObject, sx: number, sy: number): EditorObject {
  const next = structuredClone(object);
  next.transform = [
    next.transform[0] * sx,
    next.transform[1] * sy,
    next.transform[2] * sx,
    next.transform[3] * sy,
    next.transform[4] * sx,
    next.transform[5] * sy,
  ];
  if (next.projectiveTransform) {
    const p = next.projectiveTransform;
    next.projectiveTransform = [
      p[0] * sx, p[1] * sy, p[2] * sx,
      p[3] * sx, p[4] * sy, p[5] * sx,
      p[6], p[7], p[8],
    ];
  }
  if (next.kind === 'image') {
    next.x *= sx; next.y *= sy; next.width *= sx; next.height *= sy;
    return next;
  }
  if ('nodes' in next.geometry) {
    next.geometry.nodes = next.geometry.nodes.map(node => ({
      ...node,
      anchor: { x: node.anchor.x * sx, y: node.anchor.y * sy },
      inHandle: node.inHandle ? { x: node.inHandle.x * sx, y: node.inHandle.y * sy } : null,
      outHandle: node.outHandle ? { x: node.outHandle.x * sx, y: node.outHandle.y * sy } : null,
    }));
    next.geometry.segments = next.geometry.segments.map(segment => segment.type === 'quadratic'
      ? { ...segment, control: { x: segment.control.x * sx, y: segment.control.y * sy } }
      : segment);
    return next;
  }
  if ('text' in next.geometry) {
    next.geometry.x *= sx; next.geometry.y *= sy;
    next.geometry.fontSize *= Math.sqrt(sx * sy);
    if (next.geometry.letterSpacing !== undefined) next.geometry.letterSpacing *= sx;
    return next;
  }
  next.geometry.x *= sx; next.geometry.y *= sy;
  next.geometry.width *= sx; next.geometry.height *= sy;
  return next;
}

/** Resize the complete multi-artboard document in pixel space, or change only its physical resolution. */
export function applyDocumentImageSize(document: YgsDocument, options: DocumentImageSizeOptions): YgsDocument {
  const { width, height, resolutionDpi, resample } = options;
  if (!Number.isFinite(resolutionDpi) || resolutionDpi < 1 || resolutionDpi > 9600) throw new Error('Resolution must be between 1 and 9600 PPI');
  const bounds = getDocumentPixelBounds(document);
  if (!bounds.width || !bounds.height) throw new Error('Document has no measurable artboards');
  if (resample && (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 100_000_000)) {
    throw new Error('Target pixel dimensions must be positive integers and no larger than 100 million pixels');
  }
  const next = structuredClone(document);
  next.resolutionDpi = resolutionDpi;
  if (!resample) return next;
  const sx = width / bounds.width, sy = height / bounds.height;
  next.artboards = next.artboards.map(board => ({
    ...board,
    x: (board.x - bounds.x) * sx,
    y: (board.y - bounds.y) * sy,
    width: board.width * sx,
    height: board.height * sy,
  }));
  const scaledObjects: Record<string, EditorObject> = {};
  for (const [id, object] of Object.entries(next.objects)) scaledObjects[id] = scaleObject(object, sx, sy);
  next.objects = scaledObjects;
  if (next.guides) next.guides = next.guides.map(guide => ({
    ...guide,
    position: guide.position * (guide.axis === 'x' ? sx : sy),
  }));
  if (next.documentSetup) next.documentSetup.artboardSpacing *= Math.sqrt(sx * sy);
  return next;
}
