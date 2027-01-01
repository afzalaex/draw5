let idCounter = 1;

export function nextShapeId(prefix = 's') {
  return `${prefix}-${idCounter++}`;
}

export function ensureUniqueShapeIds(...shapeLists) {
  const seen = new Set();
  for (const list of shapeLists) {
    if (!Array.isArray(list)) continue;
    for (const s of list) {
      if (!s || typeof s.id !== 'string') continue;
      const m = /^s-(\d+)$/.exec(s.id);
      if (m) {
        idCounter = Math.max(idCounter, Number(m[1]) + 1);
      }
    }
  }
  for (const list of shapeLists) {
    if (!Array.isArray(list)) continue;
    for (const s of list) {
      if (!s) continue;
      if (!s.id || seen.has(s.id)) {
        s.id = nextShapeId();
      }
      seen.add(s.id);
    }
  }
}

export function roundNum(value, decimals = 1) {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function gcdInt(a, b) {
  let x = Math.abs(Math.round(a));
  let y = Math.abs(Math.round(b));
  while (y !== 0) {
    const t = y;
    y = x % y;
    x = t;
  }
  return x || 1;
}

function findClosestDivisor(total, target, minDiv = 5) {
  const n = Math.max(1, Math.round(total));
  let best = null;
  let bestDiff = Infinity;
  const limit = Math.floor(Math.sqrt(n));
  const check = (d) => {
    if (d < minDiv) return;
    const diff = Math.abs(d - target);
    if (diff < bestDiff || (diff === bestDiff && (best === null || d < best))) {
      bestDiff = diff;
      best = d;
    }
  };
  for (let i = 1; i <= limit; i++) {
    if (n % i === 0) {
      check(i);
      check(n / i);
    }
  }
  return best;
}

export function resolveGridSpacing(rawStep, width, height) {
  const w = Math.max(1, Math.round(Number(width) || 800));
  const h = Math.max(1, Math.round(Number(height) || 600));
  const parsed = Number(rawStep);
  const raw = Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : 20;
  const minStep = 5;
  const target = Math.max(minStep, raw);
  const fmt = (n) => (Number.isInteger(n) ? String(n) : String(roundNum(n, 2)));

  if (raw < minStep) {
    const belowRes = resolveGridSpacing(minStep, w, h);
    return {
      ...belowRes,
      requested: raw,
      adjusted: true,
      warning: `${raw} px is below min ${minStep} px. Using ${belowRes.isSquare ? `${fmt(belowRes.stepX)} px` : `${fmt(belowRes.stepX)}×${fmt(belowRes.stepY)} px`} (${belowRes.cols}×${belowRes.rows}).`,
    };
  }

  if (target <= w && target <= h && w % target === 0 && h % target === 0) {
    return {
      requested: raw,
      stepX: target,
      stepY: target,
      cols: w / target,
      rows: h / target,
      adjusted: false,
      isSquare: true,
      warning: '',
    };
  }

  const maxDim = Math.max(w, h);
  const clampedTarget = Math.min(target, maxDim);
  const commonTol = Math.max(8, clampedTarget * 0.4);
  const g = gcdInt(w, h);
  const commonDiv = findClosestDivisor(g, clampedTarget, minStep);
  if (commonDiv !== null && Math.abs(commonDiv - clampedTarget) <= commonTol) {
    const cols = w / commonDiv;
    const rows = h / commonDiv;
    return {
      requested: raw,
      stepX: commonDiv,
      stepY: commonDiv,
      cols,
      rows,
      adjusted: true,
      isSquare: true,
      warning: `${raw} px doesn't divide ${w}×${h} evenly. Using ${fmt(commonDiv)} px (${cols}×${rows}).`,
    };
  }

  const pickAxis = (total) => {
    if (total % clampedTarget === 0 && clampedTarget <= total) {
      return { step: clampedTarget, count: total / clampedTarget };
    }
    const div = findClosestDivisor(total, Math.min(clampedTarget, total), minStep);
    if (div !== null && Math.abs(div - Math.min(clampedTarget, total)) <= Math.max(8, Math.min(clampedTarget, total) * 0.4)) {
      return { step: div, count: total / div };
    }
    const count = Math.max(1, Math.round(total / Math.min(clampedTarget, total)));
    return { step: roundNum(total / count, 2), count };
  };

  const ax = pickAxis(w);
  const ay = pickAxis(h);
  const isSquare = Math.abs(ax.step - ay.step) < 0.01;
  const usedLabel = isSquare ? `${fmt(ax.step)} px` : `${fmt(ax.step)}×${fmt(ay.step)} px`;
  return {
    requested: raw,
    stepX: ax.step,
    stepY: ay.step,
    cols: ax.count,
    rows: ay.count,
    adjusted: true,
    isSquare,
    warning: `${raw} px doesn't divide ${w}×${h} evenly. Using ${usedLabel} (${ax.count}×${ay.count}).`,
  };
}

export function getAdaptiveGridPresets(width, height, maxCount = 8) {
  const w = Math.max(1, Math.round(Number(width) || 800));
  const h = Math.max(1, Math.round(Number(height) || 600));
  const minDim = Math.min(w, h);
  const maxDim = Math.max(w, h);
  const g = gcdInt(w, h);
  const divisors = [];
  const limit = Math.floor(Math.sqrt(g));
  const pushIfValid = (d) => {
    if (d < 5) return;
    if (maxDim / d > 120 || minDim / d < 3) return;
    divisors.push(d);
  };
  for (let i = 1; i <= limit; i++) {
    if (g % i === 0) {
      pushIfValid(i);
      if (i !== g / i) pushIfValid(g / i);
    }
  }
  divisors.sort((a, b) => a - b);

  let chosen = [];
  if (divisors.length >= 4 && divisors.length <= maxCount) {
    chosen = divisors;
  } else if (divisors.length > maxCount) {
    const targets = [60, 30, 24, 20, 15, 12, 10, 6, 4];
    const picked = new Set();
    for (const cells of targets) {
      const ideal = minDim / cells;
      let best = null;
      let bestScore = Infinity;
      for (const d of divisors) {
        const dist = Math.abs(Math.log(d / ideal));
        // Slight preference for round multiples of 10 or 5
        const bonus = d % 10 === 0 ? -0.14 : d % 5 === 0 ? -0.07 : 0;
        const score = dist + bonus;
        if (score < bestScore) {
          bestScore = score;
          best = d;
        }
      }
      if (best !== null) picked.add(best);
    }
    chosen = Array.from(picked).sort((a, b) => a - b);
    if (chosen.length > maxCount) {
      const step = (chosen.length - 1) / (maxCount - 1);
      const trimmed = [];
      for (let i = 0; i < maxCount; i++) {
        trimmed.push(chosen[Math.round(i * step)]);
      }
      chosen = Array.from(new Set(trimmed)).sort((a, b) => a - b);
    }
  } else {
    const set = new Set(divisors);
    for (const cells of [40, 24, 20, 16, 12, 10, 8, 6]) {
      const val = Math.max(5, Math.round(minDim / cells));
      if (val < minDim) set.add(val);
    }
    chosen = Array.from(set).sort((a, b) => a - b).slice(0, maxCount);
  }

  return chosen.map((step) => ({
    step,
    cols: w % step === 0 ? w / step : roundNum(w / step, 1),
    rows: h % step === 0 ? h / step : roundNum(h / step, 1),
    exact: w % step === 0 && h % step === 0,
  }));
}

export function clampByte(value) {
  return Math.max(0, Math.min(255, Math.round(Number(value) || 0)));
}

export function normalizeColor(color) {
  if (color === null || color === undefined) return null;
  if (Array.isArray(color)) {
    if (color.length === 1) {
      const g = clampByte(color[0]);
      return [g, g, g];
    }
    if (color.length === 2) {
      const g = clampByte(color[0]);
      return [g, g, g, clampByte(color[1])];
    }
    if (color.length === 3) {
      return [clampByte(color[0]), clampByte(color[1]), clampByte(color[2])];
    }
    if (color.length >= 4) {
      const a = clampByte(color[3]);
      const rgb = [clampByte(color[0]), clampByte(color[1]), clampByte(color[2])];
      return a < 255 ? [...rgb, a] : rgb;
    }
  }
  return null;
}

export function getColorAlphaPercent(color) {
  const norm = normalizeColor(color);
  if (!norm) return 100;
  if (norm.length === 4) return Math.round((norm[3] / 255) * 100);
  return 100;
}

export function withColorAlphaPercent(color, percent) {
  const norm = normalizeColor(color);
  if (!norm) return null;
  const alphaByte = clampByte((Math.max(0, Math.min(100, Number(percent))) / 100) * 255);
  return alphaByte < 255 ? [norm[0], norm[1], norm[2], alphaByte] : [norm[0], norm[1], norm[2]];
}

export function rgbToHex(color, fallback = '#000000') {
  const norm = normalizeColor(color);
  if (!norm) return fallback;
  const toHex = (n) => clampByte(n).toString(16).padStart(2, '0');
  return `#${toHex(norm[0])}${toHex(norm[1])}${toHex(norm[2])}`;
}

export function hexToRgb(hex) {
  if (typeof hex !== 'string') return null;
  const cleaned = hex.trim().replace(/^#/, '');
  if (cleaned.length === 3) {
    const r = parseInt(cleaned[0] + cleaned[0], 16);
    const g = parseInt(cleaned[1] + cleaned[1], 16);
    const b = parseInt(cleaned[2] + cleaned[2], 16);
    return Number.isNaN(r + g + b) ? null : [r, g, b];
  }
  if (cleaned.length === 6) {
    const r = parseInt(cleaned.slice(0, 2), 16);
    const g = parseInt(cleaned.slice(2, 4), 16);
    const b = parseInt(cleaned.slice(4, 6), 16);
    return Number.isNaN(r + g + b) ? null : [r, g, b];
  }
  return null;
}

export function formatCssColor(color) {
  const norm = normalizeColor(color);
  if (!norm) return 'none';
  if (norm.length === 4) {
    const alpha = roundNum(norm[3] / 255, 2);
    return `rgba(${norm[0]}, ${norm[1]}, ${norm[2]}, ${alpha})`;
  }
  return `rgb(${norm[0]}, ${norm[1]}, ${norm[2]})`;
}

export function formatP5ColorArgs(color) {
  const norm = normalizeColor(color);
  if (!norm) return '255';
  const [r, g, b, a] = norm;
  if (r === g && g === b) {
    return a !== undefined ? `${r}, ${a}` : `${r}`;
  }
  return a !== undefined ? `${r}, ${g}, ${b}, ${a}` : `${r}, ${g}, ${b}`;
}

export function getGradientStops(g) {
  if (!g) return [];
  if (Array.isArray(g.stops) && g.stops.length >= 2) {
    return g.stops
      .map((s) => ({ pos: Math.max(0, Math.min(1, Number(s.pos) || 0)), color: s.color || '#ffffff' }))
      .sort((a, b) => a.pos - b.pos);
  }
  return [
    { pos: 0, color: g.from || '#e0475b' },
    { pos: 1, color: g.to || '#4da6ff' },
  ];
}

export function formatCssGradient(g, overrideAngle) {
  const stops = getGradientStops(g);
  if (stops.length < 2) return '#e0475b';
  const stopStr = stops.map((s) => `${s.color} ${Math.round(s.pos * 100)}%`).join(', ');
  if (g.type === 'radial') return `radial-gradient(circle, ${stopStr})`;
  const ang = overrideAngle != null ? overrideAngle : Number(g.angle) || 0;
  return `linear-gradient(${roundNum(ang + 90, 0)}deg, ${stopStr})`;
}

export const BEZIER_CIRCLE_K = (4 * (Math.SQRT2 - 1)) / 3;

function cloneHandleEntry(h) {
  if (!h || (!h.in && !h.out)) return null;
  return {
    in: h.in ? [h.in[0], h.in[1]] : null,
    out: h.out ? [h.out[0], h.out[1]] : null,
  };
}

export function cloneHandleList(list) {
  if (!Array.isArray(list)) return undefined;
  return list.map(cloneHandleEntry);
}

export function hasBezierHandles(handles) {
  if (!Array.isArray(handles)) return false;
  for (const h of handles) {
    if (h && (h.in || h.out)) return true;
  }
  return false;
}

export function pathHasCurves(shape) {
  if (!shape || shape.type !== 'path') return false;
  if (hasBezierHandles(shape.handles)) return true;
  if (Array.isArray(shape.contourHandles)) {
    for (const ch of shape.contourHandles) {
      if (hasBezierHandles(ch)) return true;
    }
  }
  return false;
}

export function cleanHandlesList(list, expectedLen) {
  if (!Array.isArray(list) || !hasBezierHandles(list)) return undefined;
  const out = [];
  for (let i = 0; i < expectedLen; i++) {
    out.push(cloneHandleEntry(list[i]));
  }
  return hasBezierHandles(out) ? out : undefined;
}

export function cleanContourHandles(contourHandles, contours) {
  if (!Array.isArray(contourHandles) || !Array.isArray(contours)) return undefined;
  const out = contours.map((c, i) => cleanHandlesList(contourHandles[i], c.length) || null);
  return out.some(Boolean) ? out : undefined;
}

function translateHandleList(list, rx, ry) {
  if (!Array.isArray(list)) return undefined;
  return list.map((h) => {
    if (!h || (!h.in && !h.out)) return null;
    return {
      in: h.in ? [roundNum(h.in[0] + rx), roundNum(h.in[1] + ry)] : null,
      out: h.out ? [roundNum(h.out[0] + rx), roundNum(h.out[1] + ry)] : null,
    };
  });
}

function rotateHandleList(list, px, py, delta) {
  if (!Array.isArray(list)) return undefined;
  return list.map((h) => {
    if (!h || (!h.in && !h.out)) return null;
    const rotPt = (pt) => {
      const [nx, ny] = rotatePoint(pt[0], pt[1], px, py, delta);
      return [roundNum(nx, 1), roundNum(ny, 1)];
    };
    return {
      in: h.in ? rotPt(h.in) : null,
      out: h.out ? rotPt(h.out) : null,
    };
  });
}

function scaleHandleList(list, px, py, sx, sy) {
  if (!Array.isArray(list)) return undefined;
  return list.map((h) => {
    if (!h || (!h.in && !h.out)) return null;
    const sclPt = (pt) => [roundNum(px + (pt[0] - px) * sx, 1), roundNum(py + (pt[1] - py) * sy, 1)];
    return {
      in: h.in ? sclPt(h.in) : null,
      out: h.out ? sclPt(h.out) : null,
    };
  });
}

export function sampleCubicBezier(p0, c1, c2, p3, steps = 16) {
  const out = [];
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const u = 1 - t;
    const uu = u * u;
    const tt = t * t;
    const uuu = uu * u;
    const ttt = tt * t;
    out.push([
      uuu * p0[0] + 3 * uu * t * c1[0] + 3 * u * tt * c2[0] + ttt * p3[0],
      uuu * p0[1] + 3 * uu * t * c1[1] + 3 * u * tt * c2[1] + ttt * p3[1],
    ]);
  }
  return out;
}

export function splitCubicBezier(p0, c1, c2, p3, t = 0.5) {
  const lerp = (a, b) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
  const p01 = lerp(p0, c1);
  const p12 = lerp(c1, c2);
  const p23 = lerp(c2, p3);
  const p012 = lerp(p01, p12);
  const p123 = lerp(p12, p23);
  const mid = lerp(p012, p123);
  return {
    leftOut: [roundNum(p01[0], 1), roundNum(p01[1], 1)],
    midIn: [roundNum(p012[0], 1), roundNum(p012[1], 1)],
    mid: [roundNum(mid[0], 1), roundNum(mid[1], 1)],
    midOut: [roundNum(p123[0], 1), roundNum(p123[1], 1)],
    rightIn: [roundNum(p23[0], 1), roundNum(p23[1], 1)],
  };
}

export function flattenPathContour(points, handles = null, closed = true, steps = 16) {
  if (!points || points.length === 0) return [];
  if (!hasBezierHandles(handles) || points.length < 2) return points.map(([x, y]) => [x, y]);
  const out = [[points[0][0], points[0][1]]];
  const segCount = closed ? points.length : points.length - 1;
  for (let i = 0; i < segCount; i++) {
    const nextIdx = (i + 1) % points.length;
    const p0 = points[i];
    const p3 = points[nextIdx];
    const h0 = handles[i];
    const h1 = handles[nextIdx];
    if (h0?.out || h1?.in) {
      const c1 = h0?.out || p0;
      const c2 = h1?.in || p3;
      const sampled = sampleCubicBezier(p0, c1, c2, p3, steps);
      if (closed && i === segCount - 1) {
        sampled.pop();
      }
      for (const pt of sampled) out.push(pt);
    } else if (!(closed && i === segCount - 1)) {
      out.push([p3[0], p3[1]]);
    }
  }
  return out;
}

export function ellipseOrCircleToBezierPath(shape) {
  if (!shape || (shape.type !== 'circle' && shape.type !== 'ellipse')) return shape;
  const cx = Number(shape.x) || 0;
  const cy = Number(shape.y) || 0;
  const rx = shape.type === 'circle' ? Math.max(1, (Number(shape.d) || 2) / 2) : Math.max(1, (Number(shape.w) || 2) / 2);
  const ry = shape.type === 'circle' ? rx : Math.max(1, (Number(shape.h) || 2) / 2);
  const rot = Number(shape.rotation) || 0;
  const kx = rx * BEZIER_CIRCLE_K;
  const ky = ry * BEZIER_CIRCLE_K;

  const xf = (x, y) => {
    const [wx, wy] = rot ? rotatePoint(x, y, cx, cy, rot) : [x, y];
    return [roundNum(wx, 1), roundNum(wy, 1)];
  };

  const points = [
    xf(cx, cy - ry),
    xf(cx + rx, cy),
    xf(cx, cy + ry),
    xf(cx - rx, cy),
  ];
  const handles = [
    { in: xf(cx - kx, cy - ry), out: xf(cx + kx, cy - ry) },
    { in: xf(cx + rx, cy - ky), out: xf(cx + rx, cy + ky) },
    { in: xf(cx + kx, cy + ry), out: xf(cx - kx, cy + ry) },
    { in: xf(cx - rx, cy + ky), out: xf(cx - rx, cy - ky) },
  ];

  const out = {
    ...cloneShape(shape),
    type: 'path',
    points,
    handles,
    closed: true,
  };
  delete out.x;
  delete out.y;
  delete out.d;
  delete out.w;
  delete out.h;
  delete out.rotation;
  return out;
}

export function computeSmoothHandleForVertex(points, closed, index) {
  const n = points?.length || 0;
  if (n < 2 || index < 0 || index >= n) return null;
  const curr = points[index];
  const hasPrev = closed || index > 0;
  const hasNext = closed || index < n - 1;
  const prev = hasPrev ? points[(index - 1 + n) % n] : null;
  const next = hasNext ? points[(index + 1) % n] : null;
  const ratio = n <= 4 ? 0.3905 : 1 / 3;

  if (prev && next) {
    let tx = next[0] - prev[0];
    let ty = next[1] - prev[1];
    let tLen = Math.hypot(tx, ty);
    if (tLen < 1e-4) {
      tx = next[0] - curr[0];
      ty = next[1] - curr[1];
      tLen = Math.hypot(tx, ty);
    }
    if (tLen < 1e-4) return null;
    const ux = tx / tLen;
    const uy = ty / tLen;
    const dPrev = Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    const dNext = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
    const inLen = dPrev * ratio;
    const outLen = dNext * ratio;
    return {
      in: inLen > 0.5 ? [roundNum(curr[0] - ux * inLen, 1), roundNum(curr[1] - uy * inLen, 1)] : null,
      out: outLen > 0.5 ? [roundNum(curr[0] + ux * outLen, 1), roundNum(curr[1] + uy * outLen, 1)] : null,
    };
  }
  if (next) {
    const dNext = Math.hypot(next[0] - curr[0], next[1] - curr[1]);
    if (dNext < 1.5) return null;
    const ux = (next[0] - curr[0]) / dNext;
    const uy = (next[1] - curr[1]) / dNext;
    return {
      in: null,
      out: [roundNum(curr[0] + ux * dNext * ratio, 1), roundNum(curr[1] + uy * dNext * ratio, 1)],
    };
  }
  if (prev) {
    const dPrev = Math.hypot(curr[0] - prev[0], curr[1] - prev[1]);
    if (dPrev < 1.5) return null;
    const ux = (prev[0] - curr[0]) / dPrev;
    const uy = (prev[1] - curr[1]) / dPrev;
    return {
      in: [roundNum(curr[0] + ux * dPrev * ratio, 1), roundNum(curr[1] + uy * dPrev * ratio, 1)],
      out: null,
    };
  }
  return null;
}

export function smoothPathShape(shape, contourIndex = -1, targetIndex = -1) {
  if (!shape || shape.type !== 'path') return shape;
  const out = cloneShape(shape);
  const smoothRing = (pts, existingHandles, closed, vIdx) => {
    const next = pts.map((_, i) => cloneHandleEntry(existingHandles?.[i]));
    if (vIdx >= 0) {
      next[vIdx] = computeSmoothHandleForVertex(pts, closed, vIdx);
    } else {
      for (let i = 0; i < pts.length; i++) {
        next[i] = computeSmoothHandleForVertex(pts, closed, i);
      }
    }
    return cleanHandlesList(next, pts.length);
  };

  if (targetIndex >= 0) {
    if (contourIndex >= 0 && out.contours?.[contourIndex]) {
      const ch = out.contourHandles ? out.contourHandles.slice() : out.contours.map(() => null);
      ch[contourIndex] = smoothRing(out.contours[contourIndex], ch[contourIndex], true, targetIndex) || null;
      const cleaned = cleanContourHandles(ch, out.contours);
      if (cleaned) out.contourHandles = cleaned;
      else delete out.contourHandles;
    } else {
      const nextH = smoothRing(out.points || [], out.handles, Boolean(out.closed), targetIndex);
      if (nextH) out.handles = nextH;
      else delete out.handles;
    }
    return out;
  }

  const nextOuter = smoothRing(out.points || [], out.handles, Boolean(out.closed), -1);
  if (nextOuter) out.handles = nextOuter;
  else delete out.handles;

  if (out.contours?.length) {
    const ch = out.contours.map((c, ci) => smoothRing(c, out.contourHandles?.[ci], true, -1) || null);
    const cleaned = cleanContourHandles(ch, out.contours);
    if (cleaned) out.contourHandles = cleaned;
    else delete out.contourHandles;
  }
  return out;
}

export function cornerPathShape(shape, contourIndex = -1, targetIndex = -1) {
  if (!shape || shape.type !== 'path') return shape;
  const out = cloneShape(shape);
  if (targetIndex >= 0) {
    if (contourIndex >= 0 && out.contours?.[contourIndex]) {
      if (out.contourHandles?.[contourIndex]) {
        const next = cloneHandleList(out.contourHandles[contourIndex]);
        if (targetIndex < next.length) next[targetIndex] = null;
        out.contourHandles[contourIndex] = cleanHandlesList(next, out.contours[contourIndex].length) || null;
        const cleaned = cleanContourHandles(out.contourHandles, out.contours);
        if (cleaned) out.contourHandles = cleaned;
        else delete out.contourHandles;
      }
    } else if (out.handles) {
      const next = cloneHandleList(out.handles);
      if (targetIndex < next.length) next[targetIndex] = null;
      const cleaned = cleanHandlesList(next, (out.points || []).length);
      if (cleaned) out.handles = cleaned;
      else delete out.handles;
    }
    return out;
  }
  delete out.handles;
  delete out.contourHandles;
  return out;
}

export function cloneShape(shape) {
  return {
    ...shape,
    fill: shape.fill ? [...shape.fill] : null,
    stroke: shape.stroke ? [...shape.stroke] : null,
    gradient: shape.gradient
      ? {
          ...shape.gradient,
          stops: shape.gradient.stops ? shape.gradient.stops.map((st) => ({ ...st })) : undefined,
        }
      : undefined,
    points: shape.points ? shape.points.map(([x, y]) => [x, y]) : undefined,
    handles: cloneHandleList(shape.handles),
    contours: shape.contours ? shape.contours.map((c) => c.map(([x, y]) => [x, y])) : undefined,
    contourHandles: shape.contourHandles
      ? shape.contourHandles.map((ch) => (ch ? cloneHandleList(ch) : null))
      : undefined,
  };
}

export function cloneModel(model) {
  return {
    width: model.width,
    height: model.height,
    background: model.background ? [...model.background] : [0, 0, 0],
    shapes: model.shapes.map(cloneShape),
  };
}

export function createEmptyModel(width = 1000, height = 1000) {
  return {
    width,
    height,
    background: [0, 0, 0],
    shapes: [],
  };
}

export function createStarterModel() {
  // Static 4×4 subdivided grid snapshot (SIZE=1000, ART=500, OFFSET=250, CELL=125)
  // Colors sampled from rgb(155..255) on pure black background.
  const rects = [
    // Row 0: [2, 1, 1]
    [250, 250, 250, 125, [242, 184, 194]],
    [500, 250, 125, 125, [178, 224, 240]],
    [625, 250, 125, 125, [246, 232, 168]],
    // Row 1: [1, 2, 1]
    [250, 375, 125, 125, [188, 236, 204]],
    [375, 375, 250, 125, [232, 230, 248]],
    [625, 375, 125, 125, [248, 192, 164]],
    // Row 2: [1, 1, 2]
    [250, 500, 125, 125, [220, 196, 244]],
    [375, 500, 125, 125, [250, 214, 174]],
    [500, 500, 250, 125, [168, 218, 212]],
    // Row 3: [2, 1, 1]
    [250, 625, 250, 125, [196, 212, 248]],
    [500, 625, 125, 125, [244, 176, 200]],
    [625, 625, 125, 125, [226, 240, 184]],
  ];

  return {
    width: 1000,
    height: 1000,
    background: [0, 0, 0],
    shapes: rects.map(([x, y, w, h, fill]) => ({
      id: nextShapeId(),
      type: 'rect',
      x,
      y,
      w,
      h,
      fill,
      stroke: null,
      strokeWeight: 1,
    })),
  };
}

export function getShapeLabel(shape) {
  switch (shape.type) {
    case 'circle':
      return 'Circle';
    case 'ellipse':
      return 'Ellipse';
    case 'rect':
      return 'Rect';
    case 'line':
      return 'Line';
    case 'path':
      return shape.closed ? 'Polygon' : 'Path';
    case 'text': {
      const preview = String(shape.text || '').replace(/\s+/g, ' ').trim();
      return preview ? `T "${preview.slice(0, 12)}"` : 'Text';
    }
    default:
      return 'Shape';
  }
}

function perpendicularDistance(pt, lineStart, lineEnd) {
  const dx = lineEnd[0] - lineStart[0];
  const dy = lineEnd[1] - lineStart[1];
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(pt[0] - lineStart[0], pt[1] - lineStart[1]);
  const num = Math.abs(dy * pt[0] - dx * pt[1] + lineEnd[0] * lineStart[1] - lineEnd[1] * lineStart[0]);
  return num / Math.sqrt(lenSq);
}

export function simplifyPoints(points, epsilon = 2.4) {
  if (points.length <= 2) return points.map(([x, y]) => [roundNum(x, 0), roundNum(y, 0)]);

  let maxDist = 0;
  let index = 0;
  const end = points.length - 1;
  for (let i = 1; i < end; i++) {
    const d = perpendicularDistance(points[i], points[0], points[end]);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyPoints(points.slice(0, index + 1), epsilon);
    const right = simplifyPoints(points.slice(index), epsilon);
    return left.slice(0, -1).concat(right);
  }
  return [
    [roundNum(points[0][0], 0), roundNum(points[0][1], 0)],
    [roundNum(points[end][0], 0), roundNum(points[end][1], 0)],
  ];
}

export function normalizeAngle(deg) {
  let a = (Number(deg) || 0) % 360;
  if (a > 180) a -= 360;
  if (a <= -180) a += 360;
  return Object.is(a, -0) ? 0 : roundNum(a, 1);
}

export function rotatePoint(px, py, cx, cy, angleDeg) {
  const rad = (angleDeg * Math.PI) / 180;
  const c = Math.cos(rad);
  const s = Math.sin(rad);
  const dx = px - cx;
  const dy = py - cy;
  return [cx + dx * c - dy * s, cy + dx * s + dy * c];
}

export function getRotatedRectCorners(shape) {
  const cx = shape.x + shape.w / 2;
  const cy = shape.y + shape.h / 2;
  const rot = Number(shape.rotation) || 0;
  const raw = [
    [shape.x, shape.y],
    [shape.x + shape.w, shape.y],
    [shape.x + shape.w, shape.y + shape.h],
    [shape.x, shape.y + shape.h],
  ];
  if (!rot) return raw;
  return raw.map(([px, py]) => rotatePoint(px, py, cx, cy, rot));
}

let measureCtx = null;
function getMeasureCtx() {
  if (measureCtx) return measureCtx;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  measureCtx = c.getContext('2d');
  return measureCtx;
}

export function getTextLocalBox(shape) {
  const text = String(shape.text ?? 'TEXT');
  const lines = text.split('\n');
  const fontSize = Math.max(8, Number(shape.fontSize) || 64);
  const fontWeight = Number(shape.fontWeight) >= 600 || shape.fontWeight === 'bold' ? 700 : 400;
  const family = shape.fontFamily || 'Inter';
  const letterSpacing = Number(shape.letterSpacing) || 0;
  const lineHeight = Math.max(0.7, Number(shape.lineHeight) || 1.15);
  const align = shape.align || 'left';
  const lh = fontSize * lineHeight;

  const ctx = getMeasureCtx();
  let maxW = 0;
  let inkTop = 0;
  let inkBottom = Math.max(fontSize * 0.9, lines.length * lh);

  if (ctx) {
    ctx.font = `${fontWeight} ${fontSize}px "${family}", sans-serif`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    const hasNativeSpacing = 'letterSpacing' in ctx;
    if (hasNativeSpacing) ctx.letterSpacing = `${letterSpacing}px`;

    let gotFirstMetrics = false;
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      const probe = line.length > 0 ? line : ' ';
      const m = ctx.measureText(probe);
      const manualExtra = hasNativeSpacing ? 0 : letterSpacing * Math.max(0, probe.length - 1);
      const leftPad = line.length > 0 && Number.isFinite(m.actualBoundingBoxLeft) ? Math.max(0, m.actualBoundingBoxLeft) : 0;
      const rightEdge =
        line.length > 0 && Number.isFinite(m.actualBoundingBoxRight)
          ? Math.max(m.width, leftPad + m.actualBoundingBoxRight)
          : m.width;
      maxW = Math.max(maxW, (line.length > 0 ? rightEdge : fontSize * 0.35) + manualExtra);

      if (line.length > 0 && Number.isFinite(m.actualBoundingBoxAscent) && Number.isFinite(m.actualBoundingBoxDescent)) {
        if (!gotFirstMetrics) {
          inkTop = i * lh - m.actualBoundingBoxAscent;
          gotFirstMetrics = true;
        }
        inkBottom = i * lh + m.actualBoundingBoxDescent;
      } else if (!gotFirstMetrics && i === lines.length - 1) {
        inkTop = 0;
        inkBottom = Math.max(fontSize * 0.9, lines.length * lh);
      }
    }
    if (hasNativeSpacing) ctx.letterSpacing = '0px';
  } else {
    for (const line of lines) {
      const est = Math.max(1, (line || '').length) * fontSize * 0.58 + letterSpacing * Math.max(0, (line || '').length - 1);
      maxW = Math.max(maxW, est);
    }
  }

  const w = Math.max(12, roundNum(maxW, 1));
  const rawH = inkBottom - inkTop;
  const h = Math.max(fontSize * 0.5, roundNum(Number.isFinite(rawH) && rawH > 0 ? rawH : lines.length * lh, 1));
  const x = align === 'center' ? shape.x - w / 2 : align === 'right' ? shape.x - w : shape.x;
  const y = roundNum(shape.y + inkTop, 1);
  return { x, y, w, h, cx: x + w / 2, cy: y + h / 2, lines, lh, inkTop, inkBottom };
}

