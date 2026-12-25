import {
  formatP5ColorArgs,
  hexToRgb,
  nextShapeId,
  normalizeColor,
  roundNum,
} from './model.js';

export function modelToP5(model) {
  const w = roundNum(model.width || 800);
  const h = roundNum(model.height || 600);
  const bg = formatP5ColorArgs(model.background || [255, 255, 255]);

  const lines = [
    'function setup() {',
    `  createCanvas(${w}, ${h});`,
    '  noLoop();',
    '}',
    '',
    'function draw() {',
    `  background(${bg});`,
  ];

  for (const shape of model.shapes) {
    lines.push('');
    const block = emitShape(shape);
    for (const line of block) {
      lines.push(`  ${line}`);
    }
  }

  lines.push('}');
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

  if (shape.type === 'line') {
    lines.push('noFill();');
    lines.push(`stroke(${formatP5ColorArgs(shape.stroke || [0, 0, 0])});`);
    lines.push(`strokeWeight(${roundNum(shape.strokeWeight ?? 2)});`);
    lines.push(
      `line(${roundNum(shape.x1)}, ${roundNum(shape.y1)}, ${roundNum(shape.x2)}, ${roundNum(shape.y2)});`
    );
    return lines;
  }

  if (shape.fill) {
    lines.push(`fill(${formatP5ColorArgs(shape.fill)});`);
  } else {
    lines.push('noFill();');
  }

  if (shape.stroke) {
    lines.push(`stroke(${formatP5ColorArgs(shape.stroke)});`);
    lines.push(`strokeWeight(${roundNum(shape.strokeWeight ?? 2)});`);
  } else {
    lines.push('noStroke();');
  }

  switch (shape.type) {
    case 'circle':
      lines.push(`circle(${roundNum(shape.x)}, ${roundNum(shape.y)}, ${roundNum(shape.d)});`);
      break;
    case 'ellipse':
      lines.push(
        `ellipse(${roundNum(shape.x)}, ${roundNum(shape.y)}, ${roundNum(shape.w)}, ${roundNum(shape.h)});`
      );
      break;
    case 'rect':
      lines.push(
        `rect(${roundNum(shape.x)}, ${roundNum(shape.y)}, ${roundNum(shape.w)}, ${roundNum(shape.h)});`
      );
      break;
    case 'path':
      lines.push('beginShape();');
      for (const [px, py] of shape.points || []) {
        lines.push(`vertex(${roundNum(px)}, ${roundNum(py)});`);
      }
      lines.push(shape.closed ? 'endShape(CLOSE);' : 'endShape();');
      break;
  }

  return lines;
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
  const shapes = [];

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
      case 'circle': {
        if (stmt.args.length !== 3) return { ok: false };
        const nums = stmt.args.map(parseNumberLiteral);
        if (nums.some((n) => n === null)) return { ok: false };
        shapes.push({
          id: nextShapeId(),
          type: 'circle',
          x: nums[0],
          y: nums[1],
          d: Math.max(0, nums[2]),
          fill: currentFill ? [...currentFill] : null,
          stroke: currentStroke ? [...currentStroke] : null,
          strokeWeight: currentWeight,
        });
        break;
      }
      case 'ellipse': {
        if (stmt.args.length !== 3 && stmt.args.length !== 4) return { ok: false };
        const nums = stmt.args.map(parseNumberLiteral);
        if (nums.some((n) => n === null)) return { ok: false };
        shapes.push({
          id: nextShapeId(),
          type: 'ellipse',
          x: nums[0],
          y: nums[1],
          w: Math.max(0, nums[2]),
          h: Math.max(0, nums[3] ?? nums[2]),
          fill: currentFill ? [...currentFill] : null,
          stroke: currentStroke ? [...currentStroke] : null,
          strokeWeight: currentWeight,
        });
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
        shapes.push({
          id: nextShapeId(),
          type: 'rect',
          x,
          y,
          w: rw,
          h: rh,
          fill: currentFill ? [...currentFill] : null,
          stroke: currentStroke ? [...currentStroke] : null,
          strokeWeight: currentWeight,
        });
        break;
      }
      case 'line': {
        if (stmt.args.length !== 4) return { ok: false };
        const nums = stmt.args.map(parseNumberLiteral);
        if (nums.some((n) => n === null)) return { ok: false };
        shapes.push({
          id: nextShapeId(),
          type: 'line',
          x1: nums[0],
          y1: nums[1],
          x2: nums[2],
          y2: nums[3],
          fill: null,
          stroke: currentStroke ? [...currentStroke] : null,
          strokeWeight: currentWeight,
        });
        break;
      }
      case 'beginShape':
        if (stmt.args.length !== 0 || activePoints !== null) return { ok: false };
        activePoints = [];
        break;
      case 'vertex': {
        if (activePoints === null || stmt.args.length !== 2) return { ok: false };
        const vx = parseNumberLiteral(stmt.args[0]);
        const vy = parseNumberLiteral(stmt.args[1]);
        if (vx === null || vy === null) return { ok: false };
        activePoints.push([vx, vy]);
        break;
      }
      case 'endShape': {
        if (activePoints === null) return { ok: false };
        let closed = false;
        if (stmt.args.length === 1 && stmt.args[0] === 'CLOSE') {
          closed = true;
        } else if (stmt.args.length !== 0) {
          return { ok: false };
        }
        if (activePoints.length > 0) {
          shapes.push({
            id: nextShapeId(),
            type: 'path',
            points: activePoints,
            closed,
            fill: currentFill ? [...currentFill] : null,
            stroke: currentStroke ? [...currentStroke] : null,
            strokeWeight: currentWeight,
          });
        }
        activePoints = null;
        break;
      }
      default:
        return { ok: false };
    }
  }

  if (activePoints !== null) return { ok: false };

  return {
    ok: true,
    model: { width, height, background, shapes },
  };
}
