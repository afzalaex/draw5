import { getShapeBounds, roundNum } from './model.js';

export function getSnapTolerance(displayScale = 1, screenPx = 6) {
  return Math.max(4, Math.min(20, Math.round(screenPx / Math.max(0.2, displayScale))));
}

export function collectSnapTargets({
  width,
  height,
  shapes = [],
  userGuides = [],
  excludeIds = [],
  extraPoints = [],
  enableUserGuides = true,
  enableShapes = true,
  enableCanvas = true,
  canvasQuarters = false,
}) {
  const exclude = new Set(excludeIds);
  const xTargets = [];
  const yTargets = [];

  if (enableCanvas) {
    xTargets.push(
      { pos: 0, start: 0, end: height, kind: 'canvas', label: '0', priority: 1 },
      { pos: width / 2, start: 0, end: height, kind: 'canvas', label: 'center', priority: 2 },
      { pos: width, start: 0, end: height, kind: 'canvas', label: String(roundNum(width, 0)), priority: 1 }
    );
    yTargets.push(
      { pos: 0, start: 0, end: width, kind: 'canvas', label: '0', priority: 1 },
      { pos: height / 2, start: 0, end: width, kind: 'canvas', label: 'center', priority: 2 },
      { pos: height, start: 0, end: width, kind: 'canvas', label: String(roundNum(height, 0)), priority: 1 }
    );
    if (canvasQuarters) {
      xTargets.push(
        { pos: roundNum(width * 0.25, 1), start: 0, end: height, kind: 'canvas', label: '25%', priority: 0 },
        { pos: roundNum(width * 0.75, 1), start: 0, end: height, kind: 'canvas', label: '75%', priority: 0 }
      );
      yTargets.push(
        { pos: roundNum(height * 0.25, 1), start: 0, end: width, kind: 'canvas', label: '25%', priority: 0 },
        { pos: roundNum(height * 0.75, 1), start: 0, end: width, kind: 'canvas', label: '75%', priority: 0 }
      );
    }
  }

  if (enableUserGuides) {
    for (const ug of userGuides) {
      if (!Number.isFinite(Number(ug.pos))) continue;
      if (ug.axis === 'x') {
        xTargets.push({ pos: Number(ug.pos), start: 0, end: height, kind: 'guide', label: 'guide', priority: 2 });
      } else {
        yTargets.push({ pos: Number(ug.pos), start: 0, end: width, kind: 'guide', label: 'guide', priority: 2 });
      }
    }
  }

  if (enableShapes) {
    for (const s of shapes) {
      if (!s || s.hidden || exclude.has(s.id)) continue;
      const b = getShapeBounds(s);
      if (!Number.isFinite(b.x) || !Number.isFinite(b.y)) continue;
      const xPts = [
        [b.x, 'edge'],
        [b.x + b.w / 2, 'center'],
        [b.x + b.w, 'edge'],
      ];
      for (const [pos, role] of xPts) {
        xTargets.push({
          pos,
          start: b.y,
          end: b.y + b.h,
          anchorCross: b.y + b.h / 2,
          kind: 'shape',
          role,
          priority: 1,
        });
      }
      const yPts = [
        [b.y, 'edge'],
        [b.y + b.h / 2, 'center'],
        [b.y + b.h, 'edge'],
      ];
      for (const [pos, role] of yPts) {
        yTargets.push({
          pos,
          start: b.x,
          end: b.x + b.w,
          anchorCross: b.x + b.w / 2,
          kind: 'shape',
          role,
          priority: 1,
        });
      }
    }
  }

  for (const pt of extraPoints) {
    if (!pt) continue;
    const px = Array.isArray(pt) ? pt[0] : pt.x;
    const py = Array.isArray(pt) ? pt[1] : pt.y;
    if (!Number.isFinite(px) || !Number.isFinite(py)) continue;
    xTargets.push({ pos: px, start: py, end: py, anchorCross: py, kind: 'point', role: 'point', priority: 2 });
    yTargets.push({ pos: py, start: px, end: px, anchorCross: px, kind: 'point', role: 'point', priority: 2 });
  }

  return { xTargets, yTargets };
}

