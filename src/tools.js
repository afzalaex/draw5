import {
  getCombinedBounds,
  getShapeBounds,
  hexToRgb,
  nextShapeId,
  rotatePoint,
  roundNum,
  translateShape,
} from './model.js';

export function currentStyleForTool(tool, style) {
  const stroke = style.strokeEnabled ? hexToRgb(style.strokeHex) : null;
  const fill = style.fillEnabled ? hexToRgb(style.fillHex) : null;
  const strokeWeight = style.strokeWeight;

  if (tool === 'line') {
    return {
      fill: null,
      stroke: stroke || hexToRgb(style.strokeHex) || [255, 255, 255],
      strokeWeight,
    };
  }
  if (tool === 'pencil' || tool === 'pen') {
    return {
      fill: null,
      stroke: stroke || [255, 255, 255],
      strokeWeight,
    };
  }
  if (tool === 'brush') {
    return {
      fill: fill || stroke || [255, 255, 255],
      stroke: null,
      strokeWeight: 0,
    };
  }
  return {
    fill: fill || (!stroke ? [255, 255, 255] : null),
    stroke,
    strokeWeight,
  };
}

export function buildBrushStrokePolygon(samples, baseSize = 18) {
  const maxR = Math.max(2, baseSize * 0.5);
  if (!samples || samples.length === 0) return [];

  let totalDist = 0;
  for (let i = 1; i < samples.length; i++) {
    totalDist += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
  }
  if (samples.length === 1 || totalDist < 3) {
    const cx = samples[0].x;
    const cy = samples[0].y;
    const ring = [];
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const a = (Math.PI * 2 * i) / segs;
      ring.push([roundNum(cx + Math.cos(a) * maxR, 1), roundNum(cy + Math.sin(a) * maxR, 1)]);
    }
    return ring;
  }

  const n = samples.length;
  const radii = new Array(n);
  let prevR = maxR * 0.55;
  for (let i = 0; i < n; i++) {
    let targetR = maxR;
    if (i > 0) {
      const dx = samples[i].x - samples[i - 1].x;
      const dy = samples[i].y - samples[i - 1].y;
      const dt = Math.max(8, samples[i].t - samples[i - 1].t);
      const speed = Math.hypot(dx, dy) / dt;
      const factor = Math.max(0.38, Math.min(1, 1.08 - speed * 0.36));
      targetR = maxR * factor;
    }
    const edgeT = Math.min(i / Math.max(1, n * 0.14), (n - 1 - i) / Math.max(1, n * 0.14), 1);
    const taper = 0.35 + 0.65 * edgeT;
    const r = prevR * 0.55 + targetR * taper * 0.45;
    radii[i] = Math.max(1.2, r);
    prevR = r;
  }

  const left = [];
  const right = [];
  let lastNx = 0;
  let lastNy = -1;
  for (let i = 0; i < n; i++) {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(n - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len > 0.001) {
      lastNx = -dy / len;
      lastNy = dx / len;
    }
    const r = radii[i];
    left.push([roundNum(samples[i].x + lastNx * r, 1), roundNum(samples[i].y + lastNy * r, 1)]);
    right.push([roundNum(samples[i].x - lastNx * r, 1), roundNum(samples[i].y - lastNy * r, 1)]);
  }

  const endS = samples[n - 1];
  const endPrev = samples[n - 2];
  const endAng = Math.atan2(endS.y - endPrev.y, endS.x - endPrev.x);
  const endR = radii[n - 1];
  const endCap = [];
  for (let s = 1; s <= 3; s++) {
    const a = endAng + Math.PI / 2 - (Math.PI * s) / 4;
    endCap.push([roundNum(endS.x + Math.cos(a) * endR, 1), roundNum(endS.y + Math.sin(a) * endR, 1)]);
  }

  const startS = samples[0];
  const startNext = samples[1];
  const startAng = Math.atan2(startS.y - startNext.y, startS.x - startNext.x);
  const startR = radii[0];
  const startCap = [];
  for (let s = 1; s <= 3; s++) {
    const a = startAng + Math.PI / 2 - (Math.PI * s) / 4;
    startCap.push([roundNum(startS.x + Math.cos(a) * startR, 1), roundNum(startS.y + Math.sin(a) * startR, 1)]);
  }

  return [...left, ...endCap, ...right.reverse(), ...startCap];
}

