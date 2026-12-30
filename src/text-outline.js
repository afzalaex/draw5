import interRegularUrl from '@fontsource/inter/files/inter-latin-400-normal.woff?url';
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff?url';
import { getTextLocalBox, nextGroupId, nextShapeId, rotatePoint, roundNum } from './model.js';

let opentypePromise = null;
const fontCache = new Map();
let customFont = null;
let customFontName = '';

async function getOpentype() {
  if (!opentypePromise) {
    opentypePromise = import('opentype.js').then((mod) => mod.default || mod);
  }
  return opentypePromise;
}

export function getCustomOutlineFontName() {
  return customFontName;
}

export async function loadCustomOutlineFont(file) {
  const opentype = await getOpentype();
  const buf = await file.arrayBuffer();
  const font = opentype.parse(buf);
  customFont = font;
  customFontName = file.name.replace(/\.[^.]+$/, '') || 'Custom font';
  return customFontName;
}

export function clearCustomOutlineFont() {
  customFont = null;
  customFontName = '';
}

async function getBuiltInFont(weight) {
  const key = Number(weight) >= 600 || weight === 'bold' ? '700' : '400';
  if (fontCache.has(`inter:${key}`)) return fontCache.get(`inter:${key}`);
  const opentype = await getOpentype();
  const url = key === '700' ? interBoldUrl : interRegularUrl;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Could not load built-in font (${res.status}).`);
  const buf = await res.arrayBuffer();
  const font = opentype.parse(buf);
  fontCache.set(`inter:${key}`, font);
  return font;
}

async function getFontsourceOutlineFont(family, weight) {
  const clean = String(family || '').trim().toLowerCase();
  if (!clean || clean === 'inter' || ['sans-serif', 'serif', 'monospace', 'cursive'].includes(clean)) {
    return null;
  }
  const slug = clean.replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  const w = Number(weight) >= 600 || weight === 'bold' ? '700' : '400';
  const cacheKey = `${slug}:${w}`;
  if (fontCache.has(cacheKey)) return fontCache.get(cacheKey);
  const opentype = await getOpentype();
  const tryWeights = w === '700' ? ['700', '400'] : ['400'];
  for (const tw of tryWeights) {
    try {
      const url = `https://cdn.jsdelivr.net/fontsource/fonts/${slug}@latest/latin-${tw}-normal.woff`;
      const res = await fetch(url);
      if (!res.ok) continue;
      const buf = await res.arrayBuffer();
      const font = opentype.parse(buf);
      fontCache.set(cacheKey, font);
      return font;
    } catch (_) {}
  }
  fontCache.set(cacheKey, null);
  return null;
}

function signedArea(pts) {
  let a = 0;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    a += pts[j][0] * pts[i][1] - pts[i][0] * pts[j][1];
  }
  return a / 2;
}

function pointInRing(px, py, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, yi] = pts[i];
    const [xj, yj] = pts[j];
    const intersect = yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

function dedupeCloseRing(pts) {
  if (pts.length < 2) return pts;
  const out = [];
  for (const [x, y] of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(x - prev[0], y - prev[1]) >= 0.25) {
      out.push([roundNum(x, 1), roundNum(y, 1)]);
    }
  }
  if (out.length > 2) {
    const first = out[0];
    const last = out[out.length - 1];
    if (Math.hypot(first[0] - last[0], first[1] - last[1]) < 0.25) out.pop();
  }
  return out;
}