function buildAlignedGuide(axis, pos, targets, refStart, refEnd, tol = 0.6) {
  let kind = 'shape';
  let label = null;
  let minStart = refStart;
  let maxEnd = refEnd;
  const markers = [];

  for (const t of targets) {
    if (Math.abs(t.pos - pos) > tol) continue;
    if (t.kind === 'guide') {
      kind = 'guide';
      minStart = Math.min(minStart, t.start);
      maxEnd = Math.max(maxEnd, t.end);
    } else if (t.kind === 'canvas') {
      if (kind !== 'guide') kind = 'canvas';
      if (t.label === 'center') label = 'center';
      minStart = Math.min(minStart, t.start);
      maxEnd = Math.max(maxEnd, t.end);
    } else {
      minStart = Math.min(minStart, t.start, t.end);
      maxEnd = Math.max(maxEnd, t.start, t.end);
      if (t.kind === 'point') {
        markers.push(t.anchorCross);
      } else {
        markers.push(t.start, t.end);
      }
    }
  }

  const deduped = [];
  markers.sort((a, b) => a - b);
  for (const m of markers) {
    if (deduped.length === 0 || Math.abs(m - deduped[deduped.length - 1]) > 0.8) {
      deduped.push(m);
    }
  }

  return {
    axis,
    pos: roundNum(pos, 1),
    start: roundNum(minStart, 1),
    end: roundNum(maxEnd, 1),
    kind,
    label,
    markers: kind === 'shape' || markers.length > 0 ? deduped : [],
  };
}

function overlapSpan(a1, a2, b1, b2) {
  const lo = Math.max(a1, b1);
  const hi = Math.min(a2, b2);
  return hi > lo ? { lo, hi, mid: (lo + hi) / 2 } : null;
}

