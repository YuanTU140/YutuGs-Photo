export type RgbaPixels = { width: number; height: number; data: Uint8ClampedArray };
export type CurvePoint = readonly [number, number];
export type RgbCurves = { rgb?: readonly CurvePoint[]; red?: readonly CurvePoint[]; green?: readonly CurvePoint[]; blue?: readonly CurvePoint[] };
export type LevelsChannel = 'rgb' | 'red' | 'green' | 'blue';
export type LevelsSettings = { channel: LevelsChannel; black: number; white: number; gamma: number };
export type ResamplingMethod = 'nearest' | 'bilinear' | 'bicubic';

const MAX_PIXELS = 100_000_000;
function assertPixels(image: RgbaPixels): void {
  if (!Number.isInteger(image.width) || !Number.isInteger(image.height) || image.width < 1 || image.height < 1 ||
      image.width * image.height > MAX_PIXELS || image.data.length !== image.width * image.height * 4) {
    throw new Error('Invalid or oversized RGBA image buffer');
  }
}
function clonePixels(image: RgbaPixels): RgbaPixels {
  assertPixels(image);
  return { width: image.width, height: image.height, data: new Uint8ClampedArray(image.data) };
}
function clampByte(value: number): number { return Math.max(0, Math.min(255, Math.round(value))); }

export function invertRgba(image: RgbaPixels): RgbaPixels {
  const out = clonePixels(image);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = 255 - out.data[i];
    out.data[i + 1] = 255 - out.data[i + 1];
    out.data[i + 2] = 255 - out.data[i + 2];
  }
  return out;
}

/** sRGB encoded-channel luminance; alpha is copied unchanged. */
export function desaturateRgba(image: RgbaPixels): RgbaPixels {
  const out = clonePixels(image);
  for (let i = 0; i < out.data.length; i += 4) {
    const gray = clampByte(out.data[i] * 0.2126 + out.data[i + 1] * 0.7152 + out.data[i + 2] * 0.0722);
    out.data[i] = gray;
    out.data[i + 1] = gray;
    out.data[i + 2] = gray;
  }
  return out;
}

export function applyLevelsRgba(image: RgbaPixels, settings: LevelsSettings): RgbaPixels {
  const { black, white, gamma, channel } = settings;
  if (![black, white, gamma].every(Number.isFinite) || black < 0 || black > 254 || white < 1 || white > 255 || black >= white || gamma < 0.01 || gamma > 10) {
    throw new Error('Levels require 0 ≤ black < white ≤ 255 and 0.01 ≤ gamma ≤ 10');
  }
  const out = clonePixels(image);
  const map = new Uint8Array(256);
  for (let value = 0; value < 256; value++) {
    const normalized = Math.max(0, Math.min(1, (value - black) / (white - black)));
    map[value] = clampByte(Math.pow(normalized, 1 / gamma) * 255);
  }
  for (let i = 0; i < out.data.length; i += 4) {
    if (channel === 'rgb' || channel === 'red') out.data[i] = map[out.data[i]];
    if (channel === 'rgb' || channel === 'green') out.data[i + 1] = map[out.data[i + 1]];
    if (channel === 'rgb' || channel === 'blue') out.data[i + 2] = map[out.data[i + 2]];
  }
  return out;
}

function validateCurve(points: readonly CurvePoint[]): CurvePoint[] {
  if (points.length < 2 || points.length > 64) throw new Error('A curve requires 2–64 control points');
  const normalized = points.map(([x, y]) => {
    if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 255 || y < 0 || y > 255) throw new Error('Curve points must be finite values in [0, 255]');
    return [x, y] as CurvePoint;
  }).sort((a, b) => a[0] - b[0]);
  if (normalized[0][0] !== 0 || normalized[normalized.length - 1][0] !== 255) throw new Error('Curves must include input endpoints 0 and 255');
  for (let i = 1; i < normalized.length; i++) if (normalized[i][0] <= normalized[i - 1][0]) throw new Error('Curve input coordinates must be unique');
  return normalized;
}
function curveLut(points: readonly CurvePoint[]): Uint8Array {
  const knots = validateCurve(points);
  const lut = new Uint8Array(256);
  let segment = 0;
  for (let x = 0; x < 256; x++) {
    while (segment < knots.length - 2 && x > knots[segment + 1][0]) segment++;
    const [x0, y0] = knots[segment], [x1, y1] = knots[segment + 1];
    lut[x] = clampByte(y0 + (y1 - y0) * ((x - x0) / (x1 - x0)));
  }
  return lut;
}
const IDENTITY_CURVE: readonly CurvePoint[] = [[0, 0], [255, 255]];
export function applyCurvesRgba(image: RgbaPixels, curves: RgbCurves): RgbaPixels {
  const rgb = curveLut(curves.rgb ?? IDENTITY_CURVE);
  const red = curveLut(curves.red ?? IDENTITY_CURVE);
  const green = curveLut(curves.green ?? IDENTITY_CURVE);
  const blue = curveLut(curves.blue ?? IDENTITY_CURVE);
  const out = clonePixels(image);
  for (let i = 0; i < out.data.length; i += 4) {
    out.data[i] = red[rgb[out.data[i]]];
    out.data[i + 1] = green[rgb[out.data[i + 1]]];
    out.data[i + 2] = blue[rgb[out.data[i + 2]]];
  }
  return out;
}

