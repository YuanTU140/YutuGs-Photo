import type { Point, PathNode, PathSegment, VectorPath } from '../../core/model';

export type PenFamily = 'photoshop' | 'illustrator' | 'corel' | 'curvature';

const lerp = (a: Point, b: Point, t: number): Point => ({
  x: a.x + (b.x - a.x) * t,
  y: a.y + (b.y - a.y) * t,
});

function cubicAt(p0: Point, p1: Point, p2: Point, p3: Point, t: number): Point {
  const a = lerp(p0, p1, t);
  const b = lerp(p1, p2, t);
  const c = lerp(p2, p3, t);
  return lerp(lerp(a, b, t), lerp(b, c, t), t);
}

function distanceToSegment(point: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared === 0 ? 0 : Math.max(0, Math.min(1, ((point.x - a.x) * dx + (point.y - a.y) * dy) / lengthSquared));
  return Math.hypot(point.x - (a.x + t * dx), point.y - (a.y + t * dy));
}

function simplifyRdp(points: Point[], tolerance: number): Point[] {
  if (points.length <= 2) return points.map(point => ({ ...point }));
  let maxDistance = tolerance;
  let splitIndex = -1;
  for (let i = 1; i < points.length - 1; i++) {
    const distance = distanceToSegment(points[i], points[0], points[points.length - 1]);
    if (distance > maxDistance) {
      maxDistance = distance;
      splitIndex = i;
    }
  }
  if (splitIndex < 0) return [{ ...points[0] }, { ...points[points.length - 1] }];
  const left = simplifyRdp(points.slice(0, splitIndex + 1), tolerance);
  const right = simplifyRdp(points.slice(splitIndex), tolerance);
  return [...left.slice(0, -1), ...right];
}

export function createThreePointCurvePath(start: Point, end: Point, through: Point): VectorPath {
  const determinant = 2 * (
    start.x * (end.y - through.y) +
    end.x * (through.y - start.y) +
    through.x * (start.y - end.y)
  );
  if (Math.abs(determinant) < 1e-7) {
    const control = {
      x: 2 * through.x - (start.x + end.x) * 0.5,
      y: 2 * through.y - (start.y + end.y) * 0.5,
    };
    return {
      nodes: [
        { anchor: { ...start }, inHandle: null, outHandle: null, kind: 'corner' },
        { anchor: { ...end }, inHandle: null, outHandle: null, kind: 'corner' },
      ],
      segments: [{ type: 'move', to: 0 }, { type: 'quadratic', to: 1, control }],
      closed: false,
      fillRule: 'nonzero',
    };
  }

  const startSquared = start.x * start.x + start.y * start.y;
  const endSquared = end.x * end.x + end.y * end.y;
  const throughSquared = through.x * through.x + through.y * through.y;
  const center = {
    x: (startSquared * (end.y - through.y) + endSquared * (through.y - start.y) + throughSquared * (start.y - end.y)) / determinant,
    y: (startSquared * (through.x - end.x) + endSquared * (start.x - through.x) + throughSquared * (end.x - start.x)) / determinant,
  };
  const radius = Math.hypot(start.x - center.x, start.y - center.y);
  const startAngle = Math.atan2(start.y - center.y, start.x - center.x);
  const endAngle = Math.atan2(end.y - center.y, end.x - center.x);
  const throughAngle = Math.atan2(through.y - center.y, through.x - center.x);
  const positiveSweep = (angle: number) => ((angle % (Math.PI * 2)) + Math.PI * 2) % (Math.PI * 2);
  const ccwSweep = positiveSweep(endAngle - startAngle);
  const throughSweep = positiveSweep(throughAngle - startAngle);
  const sweep = throughSweep <= ccwSweep + 1e-7 ? ccwSweep : ccwSweep - Math.PI * 2;
  const count = Math.max(1, Math.ceil(Math.abs(sweep) / (Math.PI / 2)));
  const delta = sweep / count;
  const nodes: PathNode[] = Array.from({ length: count + 1 }, (_, index) => {
    const angle = startAngle + delta * index;
    return {
      anchor: {
        x: center.x + Math.cos(angle) * radius,
        y: center.y + Math.sin(angle) * radius,
      },
      inHandle: null,
      outHandle: null,
      kind: 'smooth',
    };
  });
  nodes[0].anchor = { ...start };
  nodes[nodes.length - 1].anchor = { ...end };
  const segments: PathSegment[] = [{ type: 'move', to: 0 }];
  for (let index = 0; index < count; index++) {
    const angleA = startAngle + delta * index;
    const angleB = angleA + delta;
    const factor = (4 / 3) * Math.tan(delta / 4);
    const tangentA = { x: -Math.sin(angleA) * radius, y: Math.cos(angleA) * radius };
    const tangentB = { x: -Math.sin(angleB) * radius, y: Math.cos(angleB) * radius };
    nodes[index].outHandle = {
      x: nodes[index].anchor.x + factor * tangentA.x,
      y: nodes[index].anchor.y + factor * tangentA.y,
    };
    nodes[index + 1].inHandle = {
      x: nodes[index + 1].anchor.x - factor * tangentB.x,
      y: nodes[index + 1].anchor.y - factor * tangentB.y,
    };
    segments.push({ type: 'cubic', from: index, to: index + 1 });
  }
  return { nodes, segments, closed: false, fillRule: 'nonzero' };
}

