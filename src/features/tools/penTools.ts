import type { Point, PathNode, PathSegment, VectorPath } from '../../core/model';

export type PenFamily = 'photoshop' | 'illustrator' | 'corel' | 'curvature';

export function createThreePointCurvePath(start: Point, end: Point, through: Point): VectorPath {
  // A cubic with identical control points passes through the supplied third point at t = 0.5.
  const control = {
    x: (through.x - (start.x + end.x) * 0.125) / 0.75,
    y: (through.y - (start.y + end.y) * 0.125) / 0.75,
  };
  return {
    nodes: [
      { anchor: start, inHandle: null, outHandle: control, kind: 'smooth' },
      { anchor: end, inHandle: control, outHandle: null, kind: 'smooth' },
    ],
    segments: [{ type: 'move', to: 0 }, { type: 'cubic', from: 0, to: 1 }],
    closed: false,
    fillRule: 'nonzero',
  };
}

export function smoothPathNodes(nodes: PathNode[]): PathNode[] {
  if (nodes.length < 3) return nodes.map(node => ({ ...node }));
  return nodes.map((node, index) => {
    if (index === 0 || index === nodes.length - 1) return { ...node };
    const previous = nodes[index - 1].anchor;
    const next = nodes[index + 1].anchor;
    const dx = next.x - previous.x;
    const dy = next.y - previous.y;
    const length = Math.hypot(dx, dy);
    if (length < 1e-6) return { ...node };
    const handleLength = Math.min(
      Math.hypot(node.anchor.x - previous.x, node.anchor.y - previous.y),
      Math.hypot(next.x - node.anchor.x, next.y - node.anchor.y),
    ) / 3;
    const ux = dx / length;
    const uy = dy / length;
    return {
      ...node,
      inHandle: { x: node.anchor.x - ux * handleLength, y: node.anchor.y - uy * handleLength },
      outHandle: { x: node.anchor.x + ux * handleLength, y: node.anchor.y + uy * handleLength },
      kind: 'smooth',
    };
  });
}

function lerp(a: Point, b: Point, t: number): Point {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
}
function cubicAt(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const a = lerp(p0, p1, t), b = lerp(p1, p2, t), c = lerp(p2, p3, t);
  return lerp(lerp(a, b, t), lerp(b, c, t), t);
}

export function addPathAnchorAt(path: VectorPath, point: Point, tolerance = 18): VectorPath | null {
  if (path.nodes.length < 2) return null;
  let best: { segmentIndex: number; t: number; point: Point; distance: number } | null = null;
  for (let segmentIndex = 0; segmentIndex < path.segments.length; segmentIndex++) {
    const segment = path.segments[segmentIndex];
    if (segment.type === 'move') continue;
    const end = path.nodes[segment.to];
    const startIndex = segment.type === 'cubic' ? segment.from : segmentIndex > 0 ? path.segments[segmentIndex - 1].to : -1;
    const start = path.nodes[startIndex];
    if (!start || !end) continue;
    for (let sample = 1; sample < 40; sample++) {
      const t = sample / 40;
      let candidate: Point;
      if (segment.type === 'cubic') {
        candidate = cubicAt(start.anchor, start.outHandle ?? start.anchor, end.inHandle ?? end.anchor, end.anchor, t);
      } else if (segment.type === 'quadratic') {
        const one = lerp(start.anchor, segment.control, t);
        const two = lerp(segment.control, end.anchor, t);
        candidate = lerp(one, two, t);
      } else {
        candidate = lerp(start.anchor, end.anchor, t);
      }
      const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
      if (!best || distance < best.distance) best = { segmentIndex, t, point: candidate, distance };
    }
  }
  if (!best || best.distance > tolerance) return null;
  const segment = path.segments[best.segmentIndex];
  if (segment.type === 'move') return null;
  const targetIndex = segment.to;
  const nodes = path.nodes.map(node => ({ ...node }));
  const shiftedSegments = path.segments.map(item => {
    if (item.type === 'move' || item.type === 'line' || item.type === 'quadratic') {
      return { ...item, to: item.to >= targetIndex ? item.to + 1 : item.to } as PathSegment;
    }
    return { ...item, from: item.from >= targetIndex ? item.from + 1 : item.from, to: item.to >= targetIndex ? item.to + 1 : item.to } as PathSegment;
  });
  let inserted: PathNode = { anchor: best.point, inHandle: null, outHandle: null, kind: 'corner' };
  let replacement: PathSegment[];
  if (segment.type === 'cubic') {
    const fromIndex = segment.from >= targetIndex ? segment.from + 1 : segment.from;
    const toIndex = targetIndex + 1;
    const start = nodes[segment.from], end = nodes[targetIndex];
    const p0 = start.anchor, p1 = start.outHandle ?? p0, p2 = end.inHandle ?? end.anchor, p3 = end.anchor;
    const a = lerp(p0, p1, best.t), b = lerp(p1, p2, best.t), c = lerp(p2, p3, best.t);
    const d = lerp(a, b, best.t), e = lerp(b, c, best.t), mid = lerp(d, e, best.t);
    nodes[segment.from] = { ...start, outHandle: a };
    nodes[targetIndex] = { ...end, inHandle: c };
    inserted = { anchor: mid, inHandle: d, outHandle: e, kind: 'smooth' };
    replacement = [{ type: 'cubic', from: fromIndex, to: targetIndex }, { type: 'cubic', from: targetIndex, to: toIndex }];
  } else if (segment.type === 'quadratic') {
    const start = nodes[(best.segmentIndex > 0 ? path.segments[best.segmentIndex - 1].to : 0)];
    const end = nodes[targetIndex];
    const q0 = lerp(start.anchor, segment.control, best.t);
    const q1 = lerp(segment.control, end.anchor, best.t);
    inserted = { anchor: lerp(q0, q1, best.t), inHandle: null, outHandle: null, kind: 'corner' };
    replacement = [{ type: 'quadratic', to: targetIndex, control: q0 }, { type: 'quadratic', to: targetIndex + 1, control: q1 }];
  } else {
    replacement = [{ type: 'line', to: targetIndex }, { type: 'line', to: targetIndex + 1 }];
  }
  nodes.splice(targetIndex, 0, inserted);
  const segments = [...shiftedSegments];
  segments.splice(best.segmentIndex, 1, ...replacement);
  return { ...path, nodes, segments };
}

