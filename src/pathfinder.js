import polygonClipping from 'polygon-clipping';
import { flattenPathContour, getRotatedRectCorners, nextGroupId, nextShapeId, rotatePoint, roundNum } from './model.js';

function signedArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return a / 2;
}

function closeRing(pts) {
  if (!pts || pts.length < 3) return null;
  const cleaned = [];
  for (const [x, y] of pts) {
    const rx = roundNum(x, 2);
    const ry = roundNum(y, 2);
    const prev = cleaned[cleaned.length - 1];
    if (!prev || Math.hypot(rx - prev[0], ry - prev[1]) > 0.01) {
      cleaned.push([rx, ry]);
    }
  }
  if (cleaned.length < 3) return null;
  const first = cleaned[0];
  const last = cleaned[cleaned.length - 1];
  if (Math.hypot(first[0] - last[0], first[1] - last[1]) > 0.01) {
    cleaned.push([first[0], first[1]]);
  }
  return cleaned.length >= 4 ? cleaned : null;
}

function openRing(ring, wantCCW = false) {
  if (!ring || ring.length < 3) return null;
  const pts = ring.map(([x, y]) => [roundNum(x, 1), roundNum(y, 1)]);
  if (pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.05) {
      pts.pop();
    }
  }
  if (pts.length < 3 || Math.abs(signedArea(pts)) < 0.5) return null;
  const area = signedArea(pts);
  // Screen y-down coords: outer = CW (+area), hole = CCW (-area for p5 beginContour)
  if (!wantCCW && area < 0) pts.reverse();
  if (wantCCW && area > 0) pts.reverse();
  return pts;
}

export function shapeToMultiPolygon(shape) {
  if (!shape) return null;
  if (shape.type === 'rect') {
    const ring = closeRing(getRotatedRectCorners(shape));
    return ring ? [[ring]] : null;
  }
  if (shape.type === 'circle') {
    const r = Math.max(0.5, Number(shape.d) / 2);
    const segs = 48;
    const pts = [];
    for (let i = 0; i < segs; i++) {
      const a = (Math.PI * 2 * i) / segs;
      pts.push([shape.x + Math.cos(a) * r, shape.y + Math.sin(a) * r]);
    }
    const ring = closeRing(pts);
    return ring ? [[ring]] : null;
  }
  if (shape.type === 'ellipse') {
    const rx = Math.max(0.5, Number(shape.w) / 2);
    const ry = Math.max(0.5, Number(shape.h) / 2);
    const rot = Number(shape.rotation) || 0;
    const segs = 48;
    const pts = [];
    for (let i = 0; i < segs; i++) {
      const a = (Math.PI * 2 * i) / segs;
      const px = shape.x + Math.cos(a) * rx;
      const py = shape.y + Math.sin(a) * ry;
      pts.push(rot ? rotatePoint(px, py, shape.x, shape.y, rot) : [px, py]);
    }
    const ring = closeRing(pts);
    return ring ? [[ring]] : null;
  }
  if (shape.type === 'path' && shape.closed && (shape.points || []).length >= 3) {
    const outerPts = flattenPathContour(shape.points, shape.handles, true, 16);
    const outer = closeRing(outerPts);
    if (!outer) return null;
    const rings = [outer];
    const contours = shape.contours || [];
    for (let ci = 0; ci < contours.length; ci++) {
      const cPts = flattenPathContour(contours[ci], shape.contourHandles?.[ci] || null, true, 16);
      const hole = closeRing(cPts);
      if (hole) rings.push(hole);
    }
    return [[...rings]];
  }
  return null;
}

export function canUsePathfinder(shapes) {
  if (!Array.isArray(shapes) || shapes.length < 2) return false;
  return shapes.every((s) => s && s.type !== 'line' && s.type !== 'text' && (s.type !== 'path' || (s.closed && (s.points || []).length >= 3)));
}

/**
 * Runs a boolean Pathfinder operation on 2+ shapes ordered bottom-to-top.
 * op: 'unite' | 'subtract' | 'intersect' | 'exclude'
 * Returns `{ shapes }` on success or `{ error }` on invalid/empty result.
 */
export function runPathfinder(op, orderedShapes, existingShapes = []) {
  if (!Array.isArray(orderedShapes) || orderedShapes.length < 2) {
    return { error: 'Select 2 or more shapes for Pathfinder.' };
  }
  if (orderedShapes.some((s) => s.type === 'text')) {
    return { error: 'Convert text to shapes first before using Pathfinder.' };
  }
  const polys = orderedShapes.map(shapeToMultiPolygon);
  if (polys.some((p) => !p)) {
    return { error: 'Select only closed shapes (rect, circle, ellipse, polygon, path).' };
  }

  let result;
  try {
    if (op === 'unite') result = polygonClipping.union(polys[0], ...polys.slice(1));
    else if (op === 'subtract') result = polygonClipping.difference(polys[0], ...polys.slice(1));
    else if (op === 'intersect') result = polygonClipping.intersection(polys[0], ...polys.slice(1));
    else if (op === 'exclude') result = polygonClipping.xor(polys[0], ...polys.slice(1));
    else return { error: `Unknown Pathfinder operation: ${op}` };
  } catch (err) {
    return { error: err?.message || 'Pathfinder operation failed.' };
  }

  if (!result || result.length === 0) {
    return { error: op === 'intersect' ? 'Shapes do not overlap.' : 'Resulting shape is empty.' };
  }

  // Match Illustrator: Minus Front keeps bottom shape style; others take top shape style
  const styleSrc = op === 'subtract' ? orderedShapes[0] : orderedShapes[orderedShapes.length - 1];
  const outShapes = [];

  for (const polygon of result) {
    if (!polygon || polygon.length === 0) continue;
    const outer = openRing(polygon[0], false);
    if (!outer) continue;
    const contours = [];
    for (let i = 1; i < polygon.length; i++) {
      const hole = openRing(polygon[i], true);
      if (hole) contours.push(hole);
    }
    const shape = {
      id: nextShapeId(),
      type: 'path',
      points: outer,
      closed: true,
      fill: styleSrc.fill ? [...styleSrc.fill] : null,
      stroke: styleSrc.stroke ? [...styleSrc.stroke] : null,
      strokeWeight: styleSrc.strokeWeight ?? 2,
    };
    if (contours.length > 0) shape.contours = contours;
    if (styleSrc.gradient) {
      shape.gradient = {
        ...styleSrc.gradient,
        stops: styleSrc.gradient.stops ? styleSrc.gradient.stops.map((st) => ({ ...st })) : undefined,
      };
    }
    if (styleSrc.opacity != null && styleSrc.opacity < 100) shape.opacity = styleSrc.opacity;
    outShapes.push(shape);
  }

  if (outShapes.length === 0) {
    return { error: 'Resulting shape is empty.' };
  }

  if (outShapes.length > 1) {
    const gid = nextGroupId(existingShapes);
    for (const s of outShapes) s.groupId = gid;
  }

  return { shapes: outShapes };
}
