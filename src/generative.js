import { getCombinedBounds, normalizeColor, roundNum } from './model.js';

export const GENERATIVE_STYLES = [
  {
    id: 'remix',
    label: 'Remix',
    desc: 'Keep your composition with live jitter, echoes, and color shifts.',
  },
  {
    id: 'mosaic',
    label: 'Grid Mosaic',
    desc: 'Rebuild your palette and bounds into a subdivided geometric grid.',
  },
  {
    id: 'echo',
    label: 'Echo Trails',
    desc: 'Layer scaled, rotated, fading copies behind every drawn mark.',
  },
  {
    id: 'radial',
    label: 'Radial Orbit',
    desc: 'Twist your palette and shapes into concentric radial rings.',
  },
  {
    id: 'scatter',
    label: 'Scatter Field',
    desc: 'Stamp scaled variations of your shapes across the canvas.',
  },
  {
    id: 'flow',
    label: 'Flow Field',
    desc: 'Stream noise ribbons in your palette guided by your shapes.',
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
  const base = {
    type: s.type,
    fill: s.type === 'line' ? null : serializeColor(s.fill),
    stroke: serializeColor(s.stroke),
    sw: roundNum(s.strokeWeight ?? 2, 1),
  };
  if (s.type === 'circle') {
    return { ...base, x: roundNum(s.x, 1), y: roundNum(s.y, 1), d: roundNum(Math.max(1, s.d || 1), 1) };
  }
  if (s.type === 'ellipse') {
    return {
      ...base,
      x: roundNum(s.x, 1),
      y: roundNum(s.y, 1),
      w: roundNum(Math.max(1, s.w || 1), 1),
      h: roundNum(Math.max(1, s.h || 1), 1),
    };
  }
  if (s.type === 'rect') {
    return {
      ...base,
      x: roundNum(s.x, 1),
      y: roundNum(s.y, 1),
      w: roundNum(Math.max(1, s.w || 1), 1),
      h: roundNum(Math.max(1, s.h || 1), 1),
    };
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
    return {
      ...base,
      closed: Boolean(s.closed),
      points: (s.points || []).map(([px, py]) => [roundNum(px, 1), roundNum(py, 1)]),
    };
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
  const spread = PALETTE_SHIFT * 75;
  const r = constrain(base[0] + random(-spread, spread), 0, 255);
  const g = constrain(base[1] + random(-spread, spread), 0, 255);
  const b = constrain(base[2] + random(-spread, spread), 0, 255);
  const baseA = base.length >= 4 ? base[3] : 255;
  const a = alphaOverride === null || alphaOverride === undefined ? baseA : alphaOverride;
  return color(r, g, b, constrain(a, 0, 255));
}

function applyPaint(item, strokeScale, alphaOverride, fillOverride, strokeOnly) {
  if (item.type === "line" || strokeOnly) {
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
  if (item.type === "circle") {
    circle(0, 0, item.d);
  } else if (item.type === "ellipse") {
    ellipse(0, 0, item.w, item.h);
  } else if (item.type === "rect") {
    rect(-item.w * 0.5, -item.h * 0.5, item.w, item.h);
  } else if (item.type === "line") {
    line(item.x1 - cx, item.y1 - cy, item.x2 - cx, item.y2 - cy);
  } else if (item.type === "path" && item.points && item.points.length >= 2) {
    beginShape();
    for (let i = 0; i < item.points.length; i++) {
      vertex(item.points[i][0] - cx, item.points[i][1] - cy);
    }
    endShape(item.closed ? CLOSE : undefined);
  }
}`;
}

function buildRemixBody(animate) {
  const motionExpr = animate ? 'sin(phase + i * 0.85)' : '0';
  const motionCos = animate ? 'cos(phase * 0.9 + i * 0.65)' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  noiseSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  if (SHAPES.length === 0) return;
  const echoCount = floor(lerp(1, 4, INTENSITY));
  const posJitter = lerp(4, 58, INTENSITY);
  const rotJitter = lerp(0.02, 0.38, INTENSITY);
  const scaleJitter = lerp(0.03, 0.24, INTENSITY);

  // Ghost echo passes behind the original layout
  for (let pass = echoCount; pass >= 1; pass--) {
    const ratio = pass / echoCount;
    for (let i = 0; i < SHAPES.length; i++) {
      const item = SHAPES[i];
      const ctr = shapeCenter(item);
      const driftX = random(-posJitter, posJitter) * ratio + ${motionExpr} * INTENSITY * 14 * ratio;
      const driftY = random(-posJitter, posJitter) * ratio + ${motionCos} * INTENSITY * 14 * ratio;
      const turn = random(-rotJitter, rotJitter) * ratio;
      const sc = 1 + random(-scaleJitter, scaleJitter) * ratio;
      const echoColor = random() < 0.35 ? random(PALETTE) : (item.fill || item.stroke);

      push();
      translate(ctr[0] + driftX, ctr[1] + driftY);
      rotate(turn);
      scale(sc);
      applyPaint(item, 0.85, lerp(95, 28, ratio), echoColor, pass % 2 === 1 && INTENSITY > 0.3);
      drawUnitCentered(item, ctr[0], ctr[1]);
      pop();
    }
  }

  // Primary remixed pass keeping drawn structure recognizable
  for (let i = 0; i < SHAPES.length; i++) {
    const item = SHAPES[i];
    const ctr = shapeCenter(item);
    const driftX = random(-posJitter * 0.25, posJitter * 0.25) + ${motionExpr} * INTENSITY * 6;
    const driftY = random(-posJitter * 0.25, posJitter * 0.25) + ${motionCos} * INTENSITY * 6;
    const turn = random(-rotJitter * 0.3, rotJitter * 0.3) + ${motionExpr} * INTENSITY * 0.05;
    const sc = 1 + random(-scaleJitter * 0.35, scaleJitter * 0.35);
    const mainCol = PALETTE_SHIFT > 0.5 && random() < PALETTE_SHIFT * 0.45 ? random(PALETTE) : null;

    push();
    translate(ctr[0] + driftX, ctr[1] + driftY);
    rotate(turn);
    scale(sc);
    applyPaint(item, 1, null, mainCol, false);
    drawUnitCentered(item, ctr[0], ctr[1]);
    pop();
  }

  // Fine accent dust derived from your palette
  const dustCount = floor(lerp(20, 140, INTENSITY));
  noStroke();
  for (let d = 0; d < dustCount; d++) {
    const pick = random(PALETTE);
    fill(shiftCol(pick, random(45, 165)));
    const sz = random(2, 5 + INTENSITY * 6);
    circle(random(CANVAS_W), random(CANVAS_H), sz);
  }
}`;
}

function buildMosaicBody(animate) {
  const pulse = animate ? '0.78 + 0.22 * sin(phase * 1.4 + cellIdx * 0.55)' : '1';
  return `function renderArt(phase) {
  randomSeed(seed);
  background(BG[0], BG[1], BG[2]);
  noStroke();

  const useFull = BOUNDS.w > CANVAS_W * 0.78 && BOUNDS.h > CANVAS_H * 0.78;
  const artX = useFull ? CANVAS_W * 0.08 : BOUNDS.x;
  const artY = useFull ? CANVAS_H * 0.08 : BOUNDS.y;
  const artW = useFull ? CANVAS_W * 0.84 : max(120, BOUNDS.w);
  const artH = useFull ? CANVAS_H * 0.84 : max(120, BOUNDS.h);

  const rows = max(2, round(lerp(3, 12, INTENSITY)));
  const cellH = artH / rows;
  const gap = round(lerp(0, 6, INTENSITY));
  const hasRound = SHAPES.some((s) => s.type === "circle" || s.type === "ellipse");
  const patterns = [
    [2, 1, 1],
    [1, 2, 1],
    [1, 1, 2],
    [1, 1, 1, 1],
    [3, 1],
    [1, 3],
  ];

  let cellIdx = 0;
  for (let row = 0; row < rows; row++) {
    const pat = random(patterns);
    const total = pat.reduce((acc, v) => acc + v, 0);
    let cx = artX;
    const cy = artY + row * cellH;

    for (let i = 0; i < pat.length; i++) {
      const cw = (pat[i] / total) * artW;
      const base = random(PALETTE);
      const col = shiftCol(base, 255);
      const energy = ${pulse};
      fill(red(col) * energy, green(col) * energy, blue(col) * energy);

      const gx = cx + gap * 0.5;
      const gy = cy + gap * 0.5;
      const gw = max(2, cw - gap);
      const gh = max(2, cellH - gap);

      if (hasRound && random() < 0.22 + INTENSITY * 0.22) {
        ellipse(gx + gw * 0.5, gy + gh * 0.5, gw, gh);
      } else {
        rect(gx, gy, gw, gh);
      }

      if (INTENSITY > 0.35 && random() < INTENSITY * 0.3) {
        fill(shiftCol(random(PALETTE), 220));
        const dot = min(gw, gh) * random(0.24, 0.52);
        circle(gx + gw * 0.5, gy + gh * 0.5, dot);
      }

      cx += cw;
      cellIdx++;
    }
  }
}`;
}

function buildEchoBody(animate) {
  const wave = animate ? 'sin(phase + k * 0.32)' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  if (SHAPES.length === 0) return;
  const layers = max(3, round(lerp(4, 18, INTENSITY)));
  const stepX = lerp(4, 24, INTENSITY) * (random() < 0.5 ? -1 : 1);
  const stepY = lerp(3, 18, INTENSITY) * (random() < 0.5 ? -1 : 1);
  const rotStep = lerp(0.01, 0.08, INTENSITY) * (random() < 0.5 ? -1 : 1);
  const scaleStep = lerp(0.015, 0.055, INTENSITY);

  for (let i = 0; i < SHAPES.length; i++) {
    const item = SHAPES[i];
    const ctr = shapeCenter(item);
    const dirX = stepX + random(-4, 4);
    const dirY = stepY + random(-4, 4);

    for (let k = layers; k >= 0; k--) {
      const t = k / layers;
      const ox = dirX * k + ${wave} * INTENSITY * 12 * t;
      const oy = dirY * k + ${wave} * INTENSITY * 8 * t;
      const turn = rotStep * k + ${wave} * INTENSITY * 0.06;
      const sc = max(0.25, 1 + scaleStep * k * 0.65);
      const alpha = k === 0 ? 255 : lerp(200, 26, t);
      const pick = k === 0 ? null : (PALETTE_SHIFT > 0.25 && k % 2 === 0 ? random(PALETTE) : (item.fill || item.stroke));

      push();
      translate(ctr[0] + ox, ctr[1] + oy);
      rotate(turn);
      scale(sc);
      applyPaint(item, lerp(1, 0.7, t), alpha, pick, k > 0 && k % 2 === 1);
      drawUnitCentered(item, ctr[0], ctr[1]);
      pop();
    }
  }
}`;
}

function buildRadialBody(animate) {
  const spin = animate ? 'phase * 0.35' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  background(BG[0], BG[1], BG[2]);
  noStroke();

  const rings = max(8, round(lerp(12, 48, INTENSITY)));
  const segments = max(24, round(lerp(42, 110, INTENSITY)));
  const twist = lerp(0.04, 0.24, INTENSITY) * (random() < 0.5 ? 1 : -1);
  const baseRot = random(TWO_PI) + ${spin};
  const jitter = lerp(0.008, 0.045, INTENSITY);

  const maxR = min(CANVAS_W, CANVAS_H) * 0.42;
  const minR = max(10, min(CANVAS_W, CANVAS_H) * 0.025);
  const segAngle = TWO_PI / segments;

  push();
  translate(CANVAS_W * 0.5, CANVAS_H * 0.5);

  for (let ring = 0; ring < rings; ring++) {
    const t = ring / max(1, rings - 1);
    const rOuter = lerp(minR, maxR, t);
    const rInner = rOuter - ((maxR - minR) / rings) * 1.15;
    const rot = baseRot + ring * twist + ${spin} * (ring % 2 === 0 ? 0.25 : -0.18);

    for (let seg = 0; seg < segments; seg++) {
      const a1 = rot + seg * segAngle;
      const a2 = a1 + segAngle * (0.92 + random(-jitter, jitter));
      const idx = (seg + ring * 3 + floor(ring / 4)) % PALETTE.length;
      fill(shiftCol(PALETTE[idx], 255));

      beginShape();
      vertex(cos(a1) * rOuter, sin(a1) * rOuter);
      vertex(cos(a2) * rOuter, sin(a2) * rOuter);
      vertex(cos(a2) * rInner, sin(a2) * rInner);
      vertex(cos(a1) * rInner, sin(a1) * rInner);
      endShape(CLOSE);
    }
  }

  fill(shiftCol(PALETTE[0], 255));
  circle(0, 0, minR * 1.7);

  // Orbit subtle echoes of your drawn shapes around the rings
  const stampCount = min(SHAPES.length, 16);
  for (let i = 0; i < stampCount; i++) {
    const item = SHAPES[i];
    const ctr = shapeCenter(item);
    const orbitR = maxR * random(0.45, 0.96);
    const a = baseRot + (TWO_PI * i) / max(1, stampCount);
    const sc = lerp(0.18, 0.42, INTENSITY);
    push();
    translate(cos(a) * orbitR, sin(a) * orbitR);
    rotate(a + HALF_PI);
    scale(sc);
    applyPaint(item, 1.4, 210, random(PALETTE), false);
    drawUnitCentered(item, ctr[0], ctr[1]);
    pop();
  }

  pop();
}`;
}

function buildScatterBody(animate) {
  const swayX = animate ? 'sin(phase * 0.9 + k * 0.7) * 18 * INTENSITY' : '0';
  const swayY = animate ? 'cos(phase * 0.8 + k * 0.5) * 18 * INTENSITY' : '0';
  const swayR = animate ? 'sin(phase * 0.7 + k) * 0.25 * INTENSITY' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  if (SHAPES.length === 0) return;
  const count = max(12, round(lerp(24, 180, INTENSITY)));
  const minScale = lerp(0.32, 0.14, INTENSITY);
  const maxScale = lerp(0.75, 1.25, INTENSITY);

  for (let k = 0; k < count; k++) {
    const item = random(SHAPES);
    const ctr = shapeCenter(item);
    const tx = random(CANVAS_W * 0.06, CANVAS_W * 0.94) + ${swayX};
    const ty = random(CANVAS_H * 0.06, CANVAS_H * 0.94) + ${swayY};
    const sc = random(minScale, maxScale);
    const turn = random(TWO_PI) + ${swayR};
    const alpha = random(95, 240);
    const col = random(PALETTE);

    push();
    translate(tx, ty);
    rotate(turn);
    scale(sc);
    applyPaint(item, 1 / max(0.35, sc), alpha, col, random() < 0.22);
    drawUnitCentered(item, ctr[0], ctr[1]);
    pop();
  }
}`;
}

function buildFlowBody(animate) {
  const zOffset = animate ? 'phase * 0.38' : '0';
  return `function renderArt(phase) {
  randomSeed(seed);
  noiseSeed(seed);
  background(BG[0], BG[1], BG[2]);
  strokeCap(ROUND);
  strokeJoin(ROUND);

  // Use your drawn shape centers as gentle swirl attractors
  const anchors = SHAPES.map(shapeCenter);
  const ribbonCount = max(40, round(lerp(70, 260, INTENSITY)));
  const steps = max(18, round(lerp(22, 54, INTENSITY)));
  const freq = lerp(0.0022, 0.0065, INTENSITY);
  const stepLen = lerp(6, 13, INTENSITY);
  const swirl = lerp(0.4, 2.2, INTENSITY);

  // Faint outline echo of your original drawing underneath
  for (let i = 0; i < SHAPES.length; i++) {
    const item = SHAPES[i];
    const ctr = anchors[i];
    push();
    translate(ctr[0], ctr[1]);
    applyPaint(item, 1, 55, item.fill || item.stroke, true);
    drawUnitCentered(item, ctr[0], ctr[1]);
    pop();
  }

  noFill();
  for (let r = 0; r < ribbonCount; r++) {
    let px = random(CANVAS_W);
    let py = random(CANVAS_H);
    const col = shiftCol(random(PALETTE), random(80, 225));
    stroke(col);
    strokeWeight(random(1.2, 2.2 + INTENSITY * 3.8));

    beginShape();
    for (let s = 0; s < steps; s++) {
      vertex(px, py);
      const nAngle = noise(px * freq, py * freq, ${zOffset}) * TWO_PI * 2.2;
      let vx = cos(nAngle);
      let vy = sin(nAngle);
      for (let a = 0; a < anchors.length; a++) {
        const dx = px - anchors[a][0];
        const dy = py - anchors[a][1];
        const dist = sqrt(dx * dx + dy * dy) + 18;
        const influence = (swirl * 110) / (dist + 60);
        // Tangential swirl around each drawn shape center
        vx += (-dy / dist) * influence;
        vy += (dx / dist) * influence;
      }
      const angle = atan2(vy, vx);
      px += cos(angle) * stepLen;
      py += sin(angle) * stepLen;
      if (px < -40 || px > CANVAS_W + 40 || py < -40 || py > CANVAS_H + 40) break;
    }
    endShape();
  }
}`;
}

export function convertModelToGenerative(
  model,
  { style = 'remix', intensity = 55, paletteShift = 25, preserveBg = true, animate = false } = {}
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
    case 'echo':
      body = buildEchoBody(animate);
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
  const needsUnitHelper = style !== 'mosaic';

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
    needsUnitHelper ? sharedHelpersBlock() : `function shiftCol(src, alphaOverride) {
  const base = src || PALETTE[0];
  const spread = PALETTE_SHIFT * 75;
  const r = constrain(base[0] + random(-spread, spread), 0, 255);
  const g = constrain(base[1] + random(-spread, spread), 0, 255);
  const b = constrain(base[2] + random(-spread, spread), 0, 255);
  const baseA = base.length >= 4 ? base[3] : 255;
  const a = alphaOverride === null || alphaOverride === undefined ? baseA : alphaOverride;
  return color(r, g, b, constrain(a, 0, 255));
}`,
    '',
    body,
    '',
    interactionLines.join('\n'),
    '',
  ];

  return sections.join('\n');
}