export function buildRegularPolygonPoints(cx, cy, radius, sides = 6, offsetRad = -Math.PI / 2) {
  const n = Math.max(3, Math.min(12, Math.round(sides)));
  const r = Math.max(1, radius);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = offsetRad + (Math.PI * 2 * i) / n;
    pts.push([roundNum(cx + Math.cos(a) * r, 1), roundNum(cy + Math.sin(a) * r, 1)]);
  }
  return pts;
}

export function buildStarPoints(cx, cy, outerRadius, points = 5, innerPct = 45, offsetRad = -Math.PI / 2) {
  const n = Math.max(3, Math.min(20, Math.round(points)));
  const rOuter = Math.max(1, outerRadius);
  const rInner = Math.max(0.5, rOuter * (Math.max(10, Math.min(90, innerPct)) / 100));
  const total = n * 2;
  const pts = [];
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = offsetRad + (Math.PI * 2 * i) / total;
    pts.push([roundNum(cx + Math.cos(a) * r, 1), roundNum(cy + Math.sin(a) * r, 1)]);
  }
  return pts;
}

export function buildDraftShape(
  tool,
  start,
  curr,
  points,
  style,
  { shiftKey = false, polygonSides = 6, starPoints = 5, starInner = 45, brushSize = 18 } = {}
) {
  if (tool === 'circle') {
    const r = Math.hypot(curr.x - start.x, curr.y - start.y);
    return {
      id: nextShapeId(),
      type: 'circle',
      x: start.x,
      y: start.y,
      d: roundNum(r * 2, 0),
      ...style,
    };
  }
  if (tool === 'ellipse') {
    let w = Math.abs(curr.x - start.x);
    let h = Math.abs(curr.y - start.y);
    if (shiftKey) {
      const m = Math.max(w, h);
      w = m;
      h = m;
    }
    const cx = start.x + (curr.x < start.x ? -w / 2 : w / 2);
    const cy = start.y + (curr.y < start.y ? -h / 2 : h / 2);
    return {
      id: nextShapeId(),
      type: 'ellipse',
      x: roundNum(cx, 0),
      y: roundNum(cy, 0),
      w: roundNum(w, 0),
      h: roundNum(h, 0),
      ...style,
    };
  }
  if (tool === 'rect') {
    let dx = curr.x - start.x;
    let dy = curr.y - start.y;
    if (shiftKey) {
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      dx = dx < 0 ? -m : m;
      dy = dy < 0 ? -m : m;
    }
    return {
      id: nextShapeId(),
      type: 'rect',
      x: roundNum(Math.min(start.x, start.x + dx), 0),
      y: roundNum(Math.min(start.y, start.y + dy), 0),
      w: roundNum(Math.abs(dx), 0),
      h: roundNum(Math.abs(dy), 0),
      ...style,
    };
  }
  if (tool === 'polygon') {
    const dx = curr.x - start.x;
    const dy = curr.y - start.y;
    const r = Math.hypot(dx, dy);
    let angle = r >= 1 ? Math.atan2(dy, dx) : -Math.PI / 2;
    if (shiftKey && r >= 1) {
      angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
    }
    const sides = Math.max(3, Math.min(12, Math.round(Number(polygonSides) || 6)));
    return {
      id: nextShapeId(),
      type: 'path',
      points: buildRegularPolygonPoints(start.x, start.y, Math.max(1, r), sides, angle),
      closed: true,
      ...style,
    };
  }
  if (tool === 'star') {
    const dx = curr.x - start.x;
    const dy = curr.y - start.y;
    const r = Math.hypot(dx, dy);
    let angle = r >= 1 ? Math.atan2(dy, dx) : -Math.PI / 2;
    if (shiftKey && r >= 1) {
      angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
    }
    const pts = Math.max(3, Math.min(20, Math.round(Number(starPoints) || 5)));
    const inner = Math.max(10, Math.min(90, Math.round(Number(starInner) || 45)));
    return {
      id: nextShapeId(),
      type: 'path',
      points: buildStarPoints(start.x, start.y, Math.max(1, r), pts, inner, angle),
      closed: true,
      ...style,
    };
  }
  if (tool === 'line') {
    let x2 = curr.x;
    let y2 = curr.y;
    if (shiftKey) {
      const dx = curr.x - start.x;
      const dy = curr.y - start.y;
      const dist = Math.hypot(dx, dy);
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      x2 = roundNum(start.x + Math.cos(angle) * dist, 0);
      y2 = roundNum(start.y + Math.sin(angle) * dist, 0);
    }
    return {
      id: nextShapeId(),
      type: 'line',
      x1: start.x,
      y1: start.y,
      x2,
      y2,
      ...style,
    };
  }
  if (tool === 'pencil') {
    return {
      id: nextShapeId(),
      type: 'path',
      points: points.slice(),
      closed: false,
      ...style,
    };
  }
  if (tool === 'brush') {
    return {
      id: nextShapeId(),
      type: 'path',
      points: buildBrushStrokePolygon(points, brushSize),
      closed: true,
      ...style,
    };
  }
  return null;
}