function pathCommandsToRings(commands) {
  const rings = [];
  let cur = [];
  let cx = 0;
  let cy = 0;

  const flush = () => {
    const cleaned = dedupeCloseRing(cur);
    if (cleaned.length >= 3 && Math.abs(signedArea(cleaned)) > 0.5) {
      rings.push(cleaned);
    }
    cur = [];
  };

  for (const cmd of commands) {
    if (cmd.type === 'M') {
      if (cur.length) flush();
      cx = cmd.x;
      cy = cmd.y;
      cur.push([cx, cy]);
    } else if (cmd.type === 'L') {
      cx = cmd.x;
      cy = cmd.y;
      cur.push([cx, cy]);
    } else if (cmd.type === 'Q') {
      const sx = cx;
      const sy = cy;
      const chord = Math.hypot(cmd.x - sx, cmd.y - sy) + Math.hypot(cmd.x1 - sx, cmd.y1 - sy);
      const steps = Math.max(4, Math.min(16, Math.round(chord / 6)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const mt = 1 - t;
        const px = mt * mt * sx + 2 * mt * t * cmd.x1 + t * t * cmd.x;
        const py = mt * mt * sy + 2 * mt * t * cmd.y1 + t * t * cmd.y;
        cur.push([px, py]);
      }
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === 'C') {
      const sx = cx;
      const sy = cy;
      const chord =
        Math.hypot(cmd.x1 - sx, cmd.y1 - sy) +
        Math.hypot(cmd.x2 - cmd.x1, cmd.y2 - cmd.y1) +
        Math.hypot(cmd.x - cmd.x2, cmd.y - cmd.y2);
      const steps = Math.max(5, Math.min(20, Math.round(chord / 6)));
      for (let i = 1; i <= steps; i++) {
        const t = i / steps;
        const mt = 1 - t;
        const px =
          mt * mt * mt * sx +
          3 * mt * mt * t * cmd.x1 +
          3 * mt * t * t * cmd.x2 +
          t * t * t * cmd.x;
        const py =
          mt * mt * mt * sy +
          3 * mt * mt * t * cmd.y1 +
          3 * mt * t * t * cmd.y2 +
          t * t * t * cmd.y;
        cur.push([px, py]);
      }
      cx = cmd.x;
      cy = cmd.y;
    } else if (cmd.type === 'Z') {
      flush();
    }
  }
  if (cur.length) flush();
  return rings;
}

function classifyRingsIntoShapes(rings) {
  if (rings.length === 0) return [];
  const meta = rings.map((pts, idx) => ({
    idx,
    pts,
    area: Math.abs(signedArea(pts)),
    parents: [],
  }));

  for (let i = 0; i < meta.length; i++) {
    const sample = meta[i].pts[0];
    for (let j = 0; j < meta.length; j++) {
      if (i === j || meta[j].area <= meta[i].area) continue;
      if (pointInRing(sample[0], sample[1], meta[j].pts)) {
        meta[i].parents.push(j);
      }
    }
  }

  const outers = [];
  const outerByIdx = new Map();
  for (const m of meta) {
    if (m.parents.length % 2 === 0) {
      // Screen coords (y-down): positive shoelace area = CW outer
      const pts = signedArea(m.pts) < 0 ? [...m.pts].reverse() : m.pts;
      const entry = { points: pts, contours: [] };
      outers.push(entry);
      outerByIdx.set(m.idx, entry);
    }
  }

  for (const m of meta) {
    if (m.parents.length % 2 === 1) {
      // Pick the smallest enclosing outer contour as its parent
      let bestParent = null;
      for (const pIdx of m.parents) {
        if (!outerByIdx.has(pIdx)) continue;
        if (!bestParent || meta[pIdx].area < bestParent.area) {
          bestParent = meta[pIdx];
        }
      }
      if (bestParent) {
        // Screen coords (y-down): negative shoelace area = CCW hole for p5 beginContour()
        const holePts = signedArea(m.pts) > 0 ? [...m.pts].reverse() : m.pts;
        outerByIdx.get(bestParent.idx).contours.push(holePts);
      }
    }
  }

  return outers;
}

/**
 * Converts a `text` shape into editable vector `path` shapes (one or more contours
 * per glyph with proper holes), grouped cleanly under a new `groupId` if > 1 piece.
 */
export async function convertTextShapeToPaths(textShape, existingShapes = []) {
  let font = customFont;
  let fontUsed = customFontName || '';
  if (!font) {
    const remote = await getFontsourceOutlineFont(textShape.fontFamily, textShape.fontWeight);
    if (remote) {
      font = remote;
      fontUsed = textShape.fontFamily;
    } else {
      font = await getBuiltInFont(textShape.fontWeight);
      fontUsed = 'Inter';
    }
  }
  const lb = getTextLocalBox(textShape);
  const fSize = Math.max(8, Number(textShape.fontSize) || 64);
  const lSpace = Number(textShape.letterSpacing) || 0;
  const align = textShape.align || 'left';
  const rot = Number(textShape.rotation) || 0;
  const ascPx = (font.ascender / Math.max(1, font.unitsPerEm)) * fSize;
  const scale = fSize / Math.max(1, font.unitsPerEm);

  const builtShapes = [];
  for (let li = 0; li < lb.lines.length; li++) {
    const line = lb.lines[li];
    if (!line) continue;

    let lineAdvance = 0;
    const glyphList = [];
    for (let ci = 0; ci < line.length; ci++) {
      const ch = line[ci];
      const glyph = font.charToGlyph(ch);
      const adv = (glyph.advanceWidth || 0) * scale;
      glyphList.push({ ch, glyph, xOff: lineAdvance });
      lineAdvance += adv + (ci < line.length - 1 ? lSpace : 0);
    }

    const startX =
      align === 'center' ? textShape.x - lineAdvance / 2 : align === 'right' ? textShape.x - lineAdvance : textShape.x;
    const baselineY = textShape.y + li * lb.lh + ascPx;

    for (const { ch, glyph, xOff } of glyphList) {
      if (/\s/.test(ch)) continue;
      const gPath = glyph.getPath(startX + xOff, baselineY, fSize);
      const rings = pathCommandsToRings(gPath.commands);
      const glyphParts = classifyRingsIntoShapes(rings);

      for (const part of glyphParts) {
        const transformPt = ([px, py]) =>
          Math.abs(rot) >= 0.05 ? rotatePoint(px, py, lb.cx, lb.cy, rot).map((v) => roundNum(v, 1)) : [roundNum(px, 1), roundNum(py, 1)];
        const pts = part.points.map(transformPt);
        const contours = part.contours.map((c) => c.map(transformPt));
        const shape = {
          id: nextShapeId(),
          type: 'path',
          name: ch,
          points: pts,
          closed: true,
          fill: textShape.fill ? [...textShape.fill] : null,
          stroke: textShape.stroke ? [...textShape.stroke] : null,
          strokeWeight: textShape.strokeWeight ?? 2,
        };
        if (contours.length > 0) shape.contours = contours;
        if (textShape.gradient) shape.gradient = { ...textShape.gradient };
        if (textShape.opacity != null && textShape.opacity < 100) shape.opacity = textShape.opacity;
        builtShapes.push(shape);
      }
    }
  }

  if (builtShapes.length > 1) {
    const gid = nextGroupId(existingShapes);
    for (const s of builtShapes) s.groupId = gid;
  }

  return { shapes: builtShapes, fontUsed };
}