/** Feather the alpha silhouette and canvas boundary; RGB values are untouched. Radius is measured in source pixels. */
export function featherAlphaRgba(image: RgbaPixels, radius: number): RgbaPixels {
  assertPixels(image);
  if (!Number.isFinite(radius) || radius < 0 || radius > 512) throw new Error('Feather radius must be between 0 and 512 pixels');
  const out = clonePixels(image);
  if (radius === 0) return out;
  const count = image.width * image.height;
  const distance = new Float32Array(count);
  const far = image.width + image.height + 1;
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const p = y * image.width + x;
    const alpha = image.data[p * 4 + 3];
    distance[p] = alpha === 0 ? 0 : Math.min(far, x + 1, y + 1, image.width - x, image.height - y);
  }
  const diagonal = Math.SQRT2;
  for (let y = 0; y < image.height; y++) for (let x = 0; x < image.width; x++) {
    const p = y * image.width + x;
    if (x > 0) distance[p] = Math.min(distance[p], distance[p - 1] + 1);
    if (y > 0) {
      distance[p] = Math.min(distance[p], distance[p - image.width] + 1);
      if (x > 0) distance[p] = Math.min(distance[p], distance[p - image.width - 1] + diagonal);
      if (x + 1 < image.width) distance[p] = Math.min(distance[p], distance[p - image.width + 1] + diagonal);
    }
  }
  for (let y = image.height - 1; y >= 0; y--) for (let x = image.width - 1; x >= 0; x--) {
    const p = y * image.width + x;
    if (x + 1 < image.width) distance[p] = Math.min(distance[p], distance[p + 1] + 1);
    if (y + 1 < image.height) {
      distance[p] = Math.min(distance[p], distance[p + image.width] + 1);
      if (x > 0) distance[p] = Math.min(distance[p], distance[p + image.width - 1] + diagonal);
      if (x + 1 < image.width) distance[p] = Math.min(distance[p], distance[p + image.width + 1] + diagonal);
    }
  }
  for (let p = 0; p < count; p++) {
    const t = Math.max(0, Math.min(1, distance[p] / radius));
    const smooth = t * t * (3 - 2 * t);
    out.data[p * 4 + 3] = clampByte(out.data[p * 4 + 3] * smooth);
  }
  return out;
}

function cubicWeight(value: number): number {
  const x = Math.abs(value);
  if (x < 1) return (4 - 6 * x * x + 3 * x * x * x) / 6;
  if (x < 2) return Math.pow(2 - x, 3) / 6;
  return 0;
}
export function resampleRgba(image: RgbaPixels, width: number, height: number, method: ResamplingMethod = 'bicubic'): RgbaPixels {
  assertPixels(image);
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > MAX_PIXELS) throw new Error('Invalid or oversized target image dimensions');
  if (method === 'nearest' && width === image.width && height === image.height) return clonePixels(image);
  const out: RgbaPixels = { width, height, data: new Uint8ClampedArray(width * height * 4) };
  const sx = image.width / width, sy = image.height / height;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const sourceX = (x + 0.5) * sx - 0.5, sourceY = (y + 0.5) * sy - 0.5;
    const dst = (y * width + x) * 4;
    if (method === 'nearest') {
      const ix = Math.max(0, Math.min(image.width - 1, Math.round(sourceX)));
      const iy = Math.max(0, Math.min(image.height - 1, Math.round(sourceY)));
      const from = (iy * image.width + ix) * 4;
      for (let c = 0; c < 4; c++) out.data[dst + c] = image.data[from + c];
      continue;
    }
    const radius = method === 'bilinear' ? 1 : 2;
    const left = Math.floor(sourceX), top = Math.floor(sourceY);
    let total = 0;
    const accum = [0, 0, 0, 0];
    for (let oy = 1 - radius; oy <= radius; oy++) for (let ox = 1 - radius; ox <= radius; ox++) {
      const px = left + ox, py = top + oy;
      const weight = method === 'bilinear'
        ? Math.max(0, 1 - Math.abs(sourceX - px)) * Math.max(0, 1 - Math.abs(sourceY - py))
        : cubicWeight(sourceX - px) * cubicWeight(sourceY - py);
      if (!weight) continue;
      const ix = Math.max(0, Math.min(image.width - 1, px)), iy = Math.max(0, Math.min(image.height - 1, py));
      const from = (iy * image.width + ix) * 4;
      for (let c = 0; c < 4; c++) accum[c] += image.data[from + c] * weight;
      total += weight;
    }
    for (let c = 0; c < 4; c++) out.data[dst + c] = clampByte(total ? accum[c] / total : 0);
  }
  return out;
}
