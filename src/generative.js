import { getCombinedBounds, normalizeColor, roundNum } from './model.js';

export const GENERATIVE_STYLES = [
  {
    id: 'remix',
    label: 'Remix',
    desc: 'Shift each drawn shape in position, rotation, scale, and color.',
  },
  {
    id: 'mosaic',
    label: 'Grid Mosaic',
    desc: 'Slice each drawn shape within its own bounds into tiled cells.',
  },
  {
    id: 'curves',
    label: 'Curves',
    desc: 'Bend each drawn shape into smooth cubic Bezier curves.',
  },
  {
    id: 'radial',
    label: 'Radial Orbit',
    desc: 'Move and rotate your existing shapes into a radial ring layout.',
  },
  {
    id: 'scatter',
    label: 'Scatter Field',
    desc: 'Redistribute, rotate, and scale your existing shapes across canvas.',
  },
  {
    id: 'flow',
    label: 'Flow Field',
    desc: 'Steer and bend your existing shapes along a noise vector field.',
  },
];

const FALLBACK_PALETTE = [
  [224, 71, 91],
  [242, 184, 194],
  [178, 224, 240],
  [246, 232, 168],
  [188, 236, 204],
];

function serializeColor(raw) {
  const norm = normalizeColor(raw);
  if (!norm) return null;
  if (norm.length === 4) return [norm[0], norm[1], norm[2], norm[3]];
  return [norm[0], norm[1], norm[2], 255];
}

function compactShape(s) {
  if (s.hidden) return null;
  const op = s.opacity != null && Number(s.opacity) < 100 ? Math.max(0, Math.min(1, Number(s.opacity) / 100)) : 1;
  const mulAlpha = (c) => {
    const ser = serializeColor(c);
    if (!ser || op >= 1) return ser;
    return [ser[0], ser[1], ser[2], roundNum(ser[3] * op, 0)];
  };
  const base = {
    type: s.type,
    fill: s.type === 'line' ? null : mulAlpha(s.fill),
    stroke: mulAlpha(s.stroke),
    sw: roundNum(s.strokeWeight ?? 2, 1),
  };
  if (s.type === 'circle') {
    return { ...base, x: roundNum(s.x, 1), y: roundNum(s.y, 1), d: roundNum(Math.max(1, s.d || 1), 1) };
  }
  if (s.type === 'ellipse') {
    const out = {
      ...base,
      x: roundNum(s.x, 1),
      y: roundNum(s.y, 1),
      w: roundNum(Math.max(1, s.w || 1), 1),
      h: roundNum(Math.max(1, s.h || 1), 1),
    };
    if (Math.abs(Number(s.rotation) || 0) >= 0.05) out.rotation = roundNum(s.rotation, 1);
    return out;
  }
  if (s.type === 'rect') {
    const out = {
      ...base,
      x: roundNum(s.x, 1),
      y: roundNum(s.y, 1),
      w: roundNum(Math.max(1, s.w || 1), 1),
      h: roundNum(Math.max(1, s.h || 1), 1),
    };
    if (Math.abs(Number(s.rotation) || 0) >= 0.05) out.rotation = roundNum(s.rotation, 1);
    return out;
  }
  if (s.type === 'line') {
    return {
      ...base,
      x1: roundNum(s.x1, 1),
      y1: roundNum(s.y1, 1),
      x2: roundNum(s.x2, 1),
      y2: roundNum(s.y2, 1),
    };
  }
  if (s.type === 'path') {
    const out = {
      ...base,
      closed: Boolean(s.closed),
      points: (s.points || []).map(([px, py]) => [roundNum(px, 1), roundNum(py, 1)]),
    };
    if (s.contours?.length) {
      out.contours = s.contours.map((c) => c.map(([px, py]) => [roundNum(px, 1), roundNum(py, 1)]));
    }
    return out;
  }
  if (s.type === 'text') {
    const out = {
      ...base,
      text: String(s.text ?? 'TEXT'),
      x: roundNum(s.x, 1),
      y: roundNum(s.y, 1),
      fontFamily: s.fontFamily || 'Inter',
      fontSize: roundNum(Math.max(8, Number(s.fontSize) || 64), 1),
      fontWeight: Number(s.fontWeight) >= 600 || s.fontWeight === 'bold' ? 700 : 400,
      letterSpacing: roundNum(Number(s.letterSpacing) || 0, 1),
      lineHeight: roundNum(Number(s.lineHeight) || 1.15, 2),
      align: s.align || 'left',
    };
    if (Math.abs(Number(s.rotation) || 0) >= 0.05) out.rotation = roundNum(s.rotation, 1);
    return out;
  }
  return null;
}