export function getShapeCenter(shape) {
  switch (shape.type) {
    case 'circle':
    case 'ellipse':
      return { x: shape.x, y: shape.y };
    case 'rect':
      return { x: shape.x + shape.w / 2, y: shape.y + shape.h / 2 };
    case 'line':
      return { x: (shape.x1 + shape.x2) / 2, y: (shape.y1 + shape.y2) / 2 };
    case 'text': {
      const b = getTextLocalBox(shape);
      return { x: b.cx, y: b.cy };
    }
    case 'path': {
      const b = getShapeBounds(shape);
      return { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    }
    default:
      return { x: 0, y: 0 };
  }
}

export function getShapeBounds(shape) {
  switch (shape.type) {
    case 'circle': {
      const r = shape.d / 2;
      return { x: shape.x - r, y: shape.y - r, w: shape.d, h: shape.d };
    }
    case 'ellipse': {
      const rot = Number(shape.rotation) || 0;
      const rx = shape.w / 2;
      const ry = shape.h / 2;
      if (!rot) {
        return { x: shape.x - rx, y: shape.y - ry, w: shape.w, h: shape.h };
      }
      const rad = (rot * Math.PI) / 180;
      const c = Math.cos(rad);
      const s = Math.sin(rad);
      const hw = Math.hypot(rx * c, ry * s);
      const hh = Math.hypot(rx * s, ry * c);
      return { x: shape.x - hw, y: shape.y - hh, w: hw * 2, h: hh * 2 };
    }
    case 'rect': {
      const rot = Number(shape.rotation) || 0;
      if (!rot) {
        return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
      }
      const corners = getRotatedRectCorners(shape);
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [cx, cy] of corners) {
        if (cx < minX) minX = cx;
        if (cy < minY) minY = cy;
        if (cx > maxX) maxX = cx;
        if (cy > maxY) maxY = cy;
      }
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
    case 'line': {
      const minX = Math.min(shape.x1, shape.x2);
      const minY = Math.min(shape.y1, shape.y2);
      const maxX = Math.max(shape.x1, shape.x2);
      const maxY = Math.max(shape.y1, shape.y2);
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
    case 'path': {
      if (!shape.points || shape.points.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const outerPts = hasBezierHandles(shape.handles)
        ? flattenPathContour(shape.points, shape.handles, Boolean(shape.closed), 16)
        : shape.points;
      for (const [px, py] of outerPts) {
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
      }
      if (shape.contours) {
        for (let ci = 0; ci < shape.contours.length; ci++) {
          const c = shape.contours[ci];
          const ch = shape.contourHandles?.[ci];
          const flatC = hasBezierHandles(ch) ? flattenPathContour(c, ch, true, 16) : c;
          for (const [px, py] of flatC) {
            if (px < minX) minX = px;
            if (py < minY) minY = py;
            if (px > maxX) maxX = px;
            if (py > maxY) maxY = py;
          }
        }
      }
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
    case 'text': {
      const lb = getTextLocalBox(shape);
      const rot = Number(shape.rotation) || 0;
      if (!rot) return { x: lb.x, y: lb.y, w: lb.w, h: lb.h };
      const corners = [
        [lb.x, lb.y],
        [lb.x + lb.w, lb.y],
        [lb.x + lb.w, lb.y + lb.h],
        [lb.x, lb.y + lb.h],
      ].map(([px, py]) => rotatePoint(px, py, lb.cx, lb.cy, rot));
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      for (const [cx, cy] of corners) {
        if (cx < minX) minX = cx;
        if (cy < minY) minY = cy;
        if (cx > maxX) maxX = cx;
        if (cy > maxY) maxY = cy;
      }
      return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
    }
    default:
      return { x: 0, y: 0, w: 0, h: 0 };
  }
}

export function getCombinedBounds(shapes) {
  if (!shapes || shapes.length === 0) return { x: 0, y: 0, w: 0, h: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of shapes) {
    const b = getShapeBounds(s);
    if (b.x < minX) minX = b.x;
    if (b.y < minY) minY = b.y;
    if (b.x + b.w > maxX) maxX = b.x + b.w;
    if (b.y + b.h > maxY) maxY = b.y + b.h;
  }
  return { x: minX, y: minY, w: maxX - minX, h: maxY - minY };
}

export function boundsIntersect(a, b) {
  return a.x <= b.x + b.w && a.x + a.w >= b.x && a.y <= b.y + b.h && a.y + a.h >= b.y;
}

export function translateShape(shape, dx, dy) {
  const rx = roundNum(dx, 0);
  const ry = roundNum(dy, 0);
  switch (shape.type) {
    case 'circle':
    case 'ellipse':
    case 'rect':
    case 'text':
      return { ...shape, x: roundNum(shape.x + rx), y: roundNum(shape.y + ry) };
    case 'line':
      return {
        ...shape,
        x1: roundNum(shape.x1 + rx),
        y1: roundNum(shape.y1 + ry),
        x2: roundNum(shape.x2 + rx),
        y2: roundNum(shape.y2 + ry),
      };
    case 'path':
      return {
        ...shape,
        points: shape.points.map(([px, py]) => [roundNum(px + rx), roundNum(py + ry)]),
        handles: translateHandleList(shape.handles, rx, ry),
        contours: shape.contours
          ? shape.contours.map((c) => c.map(([px, py]) => [roundNum(px + rx), roundNum(py + ry)]))
          : undefined,
        contourHandles: shape.contourHandles
          ? shape.contourHandles.map((ch) => (ch ? translateHandleList(ch, rx, ry) : null))
          : undefined,
      };
    default:
      return shape;
  }
}

export function rotateShape(shape, angleDeg, pivotX, pivotY) {
  const delta = Number(angleDeg) || 0;
  if (!delta) return shape;
  const ctr = getShapeCenter(shape);
  const px = pivotX !== undefined ? pivotX : ctr.x;
  const py = pivotY !== undefined ? pivotY : ctr.y;

  switch (shape.type) {
    case 'circle': {
      const [nx, ny] = rotatePoint(shape.x, shape.y, px, py, delta);
      const nextRot = normalizeAngle((Number(shape.rotation) || 0) + delta);
      const out = { ...shape, x: roundNum(nx, 1), y: roundNum(ny, 1) };
      if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
      else delete out.rotation;
      return out;
    }
    case 'ellipse': {
      const [nx, ny] = rotatePoint(shape.x, shape.y, px, py, delta);
      const nextRot = normalizeAngle((Number(shape.rotation) || 0) + delta);
      const out = { ...shape, x: roundNum(nx, 1), y: roundNum(ny, 1) };
      if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
      else delete out.rotation;
      return out;
    }
    case 'rect': {
      const [ncx, ncy] = rotatePoint(ctr.x, ctr.y, px, py, delta);
      const nextRot = normalizeAngle((Number(shape.rotation) || 0) + delta);
      const out = {
        ...shape,
        x: roundNum(ncx - shape.w / 2, 1),
        y: roundNum(ncy - shape.h / 2, 1),
      };
      if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
      else delete out.rotation;
      return out;
    }
    case 'line': {
      const [nx1, ny1] = rotatePoint(shape.x1, shape.y1, px, py, delta);
      const [nx2, ny2] = rotatePoint(shape.x2, shape.y2, px, py, delta);
      const nextRot = normalizeAngle((Number(shape.rotation) || 0) + delta);
      const out = {
        ...shape,
        x1: roundNum(nx1, 1),
        y1: roundNum(ny1, 1),
        x2: roundNum(nx2, 1),
        y2: roundNum(ny2, 1),
      };
      if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
      else delete out.rotation;
      return out;
    }
    case 'path': {
      const nextRot = normalizeAngle((Number(shape.rotation) || 0) + delta);
      const out = {
        ...shape,
        points: (shape.points || []).map(([vx, vy]) => {
          const [nx, ny] = rotatePoint(vx, vy, px, py, delta);
          return [roundNum(nx, 1), roundNum(ny, 1)];
        }),
        handles: rotateHandleList(shape.handles, px, py, delta),
        contours: shape.contours
          ? shape.contours.map((c) =>
              c.map(([vx, vy]) => {
                const [nx, ny] = rotatePoint(vx, vy, px, py, delta);
                return [roundNum(nx, 1), roundNum(ny, 1)];
              })
            )
          : undefined,
        contourHandles: shape.contourHandles
          ? shape.contourHandles.map((ch) => (ch ? rotateHandleList(ch, px, py, delta) : null))
          : undefined,
      };
      if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
      else delete out.rotation;
      return out;
    }
    case 'text': {
      const [ncx, ncy] = rotatePoint(ctr.x, ctr.y, px, py, delta);
      const nextRot = normalizeAngle((Number(shape.rotation) || 0) + delta);
      const out = {
        ...shape,
        x: roundNum(shape.x + (ncx - ctr.x), 1),
        y: roundNum(shape.y + (ncy - ctr.y), 1),
      };
      if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
      else delete out.rotation;
      return out;
    }
    default:
      return shape;
  }
}

export function scaleShape(shape, sx, sy, pivotX, pivotY) {
  const ctr = getShapeCenter(shape);
  const px = pivotX !== undefined ? pivotX : ctr.x;
  const py = pivotY !== undefined ? pivotY : ctr.y;
  const absX = Math.abs(sx);
  const absY = Math.abs(sy);
  const flipped = sx * sy < 0;

  switch (shape.type) {
    case 'circle': {
      const nx = px + (shape.x - px) * sx;
      const ny = py + (shape.y - py) * sy;
      const nd = Math.max(2, shape.d * ((absX + absY) / 2));
      return { ...shape, x: roundNum(nx, 1), y: roundNum(ny, 1), d: roundNum(nd, 1) };
    }
    case 'ellipse': {
      const nx = px + (shape.x - px) * sx;
      const ny = py + (shape.y - py) * sy;
      const nw = Math.max(2, shape.w * absX);
      const nh = Math.max(2, shape.h * absY);
      const out = { ...shape, x: roundNum(nx, 1), y: roundNum(ny, 1), w: roundNum(nw, 1), h: roundNum(nh, 1) };
      if (flipped && shape.rotation) {
        const nextRot = normalizeAngle(-shape.rotation);
        if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
        else delete out.rotation;
      }
      return out;
    }
    case 'rect': {
      const ncx = px + (ctr.x - px) * sx;
      const ncy = py + (ctr.y - py) * sy;
      const nw = Math.max(2, shape.w * absX);
      const nh = Math.max(2, shape.h * absY);
      const out = {
        ...shape,
        x: roundNum(ncx - nw / 2, 1),
        y: roundNum(ncy - nh / 2, 1),
        w: roundNum(nw, 1),
        h: roundNum(nh, 1),
      };
      if (flipped && shape.rotation) {
        const nextRot = normalizeAngle(-shape.rotation);
        if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
        else delete out.rotation;
      }
      return out;
    }
    case 'line': {
      const out = {
        ...shape,
        x1: roundNum(px + (shape.x1 - px) * sx, 1),
        y1: roundNum(py + (shape.y1 - py) * sy, 1),
        x2: roundNum(px + (shape.x2 - px) * sx, 1),
        y2: roundNum(py + (shape.y2 - py) * sy, 1),
      };
      if (flipped && shape.rotation) {
        const nextRot = normalizeAngle(-shape.rotation);
        if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
        else delete out.rotation;
      }
      return out;
    }
    case 'path': {
      const out = {
        ...shape,
        points: (shape.points || []).map(([vx, vy]) => [
          roundNum(px + (vx - px) * sx, 1),
          roundNum(py + (vy - py) * sy, 1),
        ]),
        handles: scaleHandleList(shape.handles, px, py, sx, sy),
        contours: shape.contours
          ? shape.contours.map((c) =>
              c.map(([vx, vy]) => [roundNum(px + (vx - px) * sx, 1), roundNum(py + (vy - py) * sy, 1)])
            )
          : undefined,
        contourHandles: shape.contourHandles
          ? shape.contourHandles.map((ch) => (ch ? scaleHandleList(ch, px, py, sx, sy) : null))
          : undefined,
      };
      if (flipped && shape.rotation) {
        const nextRot = normalizeAngle(-shape.rotation);
        if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
        else delete out.rotation;
      }
      return out;
    }
    case 'text': {
      const nx = px + (shape.x - px) * sx;
      const ny = py + (shape.y - py) * sy;
      const factor = (absX + absY) / 2;
      const nextSize = Math.max(8, Math.min(600, roundNum((Number(shape.fontSize) || 64) * factor, 1)));
      const out = {
        ...shape,
        x: roundNum(nx, 1),
        y: roundNum(ny, 1),
        fontSize: nextSize,
      };
      if (flipped && shape.rotation) {
        const nextRot = normalizeAngle(-shape.rotation);
        if (Math.abs(nextRot) >= 0.05) out.rotation = nextRot;
        else delete out.rotation;
      }
      return out;
    }
    default:
      return shape;
  }
}

/**
 * Resizes a shape cleanly using a corner or edge handle
 * ('nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w')
 * or endpoint handle ('p1' | 'p2' for line) relative to the original shape.
 * Supports rotated rect/ellipse, Shift (lock aspect ratio), and Alt (from center).
 */
export function resizeShapeByHandle(orig, handle, pt, { shiftKey = false, altKey = false } = {}) {
  if (orig.type === 'line') {
    if (handle === 'p1') {
      return { ...orig, x1: roundNum(pt.x, 0), y1: roundNum(pt.y, 0) };
    }
    if (handle === 'p2') {
      return { ...orig, x2: roundNum(pt.x, 0), y2: roundNum(pt.y, 0) };
    }
    return orig;
  }

  const hasW = handle.includes('w');
  const hasE = handle.includes('e');
  const hasN = handle.includes('n');
  const hasS = handle.includes('s');

  if (orig.type === 'circle') {
    const r =
      hasE || hasW
        ? Math.abs(pt.x - orig.x)
        : hasN || hasS
        ? Math.abs(pt.y - orig.y)
        : Math.hypot(pt.x - orig.x, pt.y - orig.y);
    const radius = Math.max(4, r);
    if (!hasN && !hasS && !hasE && !hasW) return orig;
    return { ...orig, d: roundNum(radius * 2, 0) };
  }

  if (orig.type === 'ellipse') {
    const rot = Number(orig.rotation) || 0;
    const [lx, ly] = rot ? rotatePoint(pt.x, pt.y, orig.x, orig.y, -rot) : [pt.x, pt.y];
    let rx = hasE || hasW ? Math.max(4, Math.abs(lx - orig.x)) : orig.w / 2;
    let ry = hasN || hasS ? Math.max(4, Math.abs(ly - orig.y)) : orig.h / 2;
    if (shiftKey && (hasE || hasW) && (hasN || hasS)) {
      const m = Math.max(rx, ry);
      rx = m;
      ry = m;
    }
    return { ...orig, w: roundNum(rx * 2, 0), h: roundNum(ry * 2, 0) };
  }

  if (orig.type === 'rect') {
    const rot = Number(orig.rotation) || 0;
    const cx = orig.x + orig.w / 2;
    const cy = orig.y + orig.h / 2;
    const [lx, ly] = rot ? rotatePoint(pt.x, pt.y, cx, cy, -rot) : [pt.x, pt.y];

    let left = orig.x;
    let right = orig.x + orig.w;
    let top = orig.y;
    let bottom = orig.y + orig.h;

    if (altKey) {
      if (hasE || hasW) {
        const hw = Math.max(3, Math.abs(lx - cx));
        left = cx - hw;
        right = cx + hw;
      }
      if (hasN || hasS) {
        const hh = Math.max(3, Math.abs(ly - cy));
        top = cy - hh;
        bottom = cy + hh;
      }
      if (shiftKey && (hasE || hasW) && (hasN || hasS)) {
        const ratio = orig.w / Math.max(1, orig.h);
        const nw = right - left;
        const nh = bottom - top;
        if (nw / Math.max(1, nh) > ratio) {
          const adjH = nw / ratio;
          top = cy - adjH / 2;
          bottom = cy + adjH / 2;
        } else {
          const adjW = nh * ratio;
          left = cx - adjW / 2;
          right = cx + adjW / 2;
        }
      }
    } else {
      if (hasW) left = Math.min(right - 6, lx);
      if (hasE) right = Math.max(left + 6, lx);
      if (hasN) top = Math.min(bottom - 6, ly);
      if (hasS) bottom = Math.max(top + 6, ly);
      if (shiftKey && (hasE || hasW) && (hasN || hasS)) {
        const ratio = orig.w / Math.max(1, orig.h);
        const nw = Math.max(6, right - left);
        const nh = Math.max(6, bottom - top);
        if (nw / Math.max(1, nh) > ratio) {
          const adjH = nw / ratio;
          if (hasN) top = bottom - adjH;
          else bottom = top + adjH;
        } else {
          const adjW = nh * ratio;
          if (hasW) left = right - adjW;
          else right = left + adjW;
        }
      }
    }

    const nw = Math.max(6, right - left);
    const nh = Math.max(6, bottom - top);
    const localCx = left + nw / 2;
    const localCy = top + nh / 2;
    const [worldCx, worldCy] = rot ? rotatePoint(localCx, localCy, cx, cy, rot) : [localCx, localCy];
    const out = {
      ...orig,
      x: roundNum(worldCx - nw / 2, 1),
      y: roundNum(worldCy - nh / 2, 1),
      w: roundNum(nw, 1),
      h: roundNum(nh, 1),
    };
    return out;
  }

  if (orig.type === 'path') {
    const b = getShapeBounds(orig);
    if (b.w < 1 && b.h < 1) return orig;
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const anchorX = altKey ? cx : hasW ? b.x + b.w : hasE ? b.x : cx;
    const anchorY = altKey ? cy : hasN ? b.y + b.h : hasS ? b.y : cy;
    const origW = Math.max(1, b.w);
    const origH = Math.max(1, b.h);
    let sx = hasE || hasW ? Math.max(0.08, Math.abs(pt.x - anchorX) / (altKey ? origW / 2 : origW)) : 1;
    let sy = hasN || hasS ? Math.max(0.08, Math.abs(pt.y - anchorY) / (altKey ? origH / 2 : origH)) : 1;
    if (shiftKey && (hasE || hasW) && (hasN || hasS)) {
      const uni = Math.max(sx, sy);
      sx = uni;
      sy = uni;
    }
    const signX = !altKey && (hasE || hasW) ? ((pt.x < anchorX ? -1 : 1) * (hasW ? -1 : 1)) : 1;
    const signY = !altKey && (hasN || hasS) ? ((pt.y < anchorY ? -1 : 1) * (hasN ? -1 : 1)) : 1;
    return scaleShape(orig, sx * signX, sy * signY, anchorX, anchorY);
  }

  if (orig.type === 'text') {
    const lb = getTextLocalBox(orig);
    const rot = Number(orig.rotation) || 0;
    const origSize = Math.max(8, Number(orig.fontSize) || 64);
    const [lx, ly] = rot ? rotatePoint(pt.x, pt.y, lb.cx, lb.cy, -rot) : [pt.x, pt.y];

    const anchorLX = altKey ? lb.cx : hasW ? lb.x + lb.w : hasE ? lb.x : lb.cx;
    const anchorLY = altKey ? lb.cy : hasN ? lb.y + lb.h : hasS ? lb.y : lb.cy;
    const origW = Math.max(8, lb.w);
    const origH = Math.max(8, lb.h);

    let scaleX = 1;
    let scaleY = 1;
    if (hasE || hasW) {
      const rawW = altKey ? Math.abs(lx - lb.cx) * 2 : hasE ? lx - anchorLX : anchorLX - lx;
      scaleX = Math.max(0.08, rawW / origW);
    }
    if (hasN || hasS) {
      const rawH = altKey ? Math.abs(ly - lb.cy) * 2 : hasS ? ly - anchorLY : anchorLY - ly;
      scaleY = Math.max(0.08, rawH / origH);
    }

    const k =
      (hasE || hasW) && (hasN || hasS)
        ? Math.max(scaleX, scaleY)
        : hasE || hasW
        ? scaleX
        : scaleY;

    const nextSize = Math.max(8, Math.min(600, roundNum(origSize * k, 1)));
    const actualK = nextSize / origSize;
    const [anchorWX, anchorWY] = rot ? rotatePoint(anchorLX, anchorLY, lb.cx, lb.cy, rot) : [anchorLX, anchorLY];

    return {
      ...orig,
      x: roundNum(anchorWX + (orig.x - anchorWX) * actualK, 1),
      y: roundNum(anchorWY + (orig.y - anchorWY) * actualK, 1),
      fontSize: nextSize,
    };
  }

  return orig;
}

export function alignShapeToCanvas(shape, mode, width, height) {
  const b = getShapeBounds(shape);
  let dx = 0;
  let dy = 0;
  switch (mode) {
    case 'left':
      dx = -b.x;
      break;
    case 'centerX':
      dx = width / 2 - (b.x + b.w / 2);
      break;
    case 'right':
      dx = width - (b.x + b.w);
      break;
    case 'top':
      dy = -b.y;
      break;
    case 'centerY':
      dy = height / 2 - (b.y + b.h / 2);
      break;
    case 'bottom':
      dy = height - (b.y + b.h);
      break;
  }
  return translateShape(shape, dx, dy);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointInPolygon(px, py, points) {
  let inside = false;
  for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
    const [xi, yi] = points[i];
    const [xj, yj] = points[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function hitTestShape(shape, px, py) {
  const strokeTol = Math.max(8, (shape.strokeWeight || 1) / 2 + 6);
  switch (shape.type) {
    case 'circle': {
      const r = shape.d / 2;
      const dist = Math.hypot(px - shape.x, py - shape.y);
      if (shape.fill || shape.gradient) return dist <= r + strokeTol * 0.5;
      return Math.abs(dist - r) <= strokeTol;
    }
    case 'ellipse': {
      const rot = Number(shape.rotation) || 0;
      const [lx, ly] = rot ? rotatePoint(px, py, shape.x, shape.y, -rot) : [px, py];
      const rx = Math.max(shape.w / 2, 1);
      const ry = Math.max(shape.h / 2, 1);
      const norm = ((lx - shape.x) ** 2) / (rx ** 2) + ((ly - shape.y) ** 2) / (ry ** 2);
      if (shape.fill || shape.gradient) return norm <= 1.15;
      return Math.abs(Math.sqrt(norm) - 1) * Math.min(rx, ry) <= strokeTol;
    }
    case 'rect': {
      const rx = shape.w >= 0 ? shape.x : shape.x + shape.w;
      const ry = shape.h >= 0 ? shape.y : shape.y + shape.h;
      const rw = Math.abs(shape.w);
      const rh = Math.abs(shape.h);
      const rot = Number(shape.rotation) || 0;
      const cx = rx + rw / 2;
      const cy = ry + rh / 2;
      const [lx, ly] = rot ? rotatePoint(px, py, cx, cy, -rot) : [px, py];
      const inside =
        lx >= rx - strokeTol * 0.4 &&
        lx <= rx + rw + strokeTol * 0.4 &&
        ly >= ry - strokeTol * 0.4 &&
        ly <= ry + rh + strokeTol * 0.4;
      if (!inside) return false;
      if (shape.fill || shape.gradient) return true;
      const nearLeft = Math.abs(lx - rx) <= strokeTol;
      const nearRight = Math.abs(lx - (rx + rw)) <= strokeTol;
      const nearTop = Math.abs(ly - ry) <= strokeTol;
      const nearBottom = Math.abs(ly - (ry + rh)) <= strokeTol;
      return nearLeft || nearRight || nearTop || nearBottom;
    }
    case 'line':
      return distToSegment(px, py, shape.x1, shape.y1, shape.x2, shape.y2) <= strokeTol;
    case 'path': {
      const rawPts = shape.points || [];
      if (rawPts.length === 0) return false;
      if (rawPts.length === 1) return Math.hypot(px - rawPts[0][0], py - rawPts[0][1]) <= strokeTol;
      const pts = hasBezierHandles(shape.handles)
        ? flattenPathContour(rawPts, shape.handles, Boolean(shape.closed), 16)
        : rawPts;
      const flatContours = shape.contours
        ? shape.contours.map((c, ci) =>
            hasBezierHandles(shape.contourHandles?.[ci])
              ? flattenPathContour(c, shape.contourHandles[ci], true, 16)
              : c
          )
        : null;
      if ((shape.fill || shape.gradient) && pts.length >= 3 && pointInPolygon(px, py, pts)) {
        let parity = 1;
        if (flatContours) {
          for (const c of flatContours) {
            if (c.length >= 3 && pointInPolygon(px, py, c)) parity ^= 1;
          }
        }
        if (parity === 1) return true;
      }
      const segCount = shape.closed ? pts.length : pts.length - 1;
      for (let i = 0; i < segCount; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if (distToSegment(px, py, a[0], a[1], b[0], b[1]) <= strokeTol) return true;
      }
      if (flatContours) {
        for (const c of flatContours) {
          for (let i = 0; i < c.length; i++) {
            const a = c[i];
            const b = c[(i + 1) % c.length];
            if (distToSegment(px, py, a[0], a[1], b[0], b[1]) <= strokeTol) return true;
          }
        }
      }
      return false;
    }
    case 'text': {
      const lb = getTextLocalBox(shape);
      const rot = Number(shape.rotation) || 0;
      const [lx, ly] = rot ? rotatePoint(px, py, lb.cx, lb.cy, -rot) : [px, py];
      return (
        lx >= lb.x - 6 &&
        lx <= lb.x + lb.w + 6 &&
        ly >= lb.y - 6 &&
        ly <= lb.y + lb.h + 6
      );
    }
    default:
      return false;
  }
}

export function hitTestShapes(shapes, px, py) {
  for (let i = shapes.length - 1; i >= 0; i--) {
    const s = shapes[i];
    if (s.hidden || s.locked) continue;
    if (hitTestShape(s, px, py)) return s;
  }
  return null;
}

let groupSeq = 1;

export function nextGroupId(existingShapes = []) {
  const used = new Set();
  for (const s of existingShapes) {
    if (s?.groupId) {
      used.add(s.groupId);
      const m = /^g-(\d+)$/.exec(s.groupId);
      if (m) groupSeq = Math.max(groupSeq, Number(m[1]) + 1);
    }
  }
  let id = `g-${groupSeq++}`;
  while (used.has(id)) id = `g-${groupSeq++}`;
  return id;
}

export function getSelectableShapes(shapes) {
  return (shapes || []).filter((s) => !s.hidden && !s.locked);
}

export function expandIdsWithGroups(shapes, ids) {
  const byId = new Map((shapes || []).map((s) => [s.id, s]));
  const groupIds = new Set();
  const out = new Set();
  for (const id of ids || []) {
    const s = byId.get(id);
    if (!s || s.hidden || s.locked) continue;
    out.add(s.id);
    if (s.groupId) groupIds.add(s.groupId);
  }
  if (groupIds.size > 0) {
    for (const s of shapes || []) {
      if (s.groupId && groupIds.has(s.groupId) && !s.hidden && !s.locked) {
        out.add(s.id);
      }
    }
  }
  return Array.from(out);
}
