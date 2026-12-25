let idCounter = 1;

export function nextShapeId(prefix = 's') {
  return `${prefix}-${idCounter++}`;
}

export function roundNum(value, decimals = 1) {
  const factor = 10 ** decimals;
  const rounded = Math.round(value * factor) / factor;
  return Object.is(rounded, -0) ? 0 : rounded;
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

export function cloneShape(shape) {
  return {
    ...shape,
    fill: shape.fill ? [...shape.fill] : null,
    stroke: shape.stroke ? [...shape.stroke] : null,
    points: shape.points ? shape.points.map(([x, y]) => [x, y]) : undefined,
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

export function createEmptyModel(width = 800, height = 600) {
  return {
    width,
    height,
    background: [0, 0, 0],
    shapes: [],
  };
}

export function createStarterModel() {
  return {
    width: 800,
    height: 600,
    background: [0, 0, 0],
    shapes: [
      {
        id: nextShapeId(),
        type: 'circle',
        x: 270,
        y: 285,
        d: 210,
        fill: null,
        stroke: [255, 255, 255],
        strokeWeight: 3,
      },
      {
        id: nextShapeId(),
        type: 'circle',
        x: 270,
        y: 285,
        d: 96,
        fill: [224, 71, 91],
        stroke: null,
        strokeWeight: 2,
      },
      {
        id: nextShapeId(),
        type: 'rect',
        x: 375,
        y: 180,
        w: 190,
        h: 190,
        fill: [255, 255, 255],
        stroke: null,
        strokeWeight: 2,
      },
      {
        id: nextShapeId(),
        type: 'path',
        points: [
          [400, 395],
          [500, 215],
          [600, 395],
        ],
        closed: true,
        fill: [0, 0, 0],
        stroke: [255, 255, 255],
        strokeWeight: 3,
      },
      {
        id: nextShapeId(),
        type: 'line',
        x1: 145,
        y1: 455,
        x2: 655,
        y2: 455,
        fill: null,
        stroke: [255, 255, 255],
        strokeWeight: 3,
      },
    ],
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

export function getShapeBounds(shape) {
  switch (shape.type) {
    case 'circle': {
      const r = shape.d / 2;
      return { x: shape.x - r, y: shape.y - r, w: shape.d, h: shape.d };
    }
    case 'ellipse':
      return { x: shape.x - shape.w / 2, y: shape.y - shape.h / 2, w: shape.w, h: shape.h };
    case 'rect':
      return { x: shape.x, y: shape.y, w: shape.w, h: shape.h };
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
      for (const [px, py] of shape.points) {
        if (px < minX) minX = px;
        if (py < minY) minY = py;
        if (px > maxX) maxX = px;
        if (py > maxY) maxY = py;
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
      };
    default:
      return shape;
  }
}

/**
 * Resizes a shape cleanly using a corner handle ('nw' | 'ne' | 'se' | 'sw')
 * or endpoint handle ('p1' | 'p2' for line) relative to the original shape.
 */
export function resizeShapeByHandle(orig, handle, pt, { shiftKey = false } = {}) {
  if (orig.type === 'line') {
    if (handle === 'p1') {
      return { ...orig, x1: roundNum(pt.x, 0), y1: roundNum(pt.y, 0) };
    }
    if (handle === 'p2') {
      return { ...orig, x2: roundNum(pt.x, 0), y2: roundNum(pt.y, 0) };
    }
    return orig;
  }

  if (orig.type === 'circle') {
    const r = Math.max(4, Math.hypot(pt.x - orig.x, pt.y - orig.y));
    return { ...orig, d: roundNum(r * 2, 0) };
  }

  if (orig.type === 'ellipse') {
    let rx = Math.max(4, Math.abs(pt.x - orig.x));
    let ry = Math.max(4, Math.abs(pt.y - orig.y));
    if (shiftKey) {
      const m = Math.max(rx, ry);
      rx = m;
      ry = m;
    }
    return { ...orig, w: roundNum(rx * 2, 0), h: roundNum(ry * 2, 0) };
  }

  if (orig.type === 'rect') {
    const anchorX = handle.includes('w') ? orig.x + orig.w : orig.x;
    const anchorY = handle.includes('n') ? orig.y + orig.h : orig.y;
    let dx = pt.x - anchorX;
    let dy = pt.y - anchorY;
    if (shiftKey) {
      const size = Math.max(Math.abs(dx), Math.abs(dy));
      dx = dx < 0 ? -size : size;
      dy = dy < 0 ? -size : size;
    }
    const x = Math.min(anchorX, anchorX + dx);
    const y = Math.min(anchorY, anchorY + dy);
    const w = Math.max(6, Math.abs(dx));
    const h = Math.max(6, Math.abs(dy));
    return {
      ...orig,
      x: roundNum(x, 0),
      y: roundNum(y, 0),
      w: roundNum(w, 0),
      h: roundNum(h, 0),
    };
  }

  if (orig.type === 'path') {
    const b = getShapeBounds(orig);
    if (b.w < 1 && b.h < 1) return orig;
    const anchorX = handle.includes('w') ? b.x + b.w : b.x;
    const anchorY = handle.includes('n') ? b.y + b.h : b.y;
    const origW = Math.max(1, b.w);
    const origH = Math.max(1, b.h);
    let sx = Math.abs(pt.x - anchorX) / origW;
    let sy = Math.abs(pt.y - anchorY) / origH;
    sx = Math.max(0.1, sx);
    sy = Math.max(0.1, sy);
    if (shiftKey) {
      const uni = Math.max(sx, sy);
      sx = uni;
      sy = uni;
    }
    const signX = pt.x < anchorX ? -1 : 1;
    const signY = pt.y < anchorY ? -1 : 1;
    const origSignX = handle.includes('w') ? -1 : 1;
    const origSignY = handle.includes('n') ? -1 : 1;
    return {
      ...orig,
      points: orig.points.map(([px, py]) => [
        roundNum(anchorX + (px - anchorX) * sx * (signX * origSignX), 0),
        roundNum(anchorY + (py - anchorY) * sy * (signY * origSignY), 0),
      ]),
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
      if (shape.fill) return dist <= r + strokeTol * 0.5;
      return Math.abs(dist - r) <= strokeTol;
    }
    case 'ellipse': {
      const rx = Math.max(shape.w / 2, 1);
      const ry = Math.max(shape.h / 2, 1);
      const norm = ((px - shape.x) ** 2) / (rx ** 2) + ((py - shape.y) ** 2) / (ry ** 2);
      if (shape.fill) return norm <= 1.15;
      return Math.abs(Math.sqrt(norm) - 1) * Math.min(rx, ry) <= strokeTol;
    }
    case 'rect': {
      const inside =
        px >= shape.x - strokeTol * 0.4 &&
        px <= shape.x + shape.w + strokeTol * 0.4 &&
        py >= shape.y - strokeTol * 0.4 &&
        py <= shape.y + shape.h + strokeTol * 0.4;
      if (!inside) return false;
      if (shape.fill) return true;
      const nearLeft = Math.abs(px - shape.x) <= strokeTol;
      const nearRight = Math.abs(px - (shape.x + shape.w)) <= strokeTol;
      const nearTop = Math.abs(py - shape.y) <= strokeTol;
      const nearBottom = Math.abs(py - (shape.y + shape.h)) <= strokeTol;
      return nearLeft || nearRight || nearTop || nearBottom;
    }
    case 'line':
      return distToSegment(px, py, shape.x1, shape.y1, shape.x2, shape.y2) <= strokeTol;
    case 'path': {
      const pts = shape.points || [];
      if (pts.length === 0) return false;
      if (pts.length === 1) return Math.hypot(px - pts[0][0], py - pts[0][1]) <= strokeTol;
      if (shape.closed && shape.fill && pts.length >= 3 && pointInPolygon(px, py, pts)) {
        return true;
      }
      const segCount = shape.closed ? pts.length : pts.length - 1;
      for (let i = 0; i < segCount; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if (distToSegment(px, py, a[0], a[1], b[0], b[1]) <= strokeTol) return true;
      }
      return false;
    }
    default:
      return false;
  }
}

export function hitTestShapes(shapes, px, py) {
  for (let i = shapes.length - 1; i >= 0; i--) {
    if (hitTestShape(shapes[i], px, py)) return shapes[i];
  }
  return null;
}