function extractPalette(shapes, bgRgb) {
  const seen = new Set();
  const palette = [];
  const pushUnique = (c) => {
    if (!c) return;
    const rgb = [c[0], c[1], c[2]];
    const key = rgb.join(',');
    if (seen.has(key)) return;
    const bgDist =
      Math.abs(rgb[0] - bgRgb[0]) +
      Math.abs(rgb[1] - bgRgb[1]) +
      Math.abs(rgb[2] - bgRgb[2]);
    if (bgDist < 18 && palette.length > 0) return;
    seen.add(key);
    palette.push(rgb);
  };

  for (const s of shapes) {
    if (s.fill) pushUnique(s.fill);
    if (s.stroke) pushUnique(s.stroke);
  }
  return palette.length > 0 ? palette : FALLBACK_PALETTE.map((c) => [...c]);
}

function sharedHelpersBlock() {
  return `function shapeCenter(item) {
  if (item.type === "rect") return [item.x + item.w * 0.5, item.y + item.h * 0.5];
  if (item.type === "line") return [(item.x1 + item.x2) * 0.5, (item.y1 + item.y2) * 0.5];
  if (item.type === "path") {
    const pts = item.points || [];
    if (pts.length === 0) return [CANVAS_W * 0.5, CANVAS_H * 0.5];
    let sx = 0;
    let sy = 0;
    for (let i = 0; i < pts.length; i++) {
      sx += pts[i][0];
      sy += pts[i][1];
    }
    return [sx / pts.length, sy / pts.length];
  }
  return [item.x, item.y];
}

function shiftCol(src, alphaOverride) {
  const base = src || PALETTE[0];
  const spread = PALETTE_SHIFT * 72;
  const luma = spread > 0 ? random(-spread * 0.45, spread * 0.45) : 0;
  const tint = spread * 0.3;
  const r = constrain(base[0] + luma + (tint > 0 ? random(-tint, tint) : 0), 0, 255);
  const g = constrain(base[1] + luma + (tint > 0 ? random(-tint, tint) : 0), 0, 255);
  const b = constrain(base[2] + luma + (tint > 0 ? random(-tint, tint) : 0), 0, 255);
  const baseA = base.length >= 4 ? base[3] : 255;
  const a = alphaOverride === null || alphaOverride === undefined ? baseA : alphaOverride;
  return color(r, g, b, constrain(a, 0, 255));
}

function applyPaint(item, strokeScale, alphaOverride, fillOverride) {
  if (item.type === "line") {
    noFill();
    const sc = fillOverride || item.stroke || item.fill || PALETTE[0];
    stroke(shiftCol(sc, alphaOverride));
    strokeWeight(max(0.75, (item.sw || 2) * strokeScale));
    return;
  }
  if (fillOverride) {
    fill(shiftCol(fillOverride, alphaOverride));
  } else if (item.fill) {
    fill(shiftCol(item.fill, alphaOverride));
  } else {
    noFill();
  }
  if (item.stroke) {
    stroke(shiftCol(item.stroke, alphaOverride));
    strokeWeight(max(0.75, (item.sw || 2) * strokeScale));
  } else {
    noStroke();
  }
}

function drawUnitCentered(item, cx, cy) {
  if (item.rotation) rotate(radians(item.rotation));
  if (item.type === "circle") {
    circle(0, 0, item.d);
  } else if (item.type === "ellipse") {
    ellipse(0, 0, item.w, item.h);
  } else if (item.type === "rect") {
    rect(-item.w * 0.5, -item.h * 0.5, item.w, item.h);
  } else if (item.type === "line") {
    line(item.x1 - cx, item.y1 - cy, item.x2 - cx, item.y2 - cy);
  } else if (item.type === "path" && item.points && item.points.length === 1) {
    if (!item.stroke) stroke(shiftCol(item.fill || PALETTE[0], null));
    strokeWeight(max(2, item.sw || 2));
    point(0, 0);
  } else if (item.type === "path" && item.points && item.points.length >= 2) {
    beginShape();
    for (let i = 0; i < item.points.length; i++) {
      vertex(item.points[i][0] - cx, item.points[i][1] - cy);
    }
    if (item.contours && item.contours.length) {
      for (let ci = 0; ci < item.contours.length; ci++) {
        const hole = item.contours[ci];
        if (!hole || hole.length < 3) continue;
        beginContour();
        for (let hi = 0; hi < hole.length; hi++) {
          vertex(hole[hi][0] - cx, hole[hi][1] - cy);
        }
        endContour();
      }
    }
    endShape(item.closed ? CLOSE : undefined);
  } else if (item.type === "text") {
    textFont(item.fontFamily || "Inter");
    textSize(item.fontSize || 64);
    textStyle(item.fontWeight >= 600 ? BOLD : NORMAL);
    textLeading((item.fontSize || 64) * (item.lineHeight || 1.15));
    textAlign(CENTER, CENTER);
    text(item.text || "TEXT", 0, 0);
  }
}

function sampleShapeContour(item) {
  const pts = [];
  if (item.type === "rect") {
    const x0 = item.x;
    const y0 = item.y;
    const x1 = item.x + item.w;
    const y1 = item.y + item.h;
    const segsX = max(4, round(item.w / 14));
    const segsY = max(4, round(item.h / 14));
    for (let i = 0; i < segsX; i++) pts.push([lerp(x0, x1, i / segsX), y0]);
    for (let i = 0; i < segsY; i++) pts.push([x1, lerp(y0, y1, i / segsY)]);
    for (let i = 0; i < segsX; i++) pts.push([lerp(x1, x0, i / segsX), y1]);
    for (let i = 0; i < segsY; i++) pts.push([x0, lerp(y1, y0, i / segsY)]);
    if (item.rotation) {
      const cx = item.x + item.w * 0.5;
      const cy = item.y + item.h * 0.5;
      const rad = radians(item.rotation);
      const c = cos(rad);
      const s = sin(rad);
      for (let i = 0; i < pts.length; i++) {
        const dx = pts[i][0] - cx;
        const dy = pts[i][1] - cy;
        pts[i] = [cx + dx * c - dy * s, cy + dx * s + dy * c];
      }
    }
    return { pts, closed: true };
  }
  if (item.type === "circle" || item.type === "ellipse") {
    const rx = (item.type === "circle" ? item.d : item.w) * 0.5;
    const ry = (item.type === "circle" ? item.d : item.h) * 0.5;
    const steps = max(24, round(max(rx, ry) * 0.75));
    const rad = item.rotation ? radians(item.rotation) : 0;
    const c = cos(rad);
    const s = sin(rad);
    for (let i = 0; i < steps; i++) {
      const a = (TWO_PI * i) / steps;
      const lx = cos(a) * rx;
      const ly = sin(a) * ry;
      pts.push([item.x + lx * c - ly * s, item.y + lx * s + ly * c]);
    }
    return { pts, closed: true };
  }
  if (item.type === "line") {
    const segs = max(8, round(sqrt(pow(item.x2 - item.x1, 2) + pow(item.y2 - item.y1, 2)) / 14));
    for (let i = 0; i <= segs; i++) {
      const t = i / segs;
      pts.push([lerp(item.x1, item.x2, t), lerp(item.y1, item.y2, t)]);
    }
    return { pts, closed: false };
  }
  if (item.type === "path" && item.points && item.points.length >= 2) {
    const src = item.points;
    const count = item.closed ? src.length : src.length - 1;
    for (let i = 0; i < count; i++) {
      const a = src[i];
      const b = src[(i + 1) % src.length];
      const segLen = sqrt(pow(b[0] - a[0], 2) + pow(b[1] - a[1], 2));
      const segs = max(1, round(segLen / 16));
      for (let s = 0; s < segs; s++) {
        pts.push([lerp(a[0], b[0], s / segs), lerp(a[1], b[1], s / segs)]);
      }
    }
    if (!item.closed) pts.push([src[src.length - 1][0], src[src.length - 1][1]]);
    return { pts, closed: Boolean(item.closed) };
  }
  return { pts: [], closed: false };
}`;
}

