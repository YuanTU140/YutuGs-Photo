import type { Point, RasterObject, VectorPath } from './model';
import { applyMatrix } from './geometry';
import { applyProjective } from './projective';

function flattenPath(path: VectorPath, steps = 24): Point[] {
  const points: Point[] = [];
  let current: Point | null = null;
  for (const segment of path.segments) {
    const target = path.nodes[segment.to]?.anchor;
    if (!target) continue;
    if (segment.type === 'move') {
      current = target;
      points.push({ ...target });
      continue;
    }
    if (!current) continue;
    if (segment.type === 'line') {
      points.push({ ...target });
    } else if (segment.type === 'quadratic') {
      const start = current;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        points.push({ x: u * u * start.x + 2 * u * t * segment.control.x + t * t * target.x, y: u * u * start.y + 2 * u * t * segment.control.y + t * t * target.y });
      }
    } else {
      const start = path.nodes[segment.from]?.anchor ?? current;
      const c1 = path.nodes[segment.from]?.outHandle ?? start;
      const c2 = path.nodes[segment.to]?.inHandle ?? target;
      for (let i = 1; i <= steps; i++) {
        const t = i / steps, u = 1 - t;
        points.push({ x: u ** 3 * start.x + 3 * u ** 2 * t * c1.x + 3 * u * t ** 2 * c2.x + t ** 3 * target.x, y: u ** 3 * start.y + 3 * u ** 2 * t * c1.y + 3 * u * t ** 2 * c2.y + t ** 3 * target.y });
      }
    }
    current = target;
  }
  return points;
}

export function pointInVectorPath(point: Point, path: VectorPath): boolean {
  if (!path.closed) return false;
  const polygon = flattenPath(path);
  if (polygon.length < 3) return false;
  let winding = 0;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j], b = polygon[i];
    if ((a.y > point.y) !== (b.y > point.y)) {
      const crossX = (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x;
      if (point.x < crossX) winding += b.y > a.y ? 1 : -1;
    }
  }
  return path.fillRule === 'evenodd' ? Math.abs(winding) % 2 === 1 : winding !== 0;
}

/** Rasterizes a closed document-space path into a grayscale layer-mask buffer. White reveals; black conceals. */
export function rasterizePathSelectionMask(width: number, height: number, object: RasterObject, path: VectorPath, inverted = false): Uint8Array {
  if (!path.closed || path.nodes.length < 3) throw new Error('钢笔选区必须是至少包含三个锚点的闭合路径');
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < 1 || height < 1 || width * height > 40_000_000) {
    throw new Error('图层蒙版尺寸无效或超过 4000 万像素安全上限');
  }
  if (![object.x, object.y, object.width, object.height, ...object.transform].every(Number.isFinite) || object.width <= 0 || object.height <= 0) {
    throw new Error('目标图像对象的几何数据无效');
  }
  const mask = new Uint8Array(width * height);
  const inverseProjective = object.projectiveTransform ? (awaitlessInvertProjective(object.projectiveTransform)) : null;
  const inverseAffine = invertAffine(object.transform);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const local = { x: object.x + (x + 0.5) / width * object.width, y: object.y + (y + 0.5) / height * object.height };
      const affine = applyMatrix(local, object.transform);
      const documentPoint = inverseProjective ? applyProjective(affine, inverseProjective) : affine;
      const inside = pointInVectorPath(documentPoint, path);
      mask[y * width + x] = (inverted ? !inside : inside) ? 255 : 0;
    }
  }
  void inverseAffine;
  return mask;
}

function invertAffine(matrix: RasterObject['transform']): RasterObject['transform'] {
  const [a,b,c,d,e,f] = matrix, determinant = a*d-b*c;
  if (Math.abs(determinant) < 1e-12) throw new Error('目标图像对象的变换矩阵不可逆');
  return [d/determinant,-b/determinant,-c/determinant,a/determinant,(c*f-d*e)/determinant,(b*e-a*f)/determinant];
}

function awaitlessInvertProjective(matrix: NonNullable<RasterObject['projectiveTransform']>): NonNullable<RasterObject['projectiveTransform']> {
  const [a,b,c,d,e,f,g,h,i] = matrix;
  const A=d*i-f*h, B=f*g-c*i, C=c*h-d*g, D=f*g-b*i, E=a*i-c*g, F=c*d-a*f, G=b*f-d*e, H=c*g-a*h, I=a*e-b*c;
  const determinant=a*A+b*B+c*C;
  if (Math.abs(determinant)<1e-12) throw new Error('目标图像对象的透视变换不可逆');
  return [A/determinant,D/determinant,G/determinant,B/determinant,E/determinant,H/determinant,C/determinant,F/determinant,I/determinant];
}