export function smoothPathNodes(nodes: PathNode[], closed = false): PathNode[] {
  if (nodes.length < 3) return nodes.map(node => ({ ...node }));
  return nodes.map((node, index) => {
    if (!closed && index === 0) {
      const next = nodes[1].anchor;
      const dx = next.x - node.anchor.x;
      const dy = next.y - node.anchor.y;
      const length = Math.hypot(dx, dy);
      if (length < 1e-6) return { ...node };
      const handleLength = length / 3;
      return { ...node, inHandle: null, outHandle: { x: node.anchor.x + dx / length * handleLength, y: node.anchor.y + dy / length * handleLength }, kind: 'smooth' };
    }
    if (!closed && index === nodes.length - 1) {
      const previous = nodes[index - 1].anchor;
      const dx = node.anchor.x - previous.x;
      const dy = node.anchor.y - previous.y;
      const length = Math.hypot(dx, dy);
      if (length < 1e-6) return { ...node };
      const handleLength = length / 3;
      return { ...node, inHandle: { x: node.anchor.x - dx / length * handleLength, y: node.anchor.y - dy / length * handleLength }, outHandle: null, kind: 'smooth' };
    }
    const previous = nodes[(index - 1 + nodes.length) % nodes.length].anchor;
    const next = nodes[(index + 1) % nodes.length].anchor;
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

export function fitFreehandPath(points: Point[], tolerance = 1.5, closed = false): VectorPath | null {
  const finite = points.filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
  if (finite.length < 2) return null;
  const simplified = simplifyRdp(finite, Math.max(0, tolerance));
  if (simplified.length < 2) return null;
  const rawNodes: PathNode[] = simplified.map(anchor => ({
    anchor,
    inHandle: null,
    outHandle: null,
    kind: 'corner',
  }));
  const nodes = smoothPathNodes(rawNodes, closed);
  const segments: PathSegment[] = [{ type: 'move', to: 0 }];
  for (let i = 1; i < nodes.length; i++) {
    const previous = nodes[i - 1];
    const current = nodes[i];
    segments.push(previous.outHandle || current.inHandle
      ? { type: 'cubic', from: i - 1, to: i }
      : { type: 'line', to: i });
  }
  if (closed && nodes.length > 2) {
    const last = nodes[nodes.length - 1];
    const first = nodes[0];
    segments.push(last.outHandle || first.inHandle
      ? { type: 'cubic', from: nodes.length - 1, to: 0 }
      : { type: 'line', to: 0 });
  }
  return { nodes, segments, closed, fillRule: 'nonzero' };
}

export function constrainPenHandle(anchor: Point, point: Point, angleStep = Math.PI / 4): Point {
  const dx = point.x - anchor.x;
  const dy = point.y - anchor.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6 || !Number.isFinite(angleStep) || angleStep <= 0) return { ...point };
  const angle = Math.round(Math.atan2(dy, dx) / angleStep) * angleStep;
  return { x: anchor.x + Math.cos(angle) * length, y: anchor.y + Math.sin(angle) * length };
}

export function setPathNodeDirection(path: VectorPath, index: number, handlePoint: Point): VectorPath {
  const source = path.nodes[index];
  if (!source) return path;
  const dx = handlePoint.x - source.anchor.x;
  const dy = handlePoint.y - source.anchor.y;
  if (Math.hypot(dx, dy) < 1e-6) return path;
  const nodes = path.nodes.map(node => ({ ...node }));
  const node = nodes[index];
  node.outHandle = { x: source.anchor.x + dx, y: source.anchor.y + dy };
  node.inHandle = { x: source.anchor.x - dx, y: source.anchor.y - dy };
  node.kind = 'smooth';
  return { ...path, nodes };
}

export function setPathNodeHandle(
  path: VectorPath,
  index: number,
  handle: 'in' | 'out',
  point: Point,
  breakOpposite = false,
): VectorPath {
  if (!path.nodes[index]) return path;
  const nodes = path.nodes.map(node => ({ ...node }));
  const node = nodes[index];
  if (handle === 'out') node.outHandle = { ...point };
  else node.inHandle = { ...point };
  if (breakOpposite) {
    node.kind = 'corner';
  } else if (node.kind === 'symmetric') {
    if (handle === 'out') node.inHandle = { x: 2 * node.anchor.x - point.x, y: 2 * node.anchor.y - point.y };
    else node.outHandle = { x: 2 * node.anchor.x - point.x, y: 2 * node.anchor.y - point.y };
  } else if (node.kind === 'smooth') {
    const dx = point.x - node.anchor.x;
    const dy = point.y - node.anchor.y;
    const length = Math.hypot(dx, dy);
    const opposite = handle === 'out' ? node.inHandle : node.outHandle;
    if (length > 1e-6 && opposite) {
      const oppositeLength = Math.hypot(opposite.x - node.anchor.x, opposite.y - node.anchor.y);
      const direction = { x: dx / length, y: dy / length };
      const linked = {
        x: node.anchor.x - direction.x * oppositeLength,
        y: node.anchor.y - direction.y * oppositeLength,
      };
      if (handle === 'out') node.inHandle = linked;
      else node.outHandle = linked;
    }
  }
  return { ...path, nodes };
}

function segmentStartIndices(segments: PathSegment[]): Array<number | null> {
  let cursor: number | null = null;
  return segments.map(segment => {
    if (segment.type === 'move') {
      cursor = segment.to;
      return null;
    }
    const start = segment.type === 'cubic' ? segment.from : cursor;
    cursor = segment.to;
    return start;
  });
}

function segmentPoint(path: VectorPath, segmentIndex: number, t: number): Point | null {
  const segment = path.segments[segmentIndex];
  if (!segment || segment.type === 'move') return null;
  const starts = segmentStartIndices(path.segments);
  const startIndex = starts[segmentIndex];
  const start = startIndex === null ? null : path.nodes[startIndex ?? -1];
  const end = path.nodes[segment.to];
  if (!start || !end) return null;
  if (segment.type === 'cubic') {
    return cubicAt(start.anchor, start.outHandle ?? start.anchor, end.inHandle ?? end.anchor, end.anchor, t);
  }
  if (segment.type === 'quadratic') {
    return lerp(lerp(start.anchor, segment.control, t), lerp(segment.control, end.anchor, t), t);
  }
  return lerp(start.anchor, end.anchor, t);
}

export function addPathAnchorAt(path: VectorPath, point: Point, tolerance = 18): VectorPath | null {
  if (path.nodes.length < 2) return null;
  const starts = segmentStartIndices(path.segments);
  let best: { segmentIndex: number; t: number; point: Point; distance: number } | null = null;
  for (let segmentIndex = 0; segmentIndex < path.segments.length; segmentIndex++) {
    const segment = path.segments[segmentIndex];
    if (segment.type === 'move') continue;
    let coarse: { t: number; point: Point; distance: number } | null = null;
    for (let sample = 1; sample < 40; sample++) {
      const t = sample / 40;
      const candidate = segmentPoint(path, segmentIndex, t);
      if (!candidate) continue;
      const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
      if (!coarse || distance < coarse.distance) coarse = { t, point: candidate, distance };
    }
    if (!coarse) continue;
    let low = Math.max(0, coarse.t - 1 / 40);
    let high = Math.min(1, coarse.t + 1 / 40);
    for (let iteration = 0; iteration < 18; iteration++) {
      const left = low + (high - low) / 3;
      const right = high - (high - low) / 3;
      const leftPoint = segmentPoint(path, segmentIndex, left);
      const rightPoint = segmentPoint(path, segmentIndex, right);
      if (!leftPoint || !rightPoint) break;
      const leftDistance = Math.hypot(leftPoint.x - point.x, leftPoint.y - point.y);
      const rightDistance = Math.hypot(rightPoint.x - point.x, rightPoint.y - point.y);
      if (leftDistance <= rightDistance) high = right;
      else low = left;
    }
    const t = (low + high) / 2;
    const candidate = segmentPoint(path, segmentIndex, t);
    if (!candidate) continue;
    const distance = Math.hypot(candidate.x - point.x, candidate.y - point.y);
    if (!best || distance < best.distance) best = { segmentIndex, t, point: candidate, distance };
  }
  if (!best || best.distance > tolerance) return null;
  const segment = path.segments[best.segmentIndex];
  if (segment.type === 'move') return null;
  const targetIndex = segment.to;
  // A closing segment ends at node 0; append its inserted node instead of shifting the whole path.
  const insertIndex = targetIndex === 0 && path.closed ? path.nodes.length : targetIndex;
  const endIndex = targetIndex >= insertIndex ? targetIndex + 1 : targetIndex;
  const nodes = path.nodes.map(node => ({ ...node }));
  const shiftedSegments = path.segments.map(item => {
    if (item.type === 'move' || item.type === 'line' || item.type === 'quadratic') {
      return { ...item, to: item.to >= insertIndex ? item.to + 1 : item.to } as PathSegment;
    }
    return {
      ...item,
      from: item.from >= insertIndex ? item.from + 1 : item.from,
      to: item.to >= insertIndex ? item.to + 1 : item.to,
    } as PathSegment;
  });
  let inserted: PathNode = { anchor: best.point, inHandle: null, outHandle: null, kind: 'corner' };
  let replacement: PathSegment[];
  if (segment.type === 'cubic') {
    const start = nodes[segment.from];
    const end = nodes[targetIndex];
    const p0 = start.anchor;
    const p1 = start.outHandle ?? p0;
    const p2 = end.inHandle ?? end.anchor;
    const p3 = end.anchor;
    const a = lerp(p0, p1, best.t);
    const b = lerp(p1, p2, best.t);
    const c = lerp(p2, p3, best.t);
    const d = lerp(a, b, best.t);
    const e = lerp(b, c, best.t);
    const mid = lerp(d, e, best.t);
    nodes[segment.from] = { ...start, outHandle: a };
    nodes[targetIndex] = { ...end, inHandle: c };
    inserted = { anchor: mid, inHandle: d, outHandle: e, kind: 'smooth' };
    replacement = [
      { type: 'cubic', from: segment.from, to: insertIndex },
      { type: 'cubic', from: insertIndex, to: endIndex },
    ];
  } else if (segment.type === 'quadratic') {
    const startIndex = starts[best.segmentIndex];
    if (startIndex === null || startIndex === undefined) return null;
    const start = nodes[startIndex];
    const end = nodes[targetIndex];
    const q0 = lerp(start.anchor, segment.control, best.t);
    const q1 = lerp(segment.control, end.anchor, best.t);
    inserted = { anchor: lerp(q0, q1, best.t), inHandle: null, outHandle: null, kind: 'corner' };
    replacement = [
      { type: 'quadratic', to: insertIndex, control: q0 },
      { type: 'quadratic', to: endIndex, control: q1 },
    ];
  } else {
    replacement = [{ type: 'line', to: insertIndex }, { type: 'line', to: endIndex }];
  }
  nodes.splice(insertIndex, 0, inserted);
  const segments = [...shiftedSegments];
  segments.splice(best.segmentIndex, 1, ...replacement);
  return { ...path, nodes, segments };
}

export function removePathAnchorAt(path: VectorPath, point: Point, tolerance = 18): VectorPath | null {
  if (path.nodes.length <= (path.closed ? 3 : 2)) return null;
  let index = -1;
  let distance = tolerance;
  for (let i = 0; i < path.nodes.length; i++) {
    const candidate = Math.hypot(path.nodes[i].anchor.x - point.x, path.nodes[i].anchor.y - point.y);
    if (candidate < distance) {
      index = i;
      distance = candidate;
    }
  }
  if (index < 0) return null;
  const wrapsStart = path.closed && index === 0;

  const starts = segmentStartIndices(path.segments);
  const incomingIndex = path.segments.findIndex((segment, i) => segment.type !== 'move' && segment.to === index);
  const outgoingIndex = starts.findIndex((start, i) => start === index && path.segments[i].type !== 'move');
  const incoming = incomingIndex >= 0 ? path.segments[incomingIndex] : null;
  const outgoing = outgoingIndex >= 0 ? path.segments[outgoingIndex] : null;
  const incomingStart = incoming && incoming.type === 'cubic' ? incoming.from : incomingIndex >= 0 ? starts[incomingIndex] : null;
  const outgoingEnd = outgoing && outgoing.type !== 'move' ? outgoing.to : null;
  const nodes = path.nodes.filter((_, i) => i !== index).map(node => ({ ...node }));
  const remap = (value: number): number => value > index ? value - 1 : value;
  let merged: PathSegment | null = null;

  if (incoming && outgoing && incomingStart !== null && outgoingEnd !== null) {
    const previous = nodes[remap(incomingStart)];
    const next = nodes[remap(outgoingEnd)];
    const removed = path.nodes[index];
    if (incoming.type === 'line' && outgoing.type === 'line') {
      merged = { type: 'line', to: remap(outgoingEnd) };
    } else if (incoming.type === 'quadratic' && outgoing.type === 'quadratic') {
      merged = {
        type: 'quadratic',
        to: remap(outgoingEnd),
        control: {
          x: 2 * removed.anchor.x - (previous.anchor.x + next.anchor.x) * 0.5,
          y: 2 * removed.anchor.y - (previous.anchor.y + next.anchor.y) * 0.5,
        },
      };
    } else {
      previous.outHandle = previous.outHandle ?? lerp(previous.anchor, removed.anchor, 1 / 3);
      next.inHandle = next.inHandle ?? lerp(next.anchor, removed.anchor, 1 / 3);
      merged = { type: 'cubic', from: remap(incomingStart), to: remap(outgoingEnd) };
    }
  }

  const segments: PathSegment[] = [];
  for (let i = 0; i < path.segments.length; i++) {
    const segment = path.segments[i];
    if (i === outgoingIndex) continue;
    if (i === incomingIndex) {
      if (merged && !wrapsStart) segments.push(merged);
      continue;
    }
    if (segment.type === 'move') {
      if (segment.to === index) {
        if (outgoingEnd !== null) segments.push({ type: 'move', to: remap(outgoingEnd) });
        continue;
      }
      segments.push({ type: 'move', to: remap(segment.to) });
    } else if (segment.type === 'cubic') {
      if (segment.from === index || segment.to === index) continue;
      segments.push({ ...segment, from: remap(segment.from), to: remap(segment.to) });
    } else {
      if (segment.to === index) continue;
      segments.push({ ...segment, to: remap(segment.to) });
    }
  }
  if (wrapsStart && merged) segments.push(merged);
  if (!segments.length || segments[0].type !== 'move') return null;
  return { ...path, nodes, segments };
}

export function convertPathAnchorAt(path: VectorPath, point: Point, tolerance = 18): VectorPath | null {
  let index = -1;
  let distance = tolerance;
  for (let i = 0; i < path.nodes.length; i++) {
    const candidate = Math.hypot(path.nodes[i].anchor.x - point.x, path.nodes[i].anchor.y - point.y);
    if (candidate < distance) {
      index = i;
      distance = candidate;
    }
  }
  if (index < 0) return null;
  const nodes = path.nodes.map(node => ({ ...node }));
  const node = nodes[index];
  if (node.inHandle || node.outHandle) {
    node.inHandle = null;
    node.outHandle = null;
    node.kind = 'corner';
  } else {
    const previousIndex = path.closed ? (index - 1 + nodes.length) % nodes.length : Math.max(0, index - 1);
    const nextIndex = path.closed ? (index + 1) % nodes.length : Math.min(nodes.length - 1, index + 1);
    const previous = nodes[previousIndex]?.anchor ?? node.anchor;
    const next = nodes[nextIndex]?.anchor ?? node.anchor;
    const dx = next.x - previous.x;
    const dy = next.y - previous.y;
    const length = Math.hypot(dx, dy) || 1;
    const handleLength = Math.max(8, Math.min(24, length / 6));
    const direction = { x: dx / length, y: dy / length };
    if (!path.closed && index === 0) {
      node.inHandle = null;
      node.outHandle = { x: node.anchor.x + direction.x * handleLength, y: node.anchor.y + direction.y * handleLength };
      node.kind = 'smooth';
    } else if (!path.closed && index === nodes.length - 1) {
      node.inHandle = { x: node.anchor.x - direction.x * handleLength, y: node.anchor.y - direction.y * handleLength };
      node.outHandle = null;
      node.kind = 'smooth';
    } else {
      node.inHandle = { x: node.anchor.x - direction.x * handleLength, y: node.anchor.y - direction.y * handleLength };
      node.outHandle = { x: node.anchor.x + direction.x * handleLength, y: node.anchor.y + direction.y * handleLength };
      node.kind = 'symmetric';
    }
  }
  return { ...path, nodes };
}
