import {
  clampByte,
  hexToRgb,
  nextShapeId,
  normalizeColor,
  rgbToHex,
  roundNum,
} from './model.js';

function svgColorAttrs(prefix, color) {
  const norm = normalizeColor(color);
  if (!norm) return `${prefix}="none"`;
  const hex = rgbToHex(norm);
  if (norm.length === 4 && norm[3] < 255) {
    const opacity = roundNum(norm[3] / 255, 2);
    return `${prefix}="${hex}" ${prefix}-opacity="${opacity}"`;
  }
  return `${prefix}="${hex}"`;
}

export function modelToSVG(model) {
  const w = roundNum(model.width || 800);
  const h = roundNum(model.height || 600);
  const bg = rgbToHex(model.background || [255, 255, 255]);

  const lines = [
    `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">`,
    `  <rect width="${w}" height="${h}" fill="${bg}" />`,
  ];

  for (const shape of model.shapes) {
    const fillAttr = shape.type === 'line' ? 'fill="none"' : svgColorAttrs('fill', shape.fill);
    const strokeAttr = svgColorAttrs('stroke', shape.stroke);
    const weightAttr = shape.stroke ? ` stroke-width="${roundNum(shape.strokeWeight ?? 2)}"` : '';

    switch (shape.type) {
      case 'circle':
        lines.push(
          `  <circle cx="${roundNum(shape.x)}" cy="${roundNum(shape.y)}" r="${roundNum(shape.d / 2)}" ${fillAttr} ${strokeAttr}${weightAttr} />`
        );
        break;
      case 'ellipse': {
        const rot = Number(shape.rotation) || 0;
        const tfAttr =
          Math.abs(rot) >= 0.05
            ? ` transform="rotate(${roundNum(rot, 1)} ${roundNum(shape.x)} ${roundNum(shape.y)})"`
            : '';
        lines.push(
          `  <ellipse cx="${roundNum(shape.x)}" cy="${roundNum(shape.y)}" rx="${roundNum(shape.w / 2)}" ry="${roundNum(shape.h / 2)}" ${fillAttr} ${strokeAttr}${weightAttr}${tfAttr} />`
        );
        break;
      }
      case 'rect': {
        const rot = Number(shape.rotation) || 0;
        const cx = shape.x + shape.w / 2;
        const cy = shape.y + shape.h / 2;
        const tfAttr =
          Math.abs(rot) >= 0.05
            ? ` transform="rotate(${roundNum(rot, 1)} ${roundNum(cx)} ${roundNum(cy)})"`
            : '';
        lines.push(
          `  <rect x="${roundNum(shape.x)}" y="${roundNum(shape.y)}" width="${roundNum(shape.w)}" height="${roundNum(shape.h)}" ${fillAttr} ${strokeAttr}${weightAttr}${tfAttr} />`
        );
        break;
      }
      case 'line':
        lines.push(
          `  <line x1="${roundNum(shape.x1)}" y1="${roundNum(shape.y1)}" x2="${roundNum(shape.x2)}" y2="${roundNum(shape.y2)}" ${strokeAttr}${weightAttr} stroke-linecap="round" />`
        );
        break;
      case 'path': {
        const rawPts = shape.points || [];
        if (rawPts.length === 1) {
          const [px, py] = rawPts[0];
          const ptStrokeAttr = shape.stroke
            ? strokeAttr
            : svgColorAttrs('stroke', shape.fill || [255, 255, 255]);
          const ptWeight = roundNum(Math.max(2, shape.strokeWeight ?? 2));
          lines.push(
            `  <polyline points="${roundNum(px)},${roundNum(py)} ${roundNum(px)},${roundNum(py)}" fill="none" ${ptStrokeAttr} stroke-width="${ptWeight}" stroke-linecap="round" stroke-linejoin="round" />`
          );
        } else {
          const pts = rawPts.map(([x, y]) => `${roundNum(x)},${roundNum(y)}`).join(' ');
          const tag = shape.closed ? 'polygon' : 'polyline';
          lines.push(
            `  <${tag} points="${pts}" ${fillAttr} ${strokeAttr}${weightAttr} stroke-linecap="round" stroke-linejoin="round" />`
          );
        }
        break;
      }
    }
  }

  lines.push('</svg>');
  return lines.join('\n') + '\n';
}

const NAMED_COLORS = {
  black: [0, 0, 0],
  white: [255, 255, 255],
  red: [255, 0, 0],
  green: [0, 128, 0],
  blue: [0, 0, 255],
  yellow: [255, 255, 0],
  orange: [255, 165, 0],
  purple: [128, 0, 128],
  pink: [255, 192, 203],
  cyan: [0, 255, 255],
  magenta: [255, 0, 255],
  gray: [128, 128, 128],
  grey: [128, 128, 128],
};