function buildRemixBody(animate) {
  const driftWaveX = animate ? 'sin(phase + i * 0.85) * 18 * INTENSITY' : '0';
  const driftWaveY = animate ? 'cos(phase * 0.9 + i * 0.65) * 18 * INTENSITY' : '0';
  const rotWave = animate ? 'sin(phase * 0.7 + i * 0.55) * 0.14 * INTENSITY' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  // Transform every existing shape 1-to-1 (zero extra elements added)
  const posJitter = lerp(0, 68, INTENSITY);
  const rotJitter = lerp(0, 0.55, INTENSITY);
  const scaleJitter = lerp(0, 0.34, INTENSITY);

  for (let i = 0; i < SHAPES.length; i++) {
    const item = SHAPES[i];
    const ctr = shapeCenter(item);
    const dx = random(-posJitter, posJitter) + ${driftWaveX};
    const dy = random(-posJitter, posJitter) + ${driftWaveY};
    const turn = random(-rotJitter, rotJitter) + ${rotWave};
    const sc = max(0.3, 1 + random(-scaleJitter, scaleJitter));
    const swapCol =
      PALETTE_SHIFT > 0.45 && random() < (PALETTE_SHIFT - 0.35) * 0.8
        ? random(PALETTE)
        : null;

    push();
    translate(ctr[0] + dx, ctr[1] + dy);
    rotate(turn);
    scale(sc);
    applyPaint(item, 1 / max(0.5, sc), null, swapCol);
    drawUnitCentered(item, ctr[0], ctr[1]);
    pop();
  }
}`;
}

function buildMosaicBody(animate) {
  const pulse = animate ? '0.84 + 0.16 * sin(phase * 1.3 + tileIdx * 0.6)' : '1';
  return `function splitRectTiles(x, y, w, h, depth, maxDepth, out) {
  const minSide = min(w, h);
  if (depth >= maxDepth || minSide < 26 || (depth > 0 && random() > 0.45 + INTENSITY * 0.42)) {
    out.push([x, y, w, h]);
    return;
  }
  const splitVert = w > h * 1.15 ? true : h > w * 1.15 ? false : random() < 0.5;
  const frac = random() < 0.55 ? 0.5 : random(0.3, 0.7);
  if (splitVert) {
    const w1 = w * frac;
    splitRectTiles(x, y, w1, h, depth + 1, maxDepth, out);
    splitRectTiles(x + w1, y, w - w1, h, depth + 1, maxDepth, out);
  } else {
    const h1 = h * frac;
    splitRectTiles(x, y, w, h1, depth + 1, maxDepth, out);
    splitRectTiles(x, y + h1, w, h - h1, depth + 1, maxDepth, out);
  }
}