export function removePathAnchorAt(path: VectorPath, point: Point, tolerance = 18): VectorPath | null {
  if (path.nodes.length <= (path.closed ? 3 : 2)) return null;
  let index = -1, distance = tolerance;
  for (let i = 0; i < path.nodes.length; i++) {
    const node = path.nodes[i];
    const d = Math.hypot(node.anchor.x - point.x, node.anchor.y - point.y);
    if (d < distance) { index = i; distance = d; }
  }
  if (index < 0) return null;
  const nodes = path.nodes.filter((_, i) => i !== index).map(node => ({ ...node }));
  const segments: PathSegment[] = [{ type: 'move', to: 0 }];
  for (let i = 1; i < nodes.length; i++) {
    const previous = nodes[i - 1], current = nodes[i];
    if (previous.outHandle || current.inHandle) segments.push({ type: 'cubic', from: i - 1, to: i });
    else segments.push({ type: 'line', to: i });
  }
  if (path.closed) segments.push({ type: 'line', to: 0 });
  return { ...path, nodes, segments };
}

export function convertPathAnchorAt(path: VectorPath, point: Point, tolerance = 18): VectorPath | null {
  let index = -1, distance = tolerance;
  for (let i = 0; i < path.nodes.length; i++) {
    const node = path.nodes[i];
    const d = Math.hypot(node.anchor.x - point.x, node.anchor.y - point.y);
    if (d < distance) { index = i; distance = d; }
  }
  if (index < 0) return null;
  const nodes = path.nodes.map(node => ({ ...node }));
  const node = nodes[index];
  if (node.inHandle || node.outHandle) {
    node.inHandle = null; node.outHandle = null; node.kind = 'corner';
  } else {
    const previous = nodes[index - 1]?.anchor ?? nodes[index].anchor;
    const next = nodes[index + 1]?.anchor ?? nodes[index].anchor;
    const dx = next.x - previous.x, dy = next.y - previous.y, length = Math.hypot(dx, dy) || 1;
    const handleLength = Math.max(8, Math.min(24, length / 6));
    node.inHandle = { x: node.anchor.x - dx / length * handleLength, y: node.anchor.y - dy / length * handleLength };
    node.outHandle = { x: node.anchor.x + dx / length * handleLength, y: node.anchor.y + dy / length * handleLength };
    node.kind = 'symmetric';
  }
  return { ...path, nodes };
}