function parseCssColor(raw, opacityRaw) {
  if (!raw) return undefined;
  const val = raw.trim().toLowerCase();
  if (val === 'none' || val === 'transparent') return null;

  let rgb = null;
  if (val.startsWith('#')) {
    rgb = hexToRgb(val);
  } else if (NAMED_COLORS[val]) {
    rgb = [...NAMED_COLORS[val]];
  } else {
    const rgbMatch = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)$/.exec(val);
    if (rgbMatch) {
      rgb = [clampByte(rgbMatch[1]), clampByte(rgbMatch[2]), clampByte(rgbMatch[3])];
      if (rgbMatch[4] !== undefined) {
        const a = clampByte(Number(rgbMatch[4]) * 255);
        if (a < 255) rgb.push(a);
      }
    }
  }

  if (!rgb) return undefined;
  if (opacityRaw !== null && opacityRaw !== undefined && opacityRaw !== '') {
    const op = Number(opacityRaw);
    if (Number.isFinite(op) && op < 1) {
      rgb = [rgb[0], rgb[1], rgb[2], clampByte(op * 255)];
    }
  }
  return rgb;
}

function parseStyleMap(el) {
  const map = {};
  const styleAttr = el.getAttribute('style') || '';
  for (const decl of styleAttr.split(';')) {
    const idx = decl.indexOf(':');
    if (idx === -1) continue;
    const key = decl.slice(0, idx).trim().toLowerCase();
    const val = decl.slice(idx + 1).trim();
    if (key) map[key] = val;
  }
  return map;
}

function readAttr(el, styleMap, name, fallback = null) {
  if (styleMap[name] !== undefined) return styleMap[name];
  const val = el.getAttribute(name);
  return val !== null ? val : fallback;
}

function readNum(el, name, fallback = 0) {
  const raw = el.getAttribute(name);
  if (raw === null) return fallback;
  const parsed = parseFloat(raw);
  return Number.isFinite(parsed) ? roundNum(parsed) : fallback;
}

function parsePointsAttr(raw) {
  if (!raw) return [];
  const nums = raw.match(/[+-]?(?:\d+\.?\d*|\.\d+)/g);
  if (!nums) return [];
  const pts = [];
  for (let i = 0; i + 1 < nums.length; i += 2) {
    pts.push([roundNum(Number(nums[i])), roundNum(Number(nums[i + 1]))]);
  }
  return pts;
}

function parseSimplePathD(d) {
  if (!d) return null;
  const tokens = d.match(/[a-zA-Z]|[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?/gi);
  if (!tokens) return null;

  const points = [];
  let closed = false;
  let cmd = null;
  let i = 0;
  let cx = 0;
  let cy = 0;

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') {
        closed = true;
      }
      continue;
    }

    const num = () => Number(tokens[i++]);
    if (cmd === 'M' || cmd === 'L') {
      if (i + 1 >= tokens.length) break;
      cx = num();
      cy = num();
      points.push([roundNum(cx), roundNum(cy)]);
      if (cmd === 'M') cmd = 'L';
    } else if (cmd === 'm' || cmd === 'l') {
      if (i + 1 >= tokens.length) break;
      cx += num();
      cy += num();
      points.push([roundNum(cx), roundNum(cy)]);
      if (cmd === 'm') cmd = 'l';
    } else if (cmd === 'H') {
      cx = num();
      points.push([roundNum(cx), roundNum(cy)]);
    } else if (cmd === 'h') {
      cx += num();
      points.push([roundNum(cx), roundNum(cy)]);
    } else if (cmd === 'V') {
      cy = num();
      points.push([roundNum(cx), roundNum(cy)]);
    } else if (cmd === 'v') {
      cy += num();
      points.push([roundNum(cx), roundNum(cy)]);
    } else {
      // Unsupported curve command (C, Q, A, etc.)
      return null;
    }
  }

  return points.length > 0 ? { points, closed } : null;
}

function parseRotateTransform(el) {
  const tf = el.getAttribute('transform') || '';
  const m = /rotate\(\s*([+-]?(?:\d+\.?\d*|\.\d+))(?:\s*[, ]\s*[+-]?(?:\d+\.?\d*|\.\d+)\s*[, ]\s*[+-]?(?:\d+\.?\d*|\.\d+))?\s*\)/i.exec(tf);
  if (!m) return 0;
  const deg = Number(m[1]);
  return Number.isFinite(deg) ? roundNum(deg, 1) : 0;
}