function renderArt(phase) {
  randomSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  // Partition each existing shape strictly inside its own bounds
  const maxDepth = INTENSITY <= 0.06 ? 0 : INTENSITY < 0.38 ? 1 : INTENSITY < 0.72 ? 2 : 3;
  const gap = round(lerp(0, 6, INTENSITY));
  let tileIdx = 0;

  for (let i = 0; i < SHAPES.length; i++) {
    const item = SHAPES[i];
    if (item.type === "rect") {
      const tiles = [];
      splitRectTiles(item.x, item.y, item.w, item.h, 0, maxDepth, tiles);
      for (let t = 0; t < tiles.length; t++) {
        const [tx, ty, tw, th] = tiles[t];
        const energy = ${pulse};
        if (item.fill) {
          const src =
            PALETTE_SHIFT > 0.5 && tiles.length > 1 && random() < (PALETTE_SHIFT - 0.4) * 0.6
              ? random(PALETTE)
              : item.fill;
          const col = shiftCol(src, item.fill.length >= 4 ? item.fill[3] : 255);
          fill(red(col) * energy, green(col) * energy, blue(col) * energy, alpha(col));
        } else {
          noFill();
        }
        if (item.stroke) {
          stroke(shiftCol(item.stroke, item.stroke.length >= 4 ? item.stroke[3] : 255));
          strokeWeight(max(0.75, item.sw || 1));
        } else {
          noStroke();
        }
        const gx = tx + gap * 0.5;
        const gy = ty + gap * 0.5;
        const gw = max(2, tw - gap);
        const gh = max(2, th - gap);
        rect(gx, gy, gw, gh);
        tileIdx++;
      }
      continue;
    }

    if (item.type === "circle" || item.type === "ellipse") {
      const rw = item.type === "circle" ? item.d : item.w;
      const rh = item.type === "circle" ? item.d : item.h;
      const slices = INTENSITY <= 0.06 ? 1 : max(2, round(lerp(2, 6, INTENSITY)));
      if (slices === 1) {
        push();
        translate(item.x, item.y);
        applyPaint(item, 1, null, null);
        ellipse(0, 0, rw, rh);
        pop();
        tileIdx++;
        continue;
      }
      const rot0 = random(TWO_PI);
      const step = TWO_PI / slices;
      const gapAng = lerp(0, 0.14, INTENSITY);
      for (let s = 0; s < slices; s++) {
        const energy = ${pulse};
        if (item.fill) {
          const src =
            PALETTE_SHIFT > 0.5 && random() < (PALETTE_SHIFT - 0.4) * 0.6
              ? random(PALETTE)
              : item.fill;
          const col = shiftCol(src, item.fill.length >= 4 ? item.fill[3] : 255);
          fill(red(col) * energy, green(col) * energy, blue(col) * energy, alpha(col));
        } else {
          noFill();
        }
        if (item.stroke) {
          stroke(shiftCol(item.stroke, item.stroke.length >= 4 ? item.stroke[3] : 255));
          strokeWeight(max(0.75, item.sw || 1));
        } else {
          noStroke();
        }
        const a1 = rot0 + s * step + gapAng * 0.5;
        const a2 = rot0 + (s + 1) * step - gapAng * 0.5;
        if (a2 > a1) arc(item.x, item.y, rw, rh, a1, a2, PIE);
        tileIdx++;
      }
      continue;
    }

    const ctr = shapeCenter(item);
    push();
    translate(ctr[0], ctr[1]);
    applyPaint(item, 1, null, null);
    drawUnitCentered(item, ctr[0], ctr[1]);
    pop();
    tileIdx++;
  }
}`;
}

function buildCurvesBody(animate) {
  const waveA = animate ? 'sin(phase * 1.1 + i * 0.9 + e * 1.35)' : '0';
  const waveB = animate ? 'cos(phase * 0.95 + i * 0.7 + e * 1.65)' : '0';
  const waveL = animate ? 'sin(phase + i * 0.8 + j * 1.15)' : '0';
  const waveLine = animate ? 'sin(phase * 1.1 + i * 0.9)' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  // Convert every existing shape directly into smooth cubic Bezier curves (1-to-1)
  for (let i = 0; i < SHAPES.length; i++) {
    const item = SHAPES[i];
    const swapCol =
      PALETTE_SHIFT > 0.5 && random() < (PALETTE_SHIFT - 0.4) * 0.7
        ? random(PALETTE)
        : null;
    applyPaint(item, 1, null, swapCol);

    if (item.type === "rect") {
      const x0 = item.x;
      const y0 = item.y;
      const x1 = item.x + item.w;
      const y1 = item.y + item.h;
      const corners = [
        [x0, y0],
        [x1, y0],
        [x1, y1],
        [x0, y1],
      ];
      const pullMax = min(item.w, item.h) * lerp(0, 0.56, INTENSITY);
      // Slight gentle inward/outward corner pull keeps blobs sculptural without leaving bounds wildly
      const cornerDrift = min(item.w, item.h) * lerp(0, 0.08, INTENSITY);
      const pts = [];
      for (let c = 0; c < 4; c++) {
        pts.push([
          corners[c][0] + random(-cornerDrift, cornerDrift),
          corners[c][1] + random(-cornerDrift, cornerDrift),
        ]);
      }

      beginShape();
      vertex(pts[0][0], pts[0][1]);
      for (let e = 0; e < 4; e++) {
        const a = pts[e];
        const b = pts[(e + 1) % 4];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len = max(1, sqrt(dx * dx + dy * dy));
        const nx = -dy / len;
        const ny = dx / len;
        const bow1 = (random(-1, 1) + ${waveA} * 0.45) * pullMax;
        const bow2 = (random(-1, 1) + ${waveB} * 0.45) * pullMax;
        const cp1x = lerp(a[0], b[0], 0.333) + nx * bow1;
        const cp1y = lerp(a[1], b[1], 0.333) + ny * bow1;
        const cp2x = lerp(a[0], b[0], 0.667) + nx * bow2;
        const cp2y = lerp(a[1], b[1], 0.667) + ny * bow2;
        bezierVertex(cp1x, cp1y, cp2x, cp2y, b[0], b[1]);
      }
      endShape(CLOSE);
      continue;
    }

    if (item.type === "circle" || item.type === "ellipse") {
      const rx = (item.type === "circle" ? item.d : item.w) * 0.5;
      const ry = (item.type === "circle" ? item.d : item.h) * 0.5;
      const count = 6;
      const baseK = (4 / 3) * tan(PI / (2 * count));
      const anchors = [];
      for (let j = 0; j < count; j++) {
        const ang = (TWO_PI * j) / count;
        const radScale = 1 + (random(-0.32, 0.32) + ${waveL} * 0.14) * INTENSITY;
        const hScale = baseK * (1 + random(-0.42, 0.42) * INTENSITY);
        const ax = item.x + cos(ang) * rx * radScale;
        const ay = item.y + sin(ang) * ry * radScale;
        const tx = -sin(ang) * rx * radScale * hScale;
        const ty = cos(ang) * ry * radScale * hScale;
        anchors.push({ ax, ay, tx, ty });
      }
      beginShape();
      vertex(anchors[0].ax, anchors[0].ay);
      for (let j = 0; j < count; j++) {
        const cur = anchors[j];
        const nxt = anchors[(j + 1) % count];
        bezierVertex(
          cur.ax + cur.tx,
          cur.ay + cur.ty,
          nxt.ax - nxt.tx,
          nxt.ay - nxt.ty,
          nxt.ax,
          nxt.ay
        );
      }
      endShape(CLOSE);
      continue;
    }

    if (item.type === "line") {
      const dx = item.x2 - item.x1;
      const dy = item.y2 - item.y1;
      const len = max(1, sqrt(dx * dx + dy * dy));
      const nx = -dy / len;
      const ny = dx / len;
      const pull = len * lerp(0, 0.42, INTENSITY);
      const sMode = random() < 0.6 ? -1 : 1;
      const b1 = (random(0.25, 1) * (random() < 0.5 ? -1 : 1) + ${waveLine} * 0.35) * pull;
      const b2 = b1 * sMode * random(0.65, 1.15);
      bezier(
        item.x1,
        item.y1,
        lerp(item.x1, item.x2, 0.333) + nx * b1,
        lerp(item.y1, item.y2, 0.333) + ny * b1,
        lerp(item.x1, item.x2, 0.667) + nx * b2,
        lerp(item.y1, item.y2, 0.667) + ny * b2,
        item.x2,
        item.y2
      );
      continue;
    }

    if (item.type === "path" && item.points && item.points.length >= 2) {
      const src = item.points;
      const n = src.length;
      const segCount = item.closed ? n : n - 1;
      const tension = lerp(0, 0.28, INTENSITY);
      beginShape();
      vertex(src[0][0], src[0][1]);
      for (let e = 0; e < segCount; e++) {
        const prev = item.closed ? src[(e - 1 + n) % n] : src[max(0, e - 1)];
        const a = src[e];
        const b = src[(e + 1) % n];
        const next = item.closed ? src[(e + 2) % n] : src[min(n - 1, e + 2)];
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const len = max(1, sqrt(dx * dx + dy * dy));
        const nx = -dy / len;
        const ny = dx / len;
        const pull = len * lerp(0, 0.24, INTENSITY);

        // Smoothly blend straight 1/3..2/3 handles into Catmull-Rom cubic Bezier tangents
        const sm1x = a[0] + (b[0] - prev[0]) * tension;
        const sm1y = a[1] + (b[1] - prev[1]) * tension;
        const sm2x = b[0] - (next[0] - a[0]) * tension;
        const sm2y = b[1] - (next[1] - a[1]) * tension;

        const lin1x = lerp(a[0], b[0], 0.333);
        const lin1y = lerp(a[1], b[1], 0.333);
        const lin2x = lerp(a[0], b[0], 0.667);
        const lin2y = lerp(a[1], b[1], 0.667);

        const cp1x = lerp(lin1x, sm1x, INTENSITY) + nx * (random(-1, 1) + ${waveA} * 0.3) * pull;
        const cp1y = lerp(lin1y, sm1y, INTENSITY) + ny * (random(-1, 1) + ${waveA} * 0.3) * pull;
        const cp2x = lerp(lin2x, sm2x, INTENSITY) + nx * (random(-1, 1) + ${waveB} * 0.3) * pull;
        const cp2y = lerp(lin2y, sm2y, INTENSITY) + ny * (random(-1, 1) + ${waveB} * 0.3) * pull;
        bezierVertex(cp1x, cp1y, cp2x, cp2y, b[0], b[1]);
      }
      endShape(item.closed ? CLOSE : undefined);
    }
  }
}`;
}

