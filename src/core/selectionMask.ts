import type { RasterObject } from './model';
import { applyProjective } from './projective';

export type PixelSelection = {
  shape: 'rect' | 'ellipse';
  x: number;
  y: number;
  width: number;
  height: number;
};

export function rasterizeSelectionMask(width: number, height: number, object: RasterObject, selection: PixelSelection): Uint8Array {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 40_000_000) {
    throw new Error('Selection mask dimensions are invalid or exceed 40 million pixels');
  }
  const mask = new Uint8Array(width * height);
  const [a, b, c, d, e, f] = object.transform;
  const minX = Math.min(selection.x, selection.x + selection.width);
  const maxX = Math.max(selection.x, selection.x + selection.width);
  const minY = Math.min(selection.y, selection.y + selection.height);
  const maxY = Math.max(selection.y, selection.y + selection.height);
  const cx = (minX + maxX) / 2, cy = (minY + maxY) / 2;
  const rx = Math.max(0.0001, (maxX - minX) / 2), ry = Math.max(0.0001, (maxY - minY) / 2);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const localX = object.x + (x + 0.5) / width * object.width;
    const localY = object.y + (y + 0.5) / height * object.height;
    const affine = { x: a * localX + c * localY + e, y: b * localX + d * localY + f };
    const documentPoint = object.projectiveTransform ? applyProjective(affine, object.projectiveTransform) : affine;
    const docX = documentPoint.x;
    const docY = documentPoint.y;
    const inside = selection.shape === 'rect'
      ? docX >= minX && docX <= maxX && docY >= minY && docY <= maxY
      : ((docX - cx) / rx) ** 2 + ((docY - cy) / ry) ** 2 <= 1;
    if (inside) mask[y * width + x] = 255;
  }
  return mask;
}

/** Removes the selected portion of each pixel by attenuating alpha; unselected pixels are copied unchanged. */
export function eraseRgbaWithSelectionMask(original: Uint8ClampedArray, mask: Uint8Array): Uint8ClampedArray {
  if (original.length !== mask.length * 4) throw new Error('Selection mask and pixel buffers have incompatible lengths');
  const output = new Uint8ClampedArray(original);
  for (let pixel = 0; pixel < mask.length; pixel++) {
    const alphaOffset = pixel * 4 + 3;
    output[alphaOffset] = Math.round(original[alphaOffset] * (255 - mask[pixel]) / 255);
  }
  return output;
}

function boxBlur(input: Float32Array, width: number, height: number, radius: number): Float32Array {
  const horizontal = new Float32Array(input.length);
  const output = new Float32Array(input.length);
  const span = radius * 2 + 1;
  for (let y = 0; y < height; y++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) if (k >= 0 && k < width) sum += input[y * width + k];
    for (let x = 0; x < width; x++) {
      horizontal[y * width + x] = sum / span;
      const remove = x - radius, add = x + radius + 1;
      if (remove >= 0) sum -= input[y * width + remove];
      if (add < width) sum += input[y * width + add];
    }
  }
  for (let x = 0; x < width; x++) {
    let sum = 0;
    for (let k = -radius; k <= radius; k++) if (k >= 0 && k < height) sum += horizontal[k * width + x];
    for (let y = 0; y < height; y++) {
      output[y * width + x] = sum / span;
      const remove = y - radius, add = y + radius + 1;
      if (remove >= 0) sum -= horizontal[remove * width + x];
      if (add < height) sum += horizontal[add * width + x];
    }
  }
  return output;
}

/** Feather a binary/soft selection mask using three separable box passes as a Gaussian approximation. */
export function featherSelectionMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  if (mask.length !== width * height || !Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1) {
    throw new Error('Selection mask buffer does not match its dimensions');
  }
  if (!Number.isFinite(radius) || radius < 0 || radius > 128) throw new Error('Selection feather radius must be between 0 and 128 pixels');
  if (radius === 0) return new Uint8Array(mask);
  let values = Float32Array.from(mask, value => value / 255);
  const boxRadius = Math.max(1, Math.round(radius / 2));
  for (let pass = 0; pass < 3; pass++) values = boxBlur(values, width, height, boxRadius);
  return Uint8Array.from(values, value => Math.max(0, Math.min(255, Math.round(value * 255))));
}

export function blendRgbaWithSelectionMask(original: Uint8ClampedArray, processed: Uint8ClampedArray, mask: Uint8Array): Uint8ClampedArray {
  if (original.length !== processed.length || original.length !== mask.length * 4) throw new Error('Selection mask and pixel buffers have incompatible lengths');
  const output = new Uint8ClampedArray(original.length);
  for (let pixel = 0; pixel < mask.length; pixel++) {
    const amount = mask[pixel] / 255, offset = pixel * 4;
    for (let channel = 0; channel < 4; channel++) output[offset + channel] = Math.round(original[offset + channel] * (1 - amount) + processed[offset + channel] * amount);
  }
  return output;
}