export function svgToModel(svgText, fallback = { width: 800, height: 600 }) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(svgText, 'image/svg+xml');
  const parseError = doc.querySelector('parsererror');
  if (parseError) {
    return { ok: false, error: 'Invalid SVG XML syntax.' };
  }

  const svg = doc.documentElement;
  if (!svg || svg.tagName.toLowerCase() !== 'svg') {
    return { ok: false, error: 'Root element must be <svg>.' };
  }

  let width = fallback.width || 800;
  let height = fallback.height || 600;
  const viewBox = svg.getAttribute('viewBox');
  if (viewBox) {
    const parts = viewBox.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts[2] > 0 && parts[3] > 0) {
      width = roundNum(parts[2]);
      height = roundNum(parts[3]);
    }
  } else {
    const wAttr = parseFloat(svg.getAttribute('width') || '');
    const hAttr = parseFloat(svg.getAttribute('height') || '');
    if (Number.isFinite(wAttr) && wAttr > 0) width = roundNum(wAttr);
    if (Number.isFinite(hAttr) && hAttr > 0) height = roundNum(hAttr);
  }

  let background = [255, 255, 255];
  const shapes = [];
  const children = Array.from(svg.children);

  for (let idx = 0; idx < children.length; idx++) {
    const el = children[idx];
    const tag = el.tagName.toLowerCase();
    const styleMap = parseStyleMap(el);

    const fillRaw = readAttr(el, styleMap, 'fill', null);
    const fillOpacity = readAttr(el, styleMap, 'fill-opacity', null);
    const parsedFill = parseCssColor(fillRaw, fillOpacity);
    const fill = parsedFill === undefined ? [0, 0, 0] : parsedFill;

    const strokeRaw = readAttr(el, styleMap, 'stroke', null);
    const strokeOpacity = readAttr(el, styleMap, 'stroke-opacity', null);
    const parsedStroke = parseCssColor(strokeRaw, strokeOpacity);
    const stroke = parsedStroke === undefined ? null : parsedStroke;

    const weightRaw = readAttr(el, styleMap, 'stroke-width', '1');
    const strokeWeight = Math.max(0, roundNum(parseFloat(weightRaw) || 1));

    if (tag === 'rect') {
      const x = readNum(el, 'x', 0);
      const y = readNum(el, 'y', 0);
      const w = readNum(el, 'width', 0);
      const h = readNum(el, 'height', 0);
      if (idx === 0 && x === 0 && y === 0 && w === width && h === height && !stroke && fill) {
        background = fill;
        continue;
      }
      const rShape = { id: nextShapeId(), type: 'rect', x, y, w, h, fill, stroke, strokeWeight };
      const rRot = parseRotateTransform(el);
      if (Math.abs(rRot) >= 0.05) rShape.rotation = rRot;
      shapes.push(rShape);
    } else if (tag === 'circle') {
      const cx = readNum(el, 'cx', 0);
      const cy = readNum(el, 'cy', 0);
      const r = readNum(el, 'r', 0);
      shapes.push({
        id: nextShapeId(),
        type: 'circle',
        x: cx,
        y: cy,
        d: roundNum(r * 2),
        fill,
        stroke,
        strokeWeight,
      });
    } else if (tag === 'ellipse') {
      const cx = readNum(el, 'cx', 0);
      const cy = readNum(el, 'cy', 0);
      const rx = readNum(el, 'rx', 0);
      const ry = readNum(el, 'ry', 0);
      const eShape = {
        id: nextShapeId(),
        type: 'ellipse',
        x: cx,
        y: cy,
        w: roundNum(rx * 2),
        h: roundNum(ry * 2),
        fill,
        stroke,
        strokeWeight,
      };
      const eRot = parseRotateTransform(el);
      if (Math.abs(eRot) >= 0.05) eShape.rotation = eRot;
      shapes.push(eShape);
    } else if (tag === 'line') {
      shapes.push({
        id: nextShapeId(),
        type: 'line',
        x1: readNum(el, 'x1', 0),
        y1: readNum(el, 'y1', 0),
        x2: readNum(el, 'x2', 0),
        y2: readNum(el, 'y2', 0),
        fill: null,
        stroke: stroke || [0, 0, 0],
        strokeWeight,
      });
    } else if (tag === 'polyline' || tag === 'polygon') {
      let points = parsePointsAttr(el.getAttribute('points'));
      if (
        tag === 'polyline' &&
        points.length === 2 &&
        points[0][0] === points[1][0] &&
        points[0][1] === points[1][1]
      ) {
        points = [points[0]];
      }
      if (points.length > 0) {
        shapes.push({
          id: nextShapeId(),
          type: 'path',
          points,
          closed: tag === 'polygon',
          fill,
          stroke,
          strokeWeight,
        });
      }
    } else if (tag === 'path') {
      const parsed = parseSimplePathD(el.getAttribute('d'));
      if (!parsed) {
        return { ok: false, error: 'Unsupported SVG <path> command (use M, L, H, V, Z).' };
      }
      shapes.push({
        id: nextShapeId(),
        type: 'path',
        points: parsed.points,
        closed: parsed.closed,
        fill,
        stroke,
        strokeWeight,
      });
    }
  }

  return {
    ok: true,
    model: { width, height, background, shapes },
  };
}