function buildRadialBody(animate) {
  const spin = animate ? 'phase * 0.45' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  if (SHAPES.length === 0) return;
  const cx = BOUNDS.x + BOUNDS.w * 0.5;
  const cy = BOUNDS.y + BOUNDS.h * 0.5;
  const baseRadius = max(40, min(CANVAS_W, CANVAS_H) * 0.3);
  const baseAngle = random(TWO_PI);

  // Move and rotate your existing shapes into a radial ring (1-to-1, no extra rings or copies)
  for (let i = 0; i < SHAPES.length; i++) {
    const item = SHAPES[i];
    const ctr = shapeCenter(item);
    const orbitAngle = baseAngle + (TWO_PI * i) / SHAPES.length + ${spin};
    const ringR = baseRadius * lerp(0.8, 1.15, (i % 3) / 2);
    const targetX = cx + cos(orbitAngle) * ringR;
    const targetY = cy + sin(orbitAngle) * ringR;

    const px = lerp(ctr[0], targetX, INTENSITY);
    const py = lerp(ctr[1], targetY, INTENSITY);
    const turn = (orbitAngle + HALF_PI) * INTENSITY;
    const sc = lerp(1, random(0.62, 1.18), INTENSITY);
    const swapCol =
      PALETTE_SHIFT > 0.5 && random() < (PALETTE_SHIFT - 0.4) * 0.7
        ? random(PALETTE)
        : null;

    push();
    translate(px, py);
    rotate(turn);
    scale(sc);
    applyPaint(item, 1 / max(0.5, sc), null, swapCol);
    drawUnitCentered(item, ctr[0], ctr[1]);
    pop();
  }
}`;
}

function buildScatterBody(animate) {
  const swayX = animate ? 'sin(phase * 0.8 + i * 0.9) * 20 * INTENSITY' : '0';
  const swayY = animate ? 'cos(phase * 0.7 + i * 0.6) * 20 * INTENSITY' : '0';
  const swayR = animate ? 'sin(phase * 0.6 + i) * 0.2 * INTENSITY' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  // Redistribute, rotate, and scale your existing shapes directly (1-to-1, no extra copies)
  const marginX = CANVAS_W * 0.1;
  const marginY = CANVAS_H * 0.1;
  for (let i = 0; i < SHAPES.length; i++) {
    const item = SHAPES[i];
    const ctr = shapeCenter(item);
    const randX = random(marginX, CANVAS_W - marginX);
    const randY = random(marginY, CANVAS_H - marginY);
    const px = lerp(ctr[0], randX, INTENSITY) + ${swayX};
    const py = lerp(ctr[1], randY, INTENSITY) + ${swayY};
    const turn = random(-PI, PI) * INTENSITY + ${swayR};
    const sc = lerp(1, random(0.45, 1.65), INTENSITY);
    const swapCol =
      PALETTE_SHIFT > 0.5 && random() < (PALETTE_SHIFT - 0.4) * 0.7
        ? random(PALETTE)
        : null;

    push();
    translate(px, py);
    rotate(turn);
    scale(sc);
    applyPaint(item, 1 / max(0.45, sc), null, swapCol);
    drawUnitCentered(item, ctr[0], ctr[1]);
    pop();
  }
}`;
}

