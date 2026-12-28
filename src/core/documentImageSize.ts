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
  // Left-multiply the object's document transform by the document scale.
  // Keep local geometry untouched so transformed objects are not scaled twice.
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
      p[0] * sx, p[1] * sx, p[2] * sx,
      p[3] * sy, p[4] * sy, p[5] * sy,
      p[6], p[7], p[8],
    ];
  }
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