export function snapPenPoint(last, pt, shiftKey) {
  if (!shiftKey || !last) return pt;
  const dx = pt.x - last[0];
  const dy = pt.y - last[1];
  const dist = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: roundNum(last[0] + Math.cos(angle) * dist, 0),
    y: roundNum(last[1] + Math.sin(angle) * dist, 0),
  };
}

export function getTransformPivot(selected, refAnchor) {
  if (!selected || selected.length === 0) return { x: 0, y: 0 };
  if (selected.length === 1) {
    const s = selected[0];
    if (s.type === 'rect' || s.type === 'ellipse') {
      const cx = s.type === 'rect' ? s.x + s.w / 2 : s.x;
      const cy = s.type === 'rect' ? s.y + s.h / 2 : s.y;
      const ox = (refAnchor.x - 0.5) * s.w;
      const oy = (refAnchor.y - 0.5) * s.h;
      const rot = Number(s.rotation) || 0;
      if (rot) {
        const [rx, ry] = rotatePoint(cx + ox, cy + oy, cx, cy, rot);
        return { x: rx, y: ry };
      }
      return { x: cx + ox, y: cy + oy };
    }
  }
  const cb = getCombinedBounds(selected);
  return {
    x: cb.x + cb.w * refAnchor.x,
    y: cb.y + cb.h * refAnchor.y,
  };
}

export function scaleBoxFromAnchor(shape, targetW, targetH, refAnchor) {
  const cx = shape.type === 'rect' ? shape.x + shape.w / 2 : shape.x;
  const cy = shape.type === 'rect' ? shape.y + shape.h / 2 : shape.y;
  const ox = (refAnchor.x - 0.5) * shape.w;
  const oy = (refAnchor.y - 0.5) * shape.h;
  const rot = Number(shape.rotation) || 0;
  const [anchorX, anchorY] = rot ? rotatePoint(cx + ox, cy + oy, cx, cy, rot) : [cx + ox, cy + oy];
  const nox = (refAnchor.x - 0.5) * targetW;
  const noy = (refAnchor.y - 0.5) * targetH;
  const [roffX, roffY] = rot ? rotatePoint(nox, noy, 0, 0, rot) : [nox, noy];
  const ncx = anchorX - roffX;
  const ncy = anchorY - roffY;
  if (shape.type === 'rect') {
    shape.x = roundNum(ncx - targetW / 2, 1);
    shape.y = roundNum(ncy - targetH / 2, 1);
  } else {
    shape.x = roundNum(ncx, 1);
    shape.y = roundNum(ncy, 1);
  }
  shape.w = roundNum(targetW, 1);
  shape.h = roundNum(targetH, 1);
}

export function resolveKeyObject(selected, keyObjectId) {
  if (!selected || selected.length < 2) return null;
  if (keyObjectId) {
    const match = selected.find((s) => s.id === keyObjectId);
    if (match) return match;
  }
  return selected[0];
}

export function effectiveAlignMode(selected, alignTo, guideCount = 0) {
  if (alignTo === 'guides' && guideCount > 0) return 'guides';
  if (!selected || selected.length < 2) return 'canvas';
  if (alignTo === 'key') return 'key';
  if (alignTo === 'selection') return 'selection';
  return 'canvas';
}