function buildFlowBody(animate) {
  const zExpr = animate ? 'phase * 0.35' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  noiseSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  // Steer and bend your existing shapes along a Perlin noise vector field (1-to-1, no added ribbons)
  const freq = lerp(0.0022, 0.0055, INTENSITY);
  const driftDist = lerp(0, 140, INTENSITY);
  const twistStrength = lerp(0, 48, INTENSITY);

  for (let i = 0; i < SHAPES.length; i++) {
    const item = SHAPES[i];
    const { pts, closed } = sampleShapeContour(item);
    if (pts.length < 2) continue;
    const ctr = shapeCenter(item);

    // Move the shape center along the flow field
    let fx = ctr[0];
    let fy = ctr[1];
    const stepLen = driftDist / 10;
    for (let s = 0; s < 10; s++) {
      const a = noise(fx * freq, fy * freq, ${zExpr}) * TWO_PI * 2;
      fx += cos(a) * stepLen;
      fy += sin(a) * stepLen;
    }
    const shiftX = fx - ctr[0];
    const shiftY = fy - ctr[1];
    const swapCol =
      PALETTE_SHIFT > 0.5 && random() < (PALETTE_SHIFT - 0.4) * 0.7
        ? random(PALETTE)
        : null;

    applyPaint(item, 1, null, swapCol);
    beginShape();
    for (let k = 0; k < pts.length; k++) {
      const bx = pts[k][0] + shiftX;
      const by = pts[k][1] + shiftY;
      const localAng = noise(pts[k][0] * freq * 1.4, pts[k][1] * freq * 1.4, ${zExpr} + 7.3) * TWO_PI * 2;
      vertex(bx + cos(localAng) * twistStrength, by + sin(localAng) * twistStrength);
    }
    endShape(closed ? CLOSE : undefined);
  }
}`;
}

export function convertModelToGenerative(
  model,
  { style = 'remix', intensity = 35, paletteShift = 10, preserveBg = true, animate = false } = {}
) {
  const width = Math.max(50, Math.round(Number(model?.width) || 1000));
  const height = Math.max(50, Math.round(Number(model?.height) || 1000));
  const shapes = (model?.shapes || []).map(compactShape).filter(Boolean);

  const origBg = serializeColor(model?.background) || [0, 0, 0, 255];
  const bgLuma = 0.299 * origBg[0] + 0.587 * origBg[1] + 0.114 * origBg[2];
  const bg = preserveBg
    ? [origBg[0], origBg[1], origBg[2]]
    : bgLuma < 128
    ? [244, 244, 240]
    : [10, 10, 12];

  const palette = extractPalette(shapes, bg);
  const rawBounds = getCombinedBounds(model?.shapes || []);
  const bounds = {
    x: roundNum(rawBounds.w > 0 ? rawBounds.x : width * 0.15, 1),
    y: roundNum(rawBounds.h > 0 ? rawBounds.y : height * 0.15, 1),
    w: roundNum(rawBounds.w > 0 ? rawBounds.w : width * 0.7, 1),
    h: roundNum(rawBounds.h > 0 ? rawBounds.h : height * 0.7, 1),
  };

  const intNorm = roundNum(Math.max(0, Math.min(100, Number(intensity) || 0)) / 100, 2);
  const palNorm = roundNum(Math.max(0, Math.min(100, Number(paletteShift) || 0)) / 100, 2);
  const seed = Math.floor(Math.random() * 999999) + 1;

  let body;
  switch (style) {
    case 'mosaic':
      body = buildMosaicBody(animate);
      break;
    case 'curves':
      body = buildCurvesBody(animate);
      break;
    case 'radial':
      body = buildRadialBody(animate);
      break;
    case 'scatter':
      body = buildScatterBody(animate);
      break;
    case 'flow':
      body = buildFlowBody(animate);
      break;
    case 'remix':
    default:
      body = buildRemixBody(animate);
      break;
  }

  const styleMeta = GENERATIVE_STYLES.find((g) => g.id === style) || GENERATIVE_STYLES[0];

  const setupLines = animate
    ? [
        'function setup() {',
        '  createCanvas(CANVAS_W, CANVAS_H);',
        '  pixelDensity(1);',
        '  renderArt(0);',
        '}',
        '',
        'function draw() {',
        '  renderArt(frameCount * 0.02);',
        '}',
      ]
    : [
        'function setup() {',
        '  createCanvas(CANVAS_W, CANVAS_H);',
        '  pixelDensity(1);',
        '  noLoop();',
        '  renderArt(0);',
        '}',
      ];

  const interactionLines = [
    'function reseed() {',
    '  seed = floor(random(1000000));',
    animate ? '  renderArt(frameCount * 0.02);' : '  renderArt(0);',
    '}',
    '',
    'function mousePressed() {',
    '  if (mouseX >= 0 && mouseX <= width && mouseY >= 0 && mouseY <= height) {',
    '    reseed();',
    '  }',
    '}',
    '',
    'function keyPressed() {',
    '  if (key === " ") reseed();',
    '}',
  ];

  const sections = [
    `// Generated from Draw5 (${styleMeta.label})`,
    `// Click the canvas or press Space to remix.`,
    `const CANVAS_W = ${width};`,
    `const CANVAS_H = ${height};`,
    `const BG = ${JSON.stringify(bg)};`,
    `const PALETTE = ${JSON.stringify(palette)};`,
    `const BOUNDS = ${JSON.stringify(bounds)};`,
    `const SHAPES = ${JSON.stringify(shapes)};`,
    `const INTENSITY = ${intNorm};`,
    `const PALETTE_SHIFT = ${palNorm};`,
    `let seed = ${seed};`,
    '',
    setupLines.join('\n'),
    '',
    sharedHelpersBlock(),
    '',
    body,
    '',
    interactionLines.join('\n'),
    '',
  ];

  return sections.join('\n');
}
