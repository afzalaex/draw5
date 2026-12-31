import {
  formatP5ColorArgs,
  getGradientStops,
  getShapeBounds,
  getTextLocalBox,
  hasBezierHandles,
  hexToRgb,
  nextShapeId,
  normalizeColor,
  roundNum,
} from './model.js';

export function modelToP5(model) {
  const w = roundNum(model.width || 800);
  const h = roundNum(model.height || 600);
  const bg = formatP5ColorArgs(model.background || [255, 255, 255]);
  const needsGrad = model.shapes.some((s) => !s.hidden && s.gradient && s.gradient.from && s.gradient.to);

  const lines = [
    'function setup() {',
    `  createCanvas(${w}, ${h});`,
    '  noLoop();',
    '}',
    '',
    'function draw() {',
    `  background(${bg});`,
  ];

  let lastGroupId = null;
  for (const shape of model.shapes) {
    if (shape.hidden) continue;
    lines.push('');
    if (shape.groupId && shape.groupId !== lastGroupId) {
      lines.push(`  // Group ${shape.groupId}`);
    }
    lastGroupId = shape.groupId || null;
    const block = emitShape(shape);
    for (const line of block) {
      lines.push(`  ${line}`);
    }
  }

  lines.push('}');

  if (needsGrad) {
    lines.push('');
    lines.push('function fillLinearGrad(x, y, w, h, angleDeg, stops) {');
    lines.push('  const rad = radians(angleDeg);');
    lines.push('  const dx = cos(rad), dy = sin(rad);');
    lines.push('  const cx = x + w * 0.5, cy = y + h * 0.5;');
    lines.push('  const len = abs(dx) * w * 0.5 + abs(dy) * h * 0.5;');
    lines.push('  const grad = drawingContext.createLinearGradient(cx - dx * len, cy - dy * len, cx + dx * len, cy + dy * len);');
    lines.push('  for (const [pos, col] of stops) grad.addColorStop(pos, col);');
    lines.push('  fill(255);');
    lines.push('  drawingContext.fillStyle = grad;');
    lines.push('}');
    lines.push('');
    lines.push('function fillRadialGrad(x, y, w, h, stops) {');
    lines.push('  const cx = x + w * 0.5, cy = y + h * 0.5;');
    lines.push('  const grad = drawingContext.createRadialGradient(cx, cy, 0, cx, cy, max(w, h) * 0.5);');
    lines.push('  for (const [pos, col] of stops) grad.addColorStop(pos, col);');
    lines.push('  fill(255);');
    lines.push('  drawingContext.fillStyle = grad;');
    lines.push('}');
  }

  return lines.join('\n') + '\n';
}

export function emitOverlayDrawBody(shapes, indent = '  ') {
  if (!shapes || shapes.length === 0) return '';
  const lines = [
    `${indent}push();`,
    `${indent}colorMode(RGB, 255);`,
    `${indent}rectMode(CORNER);`,
    `${indent}ellipseMode(CENTER);`,
    `${indent}strokeCap(ROUND);`,
    `${indent}strokeJoin(ROUND);`,
  ];

  for (const shape of shapes) {
    if (shape.hidden) continue;
    lines.push('');
    for (const line of emitShape(shape)) {
      lines.push(`${indent}${line}`);
    }
  }

  lines.push(`${indent}pop();`);
  return lines.join('\n');
}