export function findNearestGuidePos(targetCoord, guides, axis) {
  let best = null;
  let bestDist = Infinity;
  for (const g of guides || []) {
    if (g.axis !== axis) continue;
    const pos = Number(g.pos);
    if (!Number.isFinite(pos)) continue;
    const d = Math.abs(pos - targetCoord);
    if (d < bestDist) {
      bestDist = d;
      best = pos;
    }
  }
  return best;
}

/**
 * Distributes same-axis guides either evenly (auto) or with an explicit pixel gap.
 * Honors a pinned Key guide when keyGuideId is matched.
 */
export function computeGuideDistributePositions(guides, axis, explicitGap, { minLimit = 0, keyGuideId = null } = {}) {
  const list = guides.filter((g) => g.axis === axis && Number.isFinite(Number(g.pos))).slice();
  const minCount = explicitGap !== null ? 2 : 3;
  if (list.length < minCount) return new Map();

  list.sort((a, b) => Number(a.pos) - Number(b.pos));
  const updates = new Map();
  const keyIdx = keyGuideId ? list.findIndex((g) => g.id === keyGuideId) : -1;

  if (explicitGap !== null) {
    const anchorIdx = keyIdx >= 0 ? keyIdx : 0;
    const anchorPos = Number(list[anchorIdx].pos);
    for (let i = anchorIdx + 1; i < list.length; i++) {
      const nextPos = roundNum(anchorPos + (i - anchorIdx) * explicitGap, 0);
      if (nextPos !== Number(list[i].pos)) updates.set(list[i].id, nextPos);
    }
    for (let i = anchorIdx - 1; i >= 0; i--) {
      const nextPos = roundNum(anchorPos - (anchorIdx - i) * explicitGap, 0);
      if (nextPos !== Number(list[i].pos)) updates.set(list[i].id, nextPos);
    }
    return updates;
  }

  const firstPos = Number(list[0].pos);
  const lastPos = Number(list[list.length - 1].pos);
  const step = (lastPos - firstPos) / (list.length - 1);
  const anchorIdx = keyIdx >= 0 ? keyIdx : 0;
  const anchorPos = Number(list[anchorIdx].pos);

  for (let i = 0; i < list.length; i++) {
    if (i === anchorIdx) continue;
    if (keyIdx < 0 && i === list.length - 1) continue;
    const nextPos = roundNum(Math.max(minLimit, anchorPos + (i - anchorIdx) * step), 0);
    if (nextPos !== Number(list[i].pos)) updates.set(list[i].id, nextPos);
  }
  return updates;
}

export function alignShapeToBounds(shape, mode, tb) {
  const b = getShapeBounds(shape);
  let dx = 0;
  let dy = 0;
  switch (mode) {
    case 'left': dx = tb.x - b.x; break;
    case 'centerX': dx = tb.x + tb.w / 2 - (b.x + b.w / 2); break;
    case 'right': dx = tb.x + tb.w - (b.x + b.w); break;
    case 'top': dy = tb.y - b.y; break;
    case 'centerY': dy = tb.y + tb.h / 2 - (b.y + b.h / 2); break;
    case 'bottom': dy = tb.y + tb.h - (b.y + b.h); break;
  }
  return dx !== 0 || dy !== 0 ? translateShape(shape, dx, dy) : shape;
}

export function getSelectionRotation(shapes) {
  if (!shapes || shapes.length === 0) return null;
  const first = roundNum(Number(shapes[0].rotation) || 0, 1);
  if (shapes.length === 1) return first;
  const allMatch = shapes.every((s) => Math.abs((Number(s.rotation) || 0) - first) < 0.15);
  return allMatch ? first : null;
}

/**
 * Computes translated shape updates for Distribute actions.
 * Honors a pinned Key object for both spacing (explicit gap) and centerX/centerY distribution.
 */