function findEqualSpacingOnAxis(movingBounds, otherBounds, axis, tol, allowSnap) {
  const isX = axis === 'x';
  const mMin = isX ? movingBounds.x : movingBounds.y;
  const mSize = isX ? movingBounds.w : movingBounds.h;
  const mMax = mMin + mSize;
  const mCrossMin = isX ? movingBounds.y : movingBounds.x;
  const mCrossMax = mCrossMin + (isX ? movingBounds.h : movingBounds.w);

  // Filter neighbors sharing cross-axis band overlap with the moving bounds
  const rowItems = otherBounds
    .filter((b) => {
      const cMin = isX ? b.y : b.x;
      const cMax = cMin + (isX ? b.h : b.w);
      return cMax > mCrossMin && cMin < mCrossMax;
    })
    .map((b) => ({
      min: isX ? b.x : b.y,
      max: (isX ? b.x : b.y) + (isX ? b.w : b.h),
      crossMin: isX ? b.y : b.x,
      crossMax: (isX ? b.y : b.x) + (isX ? b.h : b.w),
    }))
    .sort((a, b) => a.min - b.min);

  if (rowItems.length < 2) return null;

  const snapLimit = allowSnap ? tol * 1.4 : 0.7;
  let best = null;

  const consider = (delta, gap, segs) => {
    const dist = Math.abs(delta);
    if (dist > snapLimit || gap < 1) return;
    if (!best || dist < best.dist) {
      best = { delta: allowSnap ? delta : 0, dist, gap: roundNum(gap, 0), segs };
    }
  };

  // Case 1: moving is BETWEEN A (left/above) and B (right/below)
  const leftCandidates = rowItems.filter((it) => it.max <= mMin + tol);
  const rightCandidates = rowItems.filter((it) => it.min >= mMax - tol);
  const left = leftCandidates.length ? leftCandidates[leftCandidates.length - 1] : null;
  const right = rightCandidates.length ? rightCandidates[0] : null;

  if (left && right && right.min > left.max + mSize + 2) {
    const targetGap = (right.min - left.max - mSize) / 2;
    const targetMin = left.max + targetGap;
    const delta = targetMin - mMin;
    const ovL = overlapSpan(left.crossMin, left.crossMax, mCrossMin, mCrossMax);
    const ovR = overlapSpan(right.crossMin, right.crossMax, mCrossMin, mCrossMax);
    const crossL = ovL ? ovL.mid : (mCrossMin + mCrossMax) / 2;
    const crossR = ovR ? ovR.mid : (mCrossMin + mCrossMax) / 2;
    consider(delta, targetGap, [
      { from: left.max, to: targetMin, crossPos: crossL },
      { from: targetMin + mSize, to: right.min, crossPos: crossR },
    ]);
  }

  // Case 2: moving is AFTER two consecutive shapes (A, B, moving)
  if (leftCandidates.length >= 2) {
    const b = leftCandidates[leftCandidates.length - 1];
    const a = leftCandidates[leftCandidates.length - 2];
    const gapAB = b.min - a.max;
    if (gapAB >= 1) {
      const targetMin = b.max + gapAB;
      const delta = targetMin - mMin;
      const ovAB = overlapSpan(a.crossMin, a.crossMax, b.crossMin, b.crossMax);
      const ovBM = overlapSpan(b.crossMin, b.crossMax, mCrossMin, mCrossMax);
      const crossAB = ovAB ? ovAB.mid : (b.crossMin + b.crossMax) / 2;
      const crossBM = ovBM ? ovBM.mid : (mCrossMin + mCrossMax) / 2;
      consider(delta, gapAB, [
        { from: a.max, to: b.min, crossPos: crossAB },
        { from: b.max, to: targetMin, crossPos: crossBM },
      ]);
    }
  }

  // Case 3: moving is BEFORE two consecutive shapes (moving, A, B)
  if (rightCandidates.length >= 2) {
    const a = rightCandidates[0];
    const b = rightCandidates[1];
    const gapAB = b.min - a.max;
    if (gapAB >= 1) {
      const targetMin = a.min - gapAB - mSize;
      const delta = targetMin - mMin;
      const ovMA = overlapSpan(mCrossMin, mCrossMax, a.crossMin, a.crossMax);
      const ovAB = overlapSpan(a.crossMin, a.crossMax, b.crossMin, b.crossMax);
      const crossMA = ovMA ? ovMA.mid : (mCrossMin + mCrossMax) / 2;
      const crossAB = ovAB ? ovAB.mid : (a.crossMin + a.crossMax) / 2;
      consider(delta, gapAB, [
        { from: targetMin + mSize, to: a.min, crossPos: crossMA },
        { from: a.max, to: b.min, crossPos: crossAB },
      ]);
    }
  }

  if (!best) return null;
  return {
    delta: best.delta,
    guide: {
      axis,
      gap: best.gap,
      segments: best.segs.map((seg) => ({
        from: roundNum(seg.from, 1),
        to: roundNum(seg.to, 1),
        crossPos: roundNum(seg.crossPos, 1),
      })),
    },
  };
}