function findFunctionClosingBrace(source, fnName) {
  const regex = new RegExp(`function\\s+${fnName}\\s*\\([^)]*\\)\\s*\\{`);
  const match = regex.exec(source);
  if (!match) return -1;

  let depth = 1;
  let i = match.index + match[0].length;
  let inString = null;

  while (i < source.length && depth > 0) {
    const ch = source[i];
    const next = source[i + 1];

    if (inString) {
      if (ch === '\\' && next !== undefined) {
        i += 2;
        continue;
      }
      if (ch === inString) inString = null;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'" || ch === '`') {
      inString = ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    if (ch === '{') depth++;
    else if (ch === '}') depth--;
    if (depth === 0) return i;
    i++;
  }

  return -1;
}

/**
 * Safely injects drawn overlay shapes as a standalone helper function called
 * at the end of draw() (or setup() if no draw() exists).
 */
export function bakeShapesIntoP5(userCode, shapes) {
  if (!shapes || shapes.length === 0) return userCode;
  const helperName = userCode.includes('drawOverlayShapes')
    ? `drawOverlayShapes_${Date.now().toString(36).slice(-4)}`
    : 'drawOverlayShapes';

  const body = emitOverlayDrawBody(shapes, '  ');
  const helperBlock = `\nfunction ${helperName}() {\n${body}\n}\n`;

  let closeIdx = findFunctionClosingBrace(userCode, 'draw');
  if (closeIdx === -1) {
    closeIdx = findFunctionClosingBrace(userCode, 'setup');
  }

  if (closeIdx !== -1) {
    const before = userCode.slice(0, closeIdx).replace(/\s*$/, '');
    const after = userCode.slice(closeIdx);
    return `${before}\n\n  ${helperName}();\n${after.trimEnd()}\n${helperBlock}`;
  }

  return `${userCode.trimEnd()}\n${helperBlock}`;
}

function emitShape(shape) {
  const lines = [];
  const hasOpacity = shape.opacity != null && Number(shape.opacity) < 100;
  const inner = [];

  if (shape.type === 'line') {
    inner.push('noFill();');
    inner.push(`stroke(${formatP5ColorArgs(shape.stroke || [0, 0, 0])});`);
    inner.push(`strokeWeight(${roundNum(shape.strokeWeight ?? 2)});`);
    inner.push(
      `line(${roundNum(shape.x1)}, ${roundNum(shape.y1)}, ${roundNum(shape.x2)}, ${roundNum(shape.y2)});`
    );
  } else {
    const hasGrad = Boolean(shape.gradient && (shape.gradient.stops?.length >= 2 || (shape.gradient.from && shape.gradient.to)));
    const stopsLiteral = hasGrad
      ? JSON.stringify(getGradientStops(shape.gradient).map((st) => [roundNum(st.pos, 2), st.color]))
      : '[]';
    const gradCall = (bx, by, bw, bh) =>
      shape.gradient.type === 'radial'
        ? `fillRadialGrad(${roundNum(bx)}, ${roundNum(by)}, ${roundNum(bw)}, ${roundNum(bh)}, ${stopsLiteral});`
        : `fillLinearGrad(${roundNum(bx)}, ${roundNum(by)}, ${roundNum(bw)}, ${roundNum(bh)}, ${roundNum(Number(shape.gradient.angle) || 0, 1)}, ${stopsLiteral});`;

    if (shape.fill && !hasGrad) {
      inner.push(`fill(${formatP5ColorArgs(shape.fill)});`);
    } else if (!hasGrad) {
      inner.push('noFill();');
    }

    if (shape.stroke) {
      inner.push(`stroke(${formatP5ColorArgs(shape.stroke)});`);
      inner.push(`strokeWeight(${roundNum(shape.strokeWeight ?? 2)});`);
    } else {
      inner.push('noStroke();');
    }

    switch (shape.type) {
      case 'circle':
        if (hasGrad) inner.push(gradCall(shape.x - shape.d / 2, shape.y - shape.d / 2, shape.d, shape.d));
        inner.push(`circle(${roundNum(shape.x)}, ${roundNum(shape.y)}, ${roundNum(shape.d)});`);
        break;
      case 'ellipse': {
        const rot = Number(shape.rotation) || 0;
        if (Math.abs(rot) >= 0.05) {
          inner.push('push();');
          inner.push(`translate(${roundNum(shape.x)}, ${roundNum(shape.y)});`);
          inner.push(`rotate(radians(${roundNum(rot, 1)}));`);
          if (hasGrad) inner.push(gradCall(-shape.w / 2, -shape.h / 2, shape.w, shape.h));
          inner.push(`ellipse(0, 0, ${roundNum(shape.w)}, ${roundNum(shape.h)});`);
          inner.push('pop();');
        } else {
          if (hasGrad) inner.push(gradCall(shape.x - shape.w / 2, shape.y - shape.h / 2, shape.w, shape.h));
          inner.push(
            `ellipse(${roundNum(shape.x)}, ${roundNum(shape.y)}, ${roundNum(shape.w)}, ${roundNum(shape.h)});`
          );
        }
        break;
      }
      case 'rect': {
        const rot = Number(shape.rotation) || 0;
        if (Math.abs(rot) >= 0.05) {
          const cx = shape.x + shape.w / 2;
          const cy = shape.y + shape.h / 2;
          inner.push('push();');
          inner.push(`translate(${roundNum(cx)}, ${roundNum(cy)});`);
          inner.push(`rotate(radians(${roundNum(rot, 1)}));`);
          if (hasGrad) inner.push(gradCall(-shape.w / 2, -shape.h / 2, shape.w, shape.h));
          inner.push(
            `rect(${roundNum(-shape.w / 2)}, ${roundNum(-shape.h / 2)}, ${roundNum(shape.w)}, ${roundNum(shape.h)});`
          );
          inner.push('pop();');
        } else {
          if (hasGrad) inner.push(gradCall(shape.x, shape.y, shape.w, shape.h));
          inner.push(
            `rect(${roundNum(shape.x)}, ${roundNum(shape.y)}, ${roundNum(shape.w)}, ${roundNum(shape.h)});`
          );
        }
        break;
      }
      case 'path': {
        const pts = shape.points || [];
        if (pts.length === 1) {
          if (!shape.stroke) {
            inner.push(`stroke(${formatP5ColorArgs(shape.fill || [255, 255, 255])});`);
            inner.push(`strokeWeight(${roundNum(Math.max(2, shape.strokeWeight ?? 2))});`);
          }
          inner.push(`point(${roundNum(pts[0][0])}, ${roundNum(pts[0][1])});`);
        } else {
          if (hasGrad) {
            const pb = getShapeBounds(shape);
            inner.push(gradCall(pb.x, pb.y, Math.max(1, pb.w), Math.max(1, pb.h)));
          }
          const emitRing = (ringPts, hList, closedRing) => {
            if (!ringPts || ringPts.length === 0) return;
            inner.push(`vertex(${roundNum(ringPts[0][0])}, ${roundNum(ringPts[0][1])});`);
            for (let i = 1; i < ringPts.length; i++) {
              const prevH = hList?.[i - 1];
              const currH = hList?.[i];
              if (prevH?.out || currH?.in) {
                const c1 = prevH?.out || ringPts[i - 1];
                const c2 = currH?.in || ringPts[i];
                inner.push(
                  `bezierVertex(${roundNum(c1[0])}, ${roundNum(c1[1])}, ${roundNum(c2[0])}, ${roundNum(c2[1])}, ${roundNum(ringPts[i][0])}, ${roundNum(ringPts[i][1])});`
                );
              } else {
                inner.push(`vertex(${roundNum(ringPts[i][0])}, ${roundNum(ringPts[i][1])});`);
              }
            }
            if (closedRing && ringPts.length >= 2) {
              const lastH = hList?.[ringPts.length - 1];
              const firstH = hList?.[0];
              if (lastH?.out || firstH?.in) {
                const c1 = lastH?.out || ringPts[ringPts.length - 1];
                const c2 = firstH?.in || ringPts[0];
                inner.push(
                  `bezierVertex(${roundNum(c1[0])}, ${roundNum(c1[1])}, ${roundNum(c2[0])}, ${roundNum(c2[1])}, ${roundNum(ringPts[0][0])}, ${roundNum(ringPts[0][1])});`
                );
              }
            }
          };
          inner.push('beginShape();');
          emitRing(pts, shape.handles || null, Boolean(shape.closed));
          if (shape.contours?.length) {
            for (let ci = 0; ci < shape.contours.length; ci++) {
              const hole = shape.contours[ci];
              if (!hole || hole.length < 3) continue;
              inner.push('beginContour();');
              emitRing(hole, shape.contourHandles?.[ci] || null, true);
              inner.push('endContour();');
            }
          }
          inner.push(shape.closed ? 'endShape(CLOSE);' : 'endShape();');
        }
        break;
      }
      case 'text': {
        const lb = getTextLocalBox(shape);
        const fSize = Math.max(8, roundNum(Number(shape.fontSize) || 64, 1));
        const fWeight = Number(shape.fontWeight) >= 600 || shape.fontWeight === 'bold' ? 'BOLD' : 'NORMAL';
        const fFam = shape.fontFamily || 'Inter';
        const alignConst = shape.align === 'center' ? 'CENTER' : shape.align === 'right' ? 'RIGHT' : 'LEFT';
        const rot = Number(shape.rotation) || 0;
        const lSpace = Number(shape.letterSpacing) || 0;
        inner.push('push();');
        inner.push(`textFont(${JSON.stringify(fFam)});`);
        inner.push(`textSize(${fSize});`);
        inner.push(`textStyle(${fWeight});`);
        inner.push(`textLeading(${roundNum(lb.lh, 1)});`);
        inner.push(`textAlign(${alignConst}, TOP);`);
        if (lSpace !== 0) inner.push(`drawingContext.letterSpacing = ${JSON.stringify(`${lSpace}px`)};`);
        if (Math.abs(rot) >= 0.05) {
          inner.push(`translate(${roundNum(lb.cx)}, ${roundNum(lb.cy)});`);
          inner.push(`rotate(radians(${roundNum(rot, 1)}));`);
          if (hasGrad) inner.push(gradCall(-lb.w / 2, -lb.h / 2, lb.w, lb.h));
          const dx = shape.align === 'center' ? 0 : shape.align === 'right' ? lb.w / 2 : -lb.w / 2;
          inner.push(`text(${JSON.stringify(String(shape.text ?? 'TEXT'))}, ${roundNum(dx)}, ${roundNum(-lb.h / 2)});`);
        } else {
          if (hasGrad) inner.push(gradCall(lb.x, lb.y, lb.w, lb.h));
          inner.push(`text(${JSON.stringify(String(shape.text ?? 'TEXT'))}, ${roundNum(shape.x)}, ${roundNum(shape.y)});`);
        }
        if (lSpace !== 0) inner.push('drawingContext.letterSpacing = "0px";');
        inner.push('pop();');
        break;
      }
    }
  }

  if (hasOpacity) {
    lines.push('push();');
    lines.push(`drawingContext.globalAlpha *= ${roundNum(Math.max(0, Math.min(1, shape.opacity / 100)), 2)};`);
    lines.push(...inner);
    lines.push('pop();');
    return lines;
  }
  return inner;
}

function stripComments(source) {
  let out = '';
  let i = 0;
  let inString = null;

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (inString) {
      out += ch;
      if (ch === '\\' && next !== undefined) {
        out += next;
        i += 2;
        continue;
      }
      if (ch === inString) inString = null;
      i++;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = ch;
      out += ch;
      i++;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i++;
      i += 2;
      continue;
    }

    out += ch;
    i++;
  }

  return out;
}

function extractFunctionBody(source, fnName) {
  const regex = new RegExp(`function\\s+${fnName}\\s*\\(\\s*\\)\\s*\\{`);
  const match = regex.exec(source);
  if (!match) return null;

  let depth = 1;
  let i = match.index + match[0].length;
  const start = i;

  while (i < source.length && depth > 0) {
    if (source[i] === '{') depth++;
    else if (source[i] === '}') depth--;
    i++;
  }

  if (depth !== 0) return null;
  return {
    start: match.index,
    end: i,
    body: source.slice(start, i - 1),
  };
}

function splitArgs(rawArgs) {
  const trimmed = rawArgs.trim();
  if (!trimmed) return [];
  const args = [];
  let current = '';
  let inQuote = null;
  for (let i = 0; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (inQuote) {
      current += ch;
      if (ch === inQuote && trimmed[i - 1] !== '\\') inQuote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inQuote = ch;
      current += ch;
      continue;
    }
    if (ch === ',') {
      args.push(current.trim());
      current = '';
      continue;
    }
    current += ch;
  }
  if (current.trim() !== '') args.push(current.trim());
  return args;
}

function parseNumberLiteral(token) {
  if (!/^[+-]?(\d+(\.\d*)?|\.\d+)$/.test(token)) return null;
  const val = Number(token);
  return Number.isFinite(val) ? val : null;
}

function parseColorArgs(args) {
  if (args.length === 1) {
    const strMatch = /^(['"])(#[0-9a-fA-F]{3}|#[0-9a-fA-F]{6})\1$/.exec(args[0]);
    if (strMatch) return hexToRgb(strMatch[2]);
    const g = parseNumberLiteral(args[0]);
    return g !== null ? normalizeColor([g]) : null;
  }
  if (args.length === 2) {
    const g = parseNumberLiteral(args[0]);
    const a = parseNumberLiteral(args[1]);
    return g !== null && a !== null ? normalizeColor([g, a]) : null;
  }
  if (args.length === 3 || args.length === 4) {
    const nums = args.map(parseNumberLiteral);
    if (nums.some((n) => n === null)) return null;
    return normalizeColor(nums);
  }
  return null;
}

function parseStatements(body) {
  const statements = [];
  const rawList = body.split(/;|\r?\n/);
  for (const raw of rawList) {
    const line = raw.trim();
    if (!line) continue;
    const gaMatch = /^drawingContext\.globalAlpha\s*\*=\s*([+-]?(?:\d+(?:\.\d*)?|\.\d+))$/.exec(line);
    if (gaMatch) {
      statements.push({ name: '__globalAlphaMul', args: [gaMatch[1]] });
      continue;
    }
    const match = /^([a-zA-Z_][a-zA-Z0-9_]*)\s*\((.*)\)$/.exec(line);
    if (!match) return null;
    statements.push({ name: match[1], args: splitArgs(match[2]) });
  }
  return statements;
}

/**
 * Best-effort parser for purely declarative p5.js sketches.
 * Returns { ok: true, model } when the whole sketch maps cleanly to the shape model,
 * or { ok: false } when the code contains arbitrary generative logic (loops, vars, etc.).
 */
export function tryParseP5ToModel(source, fallback = { width: 800, height: 600 }) {
  const stripped = stripComments(source);
  const setupBlock = extractFunctionBody(stripped, 'setup');
  const drawBlock = extractFunctionBody(stripped, 'draw');
  if (!setupBlock || !drawBlock) return { ok: false };

  // Ensure no extra top-level code outside setup() and draw()
  const intervals = [
    [setupBlock.start, setupBlock.end],
    [drawBlock.start, drawBlock.end],
  ].sort((a, b) => a[0] - b[0]);

  if (intervals[0][1] > intervals[1][0]) return { ok: false };

  const outside =
    stripped.slice(0, intervals[0][0]) +
    stripped.slice(intervals[0][1], intervals[1][0]) +
    stripped.slice(intervals[1][1]);
  if (outside.trim().length > 0) return { ok: false };

  const setupStmts = parseStatements(setupBlock.body);
  const drawStmts = parseStatements(drawBlock.body);
  if (!setupStmts || !drawStmts) return { ok: false };

  let width = fallback.width || 800;
  let height = fallback.height || 600;

  for (const stmt of setupStmts) {
    if (stmt.name === 'createCanvas') {
      if (stmt.args.length < 2) return { ok: false };
      const cw = parseNumberLiteral(stmt.args[0]);
      const ch = parseNumberLiteral(stmt.args[1]);
      if (cw === null || ch === null || cw <= 0 || ch <= 0) return { ok: false };
      width = roundNum(cw);
      height = roundNum(ch);
    } else if (stmt.name === 'noLoop' && stmt.args.length === 0) {
      // Allowed
    } else {
      return { ok: false };
    }
  }

  let background = [255, 255, 255];
  let currentFill = [255, 255, 255];
  let currentStroke = [0, 0, 0];
  let currentWeight = 1;
  let activePoints = null;
  let activeHandles = null;
  let activeContours = null;
  let activeContourHandles = null;
  let contourPoints = null;
  let contourHandles = null;
  let txStack = [];
  let curTx = 0;
  let curTy = 0;
  let curRot = 0;
  let curOpacity = 1;
  const shapes = [];
  const applyOpacity = (shape) => {
    const opPct = Math.round(Math.max(0, Math.min(1, curOpacity)) * 100);
    if (opPct < 100) shape.opacity = opPct;
    return shape;
  };

  for (const stmt of drawStmts) {
    switch (stmt.name) {
      case 'background': {
        const c = parseColorArgs(stmt.args);
        if (!c) return { ok: false };
        background = c;
        break;
      }
      case 'fill': {
        const c = parseColorArgs(stmt.args);
        if (!c) return { ok: false };
        currentFill = c;
        break;
      }
      case 'noFill':
        if (stmt.args.length !== 0) return { ok: false };
        currentFill = null;
        break;
      case 'stroke': {
        const c = parseColorArgs(stmt.args);
        if (!c) return { ok: false };
        currentStroke = c;
        break;
      }
      case 'noStroke':
        if (stmt.args.length !== 0) return { ok: false };
        currentStroke = null;
        break;
      case 'strokeWeight': {
        if (stmt.args.length !== 1) return { ok: false };
        const w = parseNumberLiteral(stmt.args[0]);
        if (w === null || w < 0) return { ok: false };
        currentWeight = roundNum(w);
        break;
      }
      case '__globalAlphaMul': {
        const f = parseNumberLiteral(stmt.args[0]);
        if (f === null || f < 0) return { ok: false };
        curOpacity = Math.max(0, Math.min(1, curOpacity * f));
        break;
      }
      case 'push':
        if (stmt.args.length !== 0) return { ok: false };
        txStack.push({ tx: curTx, ty: curTy, rot: curRot, opacity: curOpacity });
        break;
      case 'pop':
        if (stmt.args.length !== 0 || txStack.length === 0) return { ok: false };
        ({ tx: curTx, ty: curTy, rot: curRot, opacity: curOpacity } = txStack.pop());
        break;
      case 'translate': {
        if (stmt.args.length !== 2) return { ok: false };
        const dx = parseNumberLiteral(stmt.args[0]);
        const dy = parseNumberLiteral(stmt.args[1]);
        if (dx === null || dy === null) return { ok: false };
        curTx += dx;
        curTy += dy;
        break;
      }
      case 'rotate': {
        if (stmt.args.length !== 1) return { ok: false };
        const radMatch = /^radians\s*\(\s*([^)]+)\s*\)$/.exec(stmt.args[0]);
        if (radMatch) {
          const deg = parseNumberLiteral(radMatch[1].trim());
          if (deg === null) return { ok: false };
          curRot += deg;
        } else {
          const rad = parseNumberLiteral(stmt.args[0]);
          if (rad === null) return { ok: false };
          curRot += (rad * 180) / Math.PI;
        }
        break;
      }
      case 'point': {
        if (stmt.args.length !== 2) return { ok: false };
        const px = parseNumberLiteral(stmt.args[0]);
        const py = parseNumberLiteral(stmt.args[1]);
        if (px === null || py === null) return { ok: false };
        shapes.push(
          applyOpacity({
            id: nextShapeId(),
            type: 'path',
            points: [[roundNum(px + curTx), roundNum(py + curTy)]],
            closed: false,
            fill: null,
            stroke: currentStroke ? [...currentStroke] : null,
            strokeWeight: currentWeight,
          })
        );
        break;
      }
      case 'circle': {
        if (stmt.args.length !== 3) return { ok: false };
        const nums = stmt.args.map(parseNumberLiteral);
        if (nums.some((n) => n === null)) return { ok: false };
        shapes.push(
          applyOpacity({
            id: nextShapeId(),
            type: 'circle',
            x: roundNum(nums[0] + curTx),
            y: roundNum(nums[1] + curTy),
            d: Math.max(0, nums[2]),
            fill: currentFill ? [...currentFill] : null,
            stroke: currentStroke ? [...currentStroke] : null,
            strokeWeight: currentWeight,
          })
        );
        break;
      }
      case 'ellipse': {
        if (stmt.args.length !== 3 && stmt.args.length !== 4) return { ok: false };
        const nums = stmt.args.map(parseNumberLiteral);
        if (nums.some((n) => n === null)) return { ok: false };
        const elShape = applyOpacity({
          id: nextShapeId(),
          type: 'ellipse',
          x: roundNum(nums[0] + curTx),
          y: roundNum(nums[1] + curTy),
          w: Math.max(0, nums[2]),
          h: Math.max(0, nums[3] ?? nums[2]),
          fill: currentFill ? [...currentFill] : null,
          stroke: currentStroke ? [...currentStroke] : null,
          strokeWeight: currentWeight,
        });
        if (Math.abs(curRot) >= 0.05) elShape.rotation = roundNum(curRot, 1);
        shapes.push(elShape);
        break;
      }
      case 'rect': {
        if (stmt.args.length !== 4) return { ok: false };
        const nums = stmt.args.map(parseNumberLiteral);
        if (nums.some((n) => n === null)) return { ok: false };
        let [x, y, rw, rh] = nums;
        if (rw < 0) {
          x += rw;
          rw = Math.abs(rw);
        }
        if (rh < 0) {
          y += rh;
          rh = Math.abs(rh);
        }
        const rectShape = applyOpacity({
          id: nextShapeId(),
          type: 'rect',
          x: roundNum(x + curTx),
          y: roundNum(y + curTy),
          w: rw,
          h: rh,
          fill: currentFill ? [...currentFill] : null,
          stroke: currentStroke ? [...currentStroke] : null,
          strokeWeight: currentWeight,
        });
        if (Math.abs(curRot) >= 0.05) rectShape.rotation = roundNum(curRot, 1);
        shapes.push(rectShape);
        break;
      }
      case 'line': {
        if (stmt.args.length !== 4) return { ok: false };
        const nums = stmt.args.map(parseNumberLiteral);
        if (nums.some((n) => n === null)) return { ok: false };
        shapes.push(
          applyOpacity({
            id: nextShapeId(),
            type: 'line',
            x1: nums[0],
            y1: nums[1],
            x2: nums[2],
            y2: nums[3],
            fill: null,
            stroke: currentStroke ? [...currentStroke] : null,
            strokeWeight: currentWeight,
          })
        );
        break;
      }
      case 'beginShape':
        if (stmt.args.length !== 0 || activePoints !== null) return { ok: false };
        activePoints = [];
        activeHandles = [];
        activeContours = [];
        activeContourHandles = [];
        contourPoints = null;
        contourHandles = null;
        break;
      case 'beginContour':
        if (activePoints === null || contourPoints !== null || stmt.args.length !== 0) return { ok: false };
        contourPoints = [];
        contourHandles = [];
        break;
      case 'endContour': {
        if (activePoints === null || contourPoints === null || stmt.args.length !== 0) return { ok: false };
        if (contourPoints.length >= 2) {
          const last = contourPoints.length - 1;
          if (Math.hypot(contourPoints[last][0] - contourPoints[0][0], contourPoints[last][1] - contourPoints[0][1]) <= 0.05) {
            if (contourHandles[last]?.in) contourHandles[0].in = contourHandles[last].in;
            contourPoints.pop();
            contourHandles.pop();
          }
        }
        if (contourPoints.length >= 3) {
          activeContours.push(contourPoints);
          activeContourHandles.push(
            hasBezierHandles(contourHandles)
              ? contourHandles.map((h) => (h && (h.in || h.out) ? h : null))
              : null
          );
        }
        contourPoints = null;
        contourHandles = null;
        break;
      }
      case 'vertex': {
        if (activePoints === null || stmt.args.length !== 2) return { ok: false };
        const vx = parseNumberLiteral(stmt.args[0]);
        const vy = parseNumberLiteral(stmt.args[1]);
        if (vx === null || vy === null) return { ok: false };
        const tPts = contourPoints !== null ? contourPoints : activePoints;
        const tH = contourPoints !== null ? contourHandles : activeHandles;
        tPts.push([vx, vy]);
        tH.push({ in: null, out: null });
        break;
      }
      case 'bezierVertex': {
        if (activePoints === null || stmt.args.length !== 6) return { ok: false };
        const nums = stmt.args.map(parseNumberLiteral);
        if (nums.some((n) => n === null)) return { ok: false };
        const tPts = contourPoints !== null ? contourPoints : activePoints;
        const tH = contourPoints !== null ? contourHandles : activeHandles;
        if (tPts.length === 0) return { ok: false };
        tH[tH.length - 1].out = [nums[0], nums[1]];
        tPts.push([nums[4], nums[5]]);
        tH.push({ in: [nums[2], nums[3]], out: null });
        break;
      }
      case 'endShape': {
        if (activePoints === null || contourPoints !== null) return { ok: false };
        let closed = false;
        if (stmt.args.length === 1 && stmt.args[0] === 'CLOSE') {
          closed = true;
        } else if (stmt.args.length !== 0) {
          return { ok: false };
        }
        if (closed && activePoints.length >= 2) {
          const last = activePoints.length - 1;
          if (Math.hypot(activePoints[last][0] - activePoints[0][0], activePoints[last][1] - activePoints[0][1]) <= 0.05) {
            if (activeHandles[last]?.in) activeHandles[0].in = activeHandles[last].in;
            activePoints.pop();
            activeHandles.pop();
          }
        }
        if (activePoints.length > 0) {
          const pShape = applyOpacity({
            id: nextShapeId(),
            type: 'path',
            points: activePoints,
            closed,
            fill: currentFill ? [...currentFill] : null,
            stroke: currentStroke ? [...currentStroke] : null,
            strokeWeight: currentWeight,
          });
          if (hasBezierHandles(activeHandles)) {
            pShape.handles = activeHandles.map((h) => (h && (h.in || h.out) ? h : null));
          }
          if (activeContours.length > 0) {
            pShape.contours = activeContours;
            if (activeContourHandles.some(Boolean)) {
              pShape.contourHandles = activeContourHandles;
            }
          }
          shapes.push(pShape);
        }
        activePoints = null;
        activeHandles = null;
        activeContours = null;
        activeContourHandles = null;
        contourPoints = null;
        contourHandles = null;
        break;
      }
      default:
        return { ok: false };
    }
  }

  if (activePoints !== null || contourPoints !== null) return { ok: false };

  return {
    ok: true,
    model: { width, height, background, shapes },
  };
}