export function computeDistributeUpdates(selected, kind, explicitGap, { alignTo = 'canvas', keyObjectId = null } = {}) {
  const isHoriz = kind === 'centerX' || kind === 'spaceX';
  const isSpace = kind === 'spaceX' || kind === 'spaceY';
  const minCount = explicitGap !== null ? 2 : 3;
  if (selected.length < minCount) return new Map();

  const items = selected.map((shape) => ({ shape, b: getShapeBounds(shape) }));
  const updates = new Map();
  const keyShape = alignTo === 'key' && selected.length >= 2 ? resolveKeyObject(selected, keyObjectId) : null;

  if (!isSpace) {
    items.sort((a, b) =>
      isHoriz ? a.b.x + a.b.w / 2 - (b.b.x + b.b.w / 2) : a.b.y + a.b.h / 2 - (b.b.y + b.b.h / 2)
    );
    const getCenter = (it) => (isHoriz ? it.b.x + it.b.w / 2 : it.b.y + it.b.h / 2);
    const firstC = getCenter(items[0]);
    const lastC = getCenter(items[items.length - 1]);
    const step = (lastC - firstC) / (items.length - 1);
    const keyIdx = keyShape ? items.findIndex((it) => it.shape.id === keyShape.id) : -1;
    const anchorIdx = keyIdx >= 0 ? keyIdx : 0;
    const anchorC = getCenter(items[anchorIdx]);

    for (let i = 0; i < items.length; i++) {
      if (i === anchorIdx) continue;
      if (keyIdx < 0 && i === items.length - 1) continue;
      const targetC = anchorC + (i - anchorIdx) * step;
      const currC = getCenter(items[i]);
      const delta = targetC - currC;
      if (Math.abs(delta) > 0.05) {
        updates.set(
          items[i].shape.id,
          isHoriz ? translateShape(items[i].shape, delta, 0) : translateShape(items[i].shape, 0, delta)
        );
      }
    }
    return updates;
  }

  if (explicitGap !== null) {
    items.sort((a, b) => (isHoriz ? a.b.x - b.b.x : a.b.y - b.b.y));
    const keyIdx = keyShape ? items.findIndex((it) => it.shape.id === keyShape.id) : 0;
    const anchorIdx = keyIdx >= 0 ? keyIdx : 0;
    const anchorB = items[anchorIdx].b;
    let cursor = isHoriz ? anchorB.x + anchorB.w + explicitGap : anchorB.y + anchorB.h + explicitGap;
    for (let i = anchorIdx + 1; i < items.length; i++) {
      const start = isHoriz ? items[i].b.x : items[i].b.y;
      const size = isHoriz ? items[i].b.w : items[i].b.h;
      const delta = cursor - start;
      if (Math.abs(delta) > 0.05) {
        updates.set(
          items[i].shape.id,
          isHoriz ? translateShape(items[i].shape, delta, 0) : translateShape(items[i].shape, 0, delta)
        );
      }
      cursor += size + explicitGap;
    }
    let revCursor = (isHoriz ? anchorB.x : anchorB.y) - explicitGap;
    for (let i = anchorIdx - 1; i >= 0; i--) {
      const start = isHoriz ? items[i].b.x : items[i].b.y;
      const size = isHoriz ? items[i].b.w : items[i].b.h;
      const targetStart = revCursor - size;
      const delta = targetStart - start;
      if (Math.abs(delta) > 0.05) {
        updates.set(
          items[i].shape.id,
          isHoriz ? translateShape(items[i].shape, delta, 0) : translateShape(items[i].shape, 0, delta)
        );
      }
      revCursor = targetStart - explicitGap;
    }
    return updates;
  }

  items.sort((a, b) => (isHoriz ? a.b.x - b.b.x : a.b.y - b.b.y));
  const firstStart = isHoriz ? items[0].b.x : items[0].b.y;
  const firstSize = isHoriz ? items[0].b.w : items[0].b.h;
  const last = items[items.length - 1];
  const lastEnd = isHoriz ? last.b.x + last.b.w : last.b.y + last.b.h;
  const totalSize = items.reduce((sum, it) => sum + (isHoriz ? it.b.w : it.b.h), 0);
  const gap = (lastEnd - firstStart - totalSize) / (items.length - 1);
  let cursor = firstStart + firstSize + gap;
  for (let i = 1; i < items.length - 1; i++) {
    const start = isHoriz ? items[i].b.x : items[i].b.y;
    const size = isHoriz ? items[i].b.w : items[i].b.h;
    const delta = cursor - start;
    if (Math.abs(delta) > 0.05) {
      updates.set(
        items[i].shape.id,
        isHoriz ? translateShape(items[i].shape, delta, 0) : translateShape(items[i].shape, 0, delta)
      );
    }
    cursor += size + gap;
  }
  return updates;
}