export function computeSmartSnap({
  movingBounds,
  width,
  height,
  shapes = [],
  userGuides = [],
  excludeIds = [],
  tol = 8,
  enableUserGuides = true,
  enableShapes = true,
  enableCanvas = true,
  enableSpacing = true,
}) {
  const { xTargets, yTargets } = collectSnapTargets({
    width,
    height,
    shapes,
    userGuides,
    excludeIds,
    enableUserGuides,
    enableShapes,
    enableCanvas,
  });

  const mX = [movingBounds.x, movingBounds.x + movingBounds.w / 2, movingBounds.x + movingBounds.w];
  const mY = [movingBounds.y, movingBounds.y + movingBounds.h / 2, movingBounds.y + movingBounds.h];

  let bestX = null;
  for (const edge of mX) {
    for (const t of xTargets) {
      const diff = t.pos - edge;
      const ad = Math.abs(diff);
      if (ad > tol) continue;
      if (
        !bestX ||
        ad < bestX.dist - 0.5 ||
        (Math.abs(ad - bestX.dist) <= 0.5 && (t.priority || 0) > (bestX.priority || 0))
      ) {
        bestX = { diff, dist: ad, pos: t.pos, priority: t.priority || 0 };
      }
    }
  }

  let bestY = null;
  for (const edge of mY) {
    for (const t of yTargets) {
      const diff = t.pos - edge;
      const ad = Math.abs(diff);
      if (ad > tol) continue;
      if (
        !bestY ||
        ad < bestY.dist - 0.5 ||
        (Math.abs(ad - bestY.dist) <= 0.5 && (t.priority || 0) > (bestY.priority || 0))
      ) {
        bestY = { diff, dist: ad, pos: t.pos, priority: t.priority || 0 };
      }
    }
  }

  let dx = bestX ? bestX.diff : 0;
  let dy = bestY ? bestY.diff : 0;
  const guides = [];
  const spacingGuides = [];

  if (enableSpacing && enableShapes) {
    const exclude = new Set(excludeIds);
    const otherBounds = shapes
      .filter((s) => s && !s.hidden && !exclude.has(s.id))
      .map((s) => getShapeBounds(s));

    const movedXBounds = { ...movingBounds, x: movingBounds.x + dx, y: movingBounds.y + dy };
    const spX = findEqualSpacingOnAxis(movedXBounds, otherBounds, 'x', tol, !bestX);
    if (spX) {
      dx += spX.delta;
      spacingGuides.push(spX.guide);
    }

    const movedYBounds = { ...movingBounds, x: movingBounds.x + dx, y: movingBounds.y + dy };
    const spY = findEqualSpacingOnAxis(movedYBounds, otherBounds, 'y', tol, !bestY);
    if (spY) {
      dy += spY.delta;
      spacingGuides.push(spY.guide);
    }
  }

  const finalBounds = {
    x: movingBounds.x + dx,
    y: movingBounds.y + dy,
    w: movingBounds.w,
    h: movingBounds.h,
  };

  if (bestX) {
    guides.push(buildAlignedGuide('x', bestX.pos, xTargets, finalBounds.y, finalBounds.y + finalBounds.h));
  }
  if (bestY) {
    guides.push(buildAlignedGuide('y', bestY.pos, yTargets, finalBounds.x, finalBounds.x + finalBounds.w));
  }

  return { dx, dy, guides, spacingGuides };
}

export function snapPointToTargets({
  pt,
  width,
  height,
  shapes = [],
  userGuides = [],
  excludeIds = [],
  extraPoints = [],
  tol = 8,
  snapX = true,
  snapY = true,
  enableUserGuides = true,
  enableShapes = true,
  enableCanvas = true,
  canvasQuarters = false,
}) {
  const { xTargets, yTargets } = collectSnapTargets({
    width,
    height,
    shapes,
    userGuides,
    excludeIds,
    extraPoints,
    enableUserGuides,
    enableShapes,
    enableCanvas,
    canvasQuarters,
  });

  let bx = null;
  if (snapX) {
    for (const t of xTargets) {
      const ad = Math.abs(t.pos - pt.x);
      if (ad > tol) continue;
      if (
        !bx ||
        ad < bx.dist - 0.5 ||
        (Math.abs(ad - bx.dist) <= 0.5 && (t.priority || 0) > (bx.priority || 0))
      ) {
        bx = { dist: ad, pos: t.pos, priority: t.priority || 0 };
      }
    }
  }

  let by = null;
  if (snapY) {
    for (const t of yTargets) {
      const ad = Math.abs(t.pos - pt.y);
      if (ad > tol) continue;
      if (
        !by ||
        ad < by.dist - 0.5 ||
        (Math.abs(ad - by.dist) <= 0.5 && (t.priority || 0) > (by.priority || 0))
      ) {
        by = { dist: ad, pos: t.pos, priority: t.priority || 0 };
      }
    }
  }

  const rx = bx ? bx.pos : pt.x;
  const ry = by ? by.pos : pt.y;
  const guides = [];
  if (bx) guides.push(buildAlignedGuide('x', bx.pos, xTargets, ry, ry));
  if (by) guides.push(buildAlignedGuide('y', by.pos, yTargets, rx, rx));

  return { x: rx, y: ry, guides, snappedX: Boolean(bx), snappedY: Boolean(by) };
}
