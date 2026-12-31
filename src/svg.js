import {
  clampByte,
  getGradientStops,
  getTextLocalBox,
  hasBezierHandles,
  hexToRgb,
  nextShapeId,
  normalizeColor,
  pathHasCurves,
  rgbToHex,
  roundNum,
} from './model.js';
import { getGoogleFontsImportForModel } from './fonts.js';

function escapeXml(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildContourPathD(points, contours = [], closed = true, handles = null, contourHandles = null) {
  const ring = (pts, hList, closeRing) => {
    if (!pts || pts.length === 0) return '';
    const hasCurves = hasBezierHandles(hList);
    if (!hasCurves) {
      const segs = pts.map(([x, y], i) => `${i === 0 ? 'M' : 'L'}${roundNum(x)},${roundNum(y)}`).join(' ');
      return closeRing ? `${segs} Z` : segs;
    }
    const parts = [`M${roundNum(pts[0][0])},${roundNum(pts[0][1])}`];
    for (let i = 1; i < pts.length; i++) {
      const prevH = hList?.[i - 1];
      const currH = hList?.[i];
      if (prevH?.out || currH?.in) {
        const c1 = prevH?.out || pts[i - 1];
        const c2 = currH?.in || pts[i];
        parts.push(
          `C${roundNum(c1[0])},${roundNum(c1[1])} ${roundNum(c2[0])},${roundNum(c2[1])} ${roundNum(pts[i][0])},${roundNum(pts[i][1])}`
        );
      } else {
        parts.push(`L${roundNum(pts[i][0])},${roundNum(pts[i][1])}`);
      }
    }
    if (closeRing && pts.length >= 2) {
      const lastH = hList?.[pts.length - 1];
      const firstH = hList?.[0];
      if (lastH?.out || firstH?.in) {
        const c1 = lastH?.out || pts[pts.length - 1];
        const c2 = firstH?.in || pts[0];
        parts.push(
          `C${roundNum(c1[0])},${roundNum(c1[1])} ${roundNum(c2[0])},${roundNum(c2[1])} ${roundNum(pts[0][0])},${roundNum(pts[0][1])}`
        );
      }
      parts.push('Z');
    }
    return parts.join(' ');
  };
  const parts = [ring(points, handles, closed)];
  for (let ci = 0; ci < (contours || []).length; ci++) {
    const c = contours[ci];
    if (c && c.length >= 3) parts.push(ring(c, contourHandles?.[ci] || null, true));
  }
  return parts.filter(Boolean).join(' ');
}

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

  const defs = [];
  const gFontUrl = getGoogleFontsImportForModel(model.shapes);
  if (gFontUrl) {
    defs.push(`    <style>@import url('${escapeXml(gFontUrl)}');</style>`);
  }
  let gradSeq = 1;
  const bodyLines = [];
  const registerGradient = (g) => {
    if (!g) return null;
    const stops = getGradientStops(g);
    if (stops.length < 2) return null;
    const id = `grad-${gradSeq++}`;
    const stopLines = stops.map(
      (st) => `      <stop offset="${roundNum(st.pos * 100, 1)}%" stop-color="${escapeXml(st.color)}" />`
    );
    if (g.type === 'radial') {
      defs.push(`    <radialGradient id="${id}" cx="50%" cy="50%" r="50%">`, ...stopLines, `    </radialGradient>`);
    } else {
      const rad = ((Number(g.angle) || 0) * Math.PI) / 180;
      const x1 = roundNum(50 - Math.cos(rad) * 50, 1);
      const y1 = roundNum(50 - Math.sin(rad) * 50, 1);
      const x2 = roundNum(50 + Math.cos(rad) * 50, 1);
      const y2 = roundNum(50 + Math.sin(rad) * 50, 1);
      defs.push(
        `    <linearGradient id="${id}" x1="${x1}%" y1="${y1}%" x2="${x2}%" y2="${y2}%">`,
        ...stopLines,
        `    </linearGradient>`
      );
    }
    return id;
  };

  const emitSvgShape = (shape, indent = '  ') => {
    const gradId = shape.type !== 'line' ? registerGradient(shape.gradient) : null;
    const fillAttr =
      shape.type === 'line'
        ? 'fill="none"'
        : gradId
        ? `fill="url(#${gradId})"`
        : svgColorAttrs('fill', shape.fill);
    const strokeAttr = svgColorAttrs('stroke', shape.stroke);
    const weightAttr = shape.stroke ? ` stroke-width="${roundNum(shape.strokeWeight ?? 2)}"` : '';
    const opAttr =
      shape.opacity != null && Number(shape.opacity) < 100
        ? ` opacity="${roundNum(Math.max(0, Math.min(1, shape.opacity / 100)), 2)}"`
        : '';
    const dispAttr = shape.hidden ? ' display="none"' : '';
    const extra = `${opAttr}${dispAttr}`;

    switch (shape.type) {
      case 'circle':
        bodyLines.push(
          `${indent}<circle cx="${roundNum(shape.x)}" cy="${roundNum(shape.y)}" r="${roundNum(shape.d / 2)}" ${fillAttr} ${strokeAttr}${weightAttr}${extra} />`
        );
        break;
      case 'ellipse': {
        const rot = Number(shape.rotation) || 0;
        const tfAttr =
          Math.abs(rot) >= 0.05
            ? ` transform="rotate(${roundNum(rot, 1)} ${roundNum(shape.x)} ${roundNum(shape.y)})"`
            : '';
        bodyLines.push(
          `${indent}<ellipse cx="${roundNum(shape.x)}" cy="${roundNum(shape.y)}" rx="${roundNum(shape.w / 2)}" ry="${roundNum(shape.h / 2)}" ${fillAttr} ${strokeAttr}${weightAttr}${tfAttr}${extra} />`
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
        bodyLines.push(
          `${indent}<rect x="${roundNum(shape.x)}" y="${roundNum(shape.y)}" width="${roundNum(shape.w)}" height="${roundNum(shape.h)}" ${fillAttr} ${strokeAttr}${weightAttr}${tfAttr}${extra} />`
        );
        break;
      }
      case 'line':
        bodyLines.push(
          `${indent}<line x1="${roundNum(shape.x1)}" y1="${roundNum(shape.y1)}" x2="${roundNum(shape.x2)}" y2="${roundNum(shape.y2)}" ${strokeAttr}${weightAttr} stroke-linecap="round"${extra} />`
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
          bodyLines.push(
            `${indent}<polyline points="${roundNum(px)},${roundNum(py)} ${roundNum(px)},${roundNum(py)}" fill="none" ${ptStrokeAttr} stroke-width="${ptWeight}" stroke-linecap="round" stroke-linejoin="round"${extra} />`
          );
        } else if (shape.contours?.length || pathHasCurves(shape)) {
          const d = buildContourPathD(rawPts, shape.contours, Boolean(shape.closed), shape.handles, shape.contourHandles);
          const ruleAttr = shape.contours?.length ? ' fill-rule="evenodd"' : '';
          bodyLines.push(
            `${indent}<path d="${d}"${ruleAttr} ${fillAttr} ${strokeAttr}${weightAttr} stroke-linecap="round" stroke-linejoin="round"${extra} />`
          );
        } else {
          const pts = rawPts.map(([x, y]) => `${roundNum(x)},${roundNum(y)}`).join(' ');
          const tag = shape.closed ? 'polygon' : 'polyline';
          bodyLines.push(
            `${indent}<${tag} points="${pts}" ${fillAttr} ${strokeAttr}${weightAttr} stroke-linecap="round" stroke-linejoin="round"${extra} />`
          );
        }
        break;
      }
      case 'text': {
        const lb = getTextLocalBox(shape);
        const fSize = Math.max(8, roundNum(Number(shape.fontSize) || 64, 1));
        const fWeight = Number(shape.fontWeight) >= 600 || shape.fontWeight === 'bold' ? 700 : 400;
        const fFam = shape.fontFamily || 'Inter';
        const anchor = shape.align === 'center' ? 'middle' : shape.align === 'right' ? 'end' : 'start';
        const lSpace = Number(shape.letterSpacing) || 0;
        const lsAttr = lSpace !== 0 ? ` letter-spacing="${roundNum(lSpace, 1)}"` : '';
        const rot = Number(shape.rotation) || 0;
        const tfAttr =
          Math.abs(rot) >= 0.05
            ? ` transform="rotate(${roundNum(rot, 1)} ${roundNum(lb.cx)} ${roundNum(lb.cy)})"`
            : '';
        const baseAttrs = `x="${roundNum(shape.x)}" y="${roundNum(shape.y)}" font-family="${escapeXml(fFam)}, sans-serif" font-size="${fSize}" font-weight="${fWeight}" text-anchor="${anchor}" dominant-baseline="text-before-edge"${lsAttr} ${fillAttr} ${strokeAttr}${weightAttr}${tfAttr}${extra}`;
        if (lb.lines.length <= 1) {
          bodyLines.push(`${indent}<text ${baseAttrs}>${escapeXml(lb.lines[0] || '')}</text>`);
        } else {
          const tspans = lb.lines
            .map((line, li) =>
              li === 0
                ? `<tspan x="${roundNum(shape.x)}">${escapeXml(line)}</tspan>`
                : `<tspan x="${roundNum(shape.x)}" dy="${roundNum(lb.lh, 1)}">${escapeXml(line)}</tspan>`
            )
            .join('');
          bodyLines.push(`${indent}<text ${baseAttrs}>${tspans}</text>`);
        }
        break;
      }
    }
  };

  let idx = 0;
  while (idx < model.shapes.length) {
    const gid = model.shapes[idx].groupId;
    if (gid) {
      let end = idx + 1;
      while (end < model.shapes.length && model.shapes[end].groupId === gid) end++;
      bodyLines.push(`  <g data-group="${gid}">`);
      for (let k = idx; k < end; k++) emitSvgShape(model.shapes[k], '    ');
      bodyLines.push('  </g>');
      idx = end;
    } else {
      emitSvgShape(model.shapes[idx], '  ');
      idx++;
    }
  }

  if (defs.length > 0) {
    lines.push('  <defs>', ...defs, '  </defs>');
  }
  lines.push(...bodyLines);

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

  const subpaths = [];
  let current = null;
  let cmd = null;
  let lastCmd = null;
  let lastCtrl2 = null;
  let i = 0;
  let cx = 0;
  let cy = 0;

  const ensureSubpath = () => {
    if (!current) {
      current = { points: [[roundNum(cx), roundNum(cy)]], handles: [{ in: null, out: null }], closed: false };
      subpaths.push(current);
    }
  };

  while (i < tokens.length) {
    if (/^[a-zA-Z]$/.test(tokens[i])) {
      cmd = tokens[i++];
      if (cmd === 'Z' || cmd === 'z') {
        if (current) current.closed = true;
        lastCtrl2 = null;
        lastCmd = cmd;
      }
      continue;
    }

    const num = () => Number(tokens[i++]);
    if (cmd === 'M') {
      if (i + 1 >= tokens.length) break;
      cx = num();
      cy = num();
      current = { points: [[roundNum(cx), roundNum(cy)]], handles: [{ in: null, out: null }], closed: false };
      subpaths.push(current);
      lastCtrl2 = null;
      lastCmd = cmd;
      cmd = 'L';
    } else if (cmd === 'm') {
      if (i + 1 >= tokens.length) break;
      cx += num();
      cy += num();
      current = { points: [[roundNum(cx), roundNum(cy)]], handles: [{ in: null, out: null }], closed: false };
      subpaths.push(current);
      lastCtrl2 = null;
      lastCmd = cmd;
      cmd = 'l';
    } else if (cmd === 'L' || cmd === 'l') {
      if (i + 1 >= tokens.length) break;
      ensureSubpath();
      if (cmd === 'L') {
        cx = num();
        cy = num();
      } else {
        cx += num();
        cy += num();
      }
      current.points.push([roundNum(cx), roundNum(cy)]);
      current.handles.push({ in: null, out: null });
      lastCtrl2 = null;
      lastCmd = cmd;
    } else if (cmd === 'H') {
      cx = num();
      if (current) {
        current.points.push([roundNum(cx), roundNum(cy)]);
        current.handles.push({ in: null, out: null });
      }
      lastCtrl2 = null;
      lastCmd = cmd;
    } else if (cmd === 'h') {
      cx += num();
      if (current) {
        current.points.push([roundNum(cx), roundNum(cy)]);
        current.handles.push({ in: null, out: null });
      }
      lastCtrl2 = null;
      lastCmd = cmd;
    } else if (cmd === 'V') {
      cy = num();
      if (current) {
        current.points.push([roundNum(cx), roundNum(cy)]);
        current.handles.push({ in: null, out: null });
      }
      lastCtrl2 = null;
      lastCmd = cmd;
    } else if (cmd === 'v') {
      cy += num();
      if (current) {
        current.points.push([roundNum(cx), roundNum(cy)]);
        current.handles.push({ in: null, out: null });
      }
      lastCtrl2 = null;
      lastCmd = cmd;
    } else if (cmd === 'C' || cmd === 'c') {
      if (i + 5 >= tokens.length) break;
      ensureSubpath();
      const ox = cmd === 'c' ? cx : 0;
      const oy = cmd === 'c' ? cy : 0;
      const x1 = num() + ox;
      const y1 = num() + oy;
      const x2 = num() + ox;
      const y2 = num() + oy;
      cx = num() + ox;
      cy = num() + oy;
      current.handles[current.handles.length - 1].out = [roundNum(x1), roundNum(y1)];
      current.points.push([roundNum(cx), roundNum(cy)]);
      current.handles.push({ in: [roundNum(x2), roundNum(y2)], out: null });
      lastCtrl2 = [x2, y2];
      lastCmd = cmd;
    } else if (cmd === 'S' || cmd === 's') {
      if (i + 3 >= tokens.length) break;
      ensureSubpath();
      const ox = cmd === 's' ? cx : 0;
      const oy = cmd === 's' ? cy : 0;
      const prevWasCubic = lastCmd === 'C' || lastCmd === 'c' || lastCmd === 'S' || lastCmd === 's';
      const x1 = prevWasCubic && lastCtrl2 ? 2 * cx - lastCtrl2[0] : cx;
      const y1 = prevWasCubic && lastCtrl2 ? 2 * cy - lastCtrl2[1] : cy;
      const x2 = num() + ox;
      const y2 = num() + oy;
      cx = num() + ox;
      cy = num() + oy;
      current.handles[current.handles.length - 1].out = [roundNum(x1), roundNum(y1)];
      current.points.push([roundNum(cx), roundNum(cy)]);
      current.handles.push({ in: [roundNum(x2), roundNum(y2)], out: null });
      lastCtrl2 = [x2, y2];
      lastCmd = cmd;
    } else {
      return null;
    }
  }

  const normalizeSubpath = (sp) => {
    const pts = sp.points;
    const handles = sp.handles;
    if (sp.closed && pts.length >= 2) {
      const last = pts.length - 1;
      if (Math.hypot(pts[last][0] - pts[0][0], pts[last][1] - pts[0][1]) <= 0.05) {
        if (handles[last]?.in) handles[0].in = handles[last].in;
        pts.pop();
        handles.pop();
      }
    }
    const cleanH = hasBezierHandles(handles)
      ? handles.map((h) => (h && (h.in || h.out) ? h : null))
      : null;
    return { points: pts, handles: cleanH, closed: sp.closed };
  };

  const nonEmpty = subpaths.filter((sp) => sp.points.length > 0).map(normalizeSubpath);
  if (nonEmpty.length === 0) return null;
  const out = { points: nonEmpty[0].points, closed: nonEmpty[0].closed };
  if (nonEmpty[0].handles) out.handles = nonEmpty[0].handles;
  if (nonEmpty.length > 1) {
    out.contours = nonEmpty.slice(1).map((sp) => sp.points);
    if (nonEmpty.slice(1).some((sp) => sp.handles)) {
      out.contourHandles = nonEmpty.slice(1).map((sp) => sp.handles || null);
    }
  }
  return out;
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

  const gradMap = new Map();
  for (const gEl of svg.querySelectorAll('defs linearGradient, defs radialGradient')) {
    const id = gEl.getAttribute('id');
    if (!id) continue;
    const stops = Array.from(gEl.querySelectorAll('stop'));
    if (stops.length < 2) continue;
    const parsedStops = stops.map((st, si) => {
      const rawOff = st.getAttribute('offset');
      let pos = si / Math.max(1, stops.length - 1);
      if (rawOff != null && rawOff !== '') {
        pos = rawOff.trim().endsWith('%') ? parseFloat(rawOff) / 100 : parseFloat(rawOff);
      }
      return {
        pos: Number.isFinite(pos) ? Math.max(0, Math.min(1, roundNum(pos, 3))) : 0,
        color: st.getAttribute('stop-color') || '#ffffff',
      };
    });
    const from = parsedStops[0].color;
    const to = parsedStops[parsedStops.length - 1].color;
    if (gEl.tagName.toLowerCase() === 'radialgradient') {
      gradMap.set(id, { type: 'radial', angle: 0, from, to, stops: parsedStops });
    } else {
      const x1 = parseFloat(gEl.getAttribute('x1') || '0');
      const y1 = parseFloat(gEl.getAttribute('y1') || '50');
      const x2 = parseFloat(gEl.getAttribute('x2') || '100');
      const y2 = parseFloat(gEl.getAttribute('y2') || '50');
      const angle = roundNum((Math.atan2(y2 - y1, x2 - x1) * 180) / Math.PI, 0);
      gradMap.set(id, { type: 'linear', angle, from, to, stops: parsedStops });
    }
  }

  let background = [255, 255, 255];
  const shapes = [];
  let gCounter = 1;

  const parseChildren = (parentEl, ctx = { groupId: null, opacity: 1, hidden: false }) => {
    const children = Array.from(parentEl.children);
    for (let idx = 0; idx < children.length; idx++) {
      const el = children[idx];
      const tag = el.tagName.toLowerCase();
      if (tag === 'defs') continue;
      const styleMap = parseStyleMap(el);

      const dispRaw = (readAttr(el, styleMap, 'display', '') || '').trim().toLowerCase();
      const elHidden = ctx.hidden || dispRaw === 'none';
      const opRaw = readAttr(el, styleMap, 'opacity', null);
      const opNum = opRaw !== null && opRaw !== '' ? Number(opRaw) : 1;
      const elOpacity = Number.isFinite(opNum) ? Math.max(0, Math.min(1, ctx.opacity * opNum)) : ctx.opacity;

      if (tag === 'g') {
        const gid = el.getAttribute('data-group') || ctx.groupId || `g-${gCounter++}`;
        parseChildren(el, { groupId: gid, opacity: elOpacity, hidden: elHidden });
        continue;
      }

      const fillRaw = readAttr(el, styleMap, 'fill', null);
      const urlMatch = fillRaw ? /^url\(\s*#([^)\s]+)\s*\)$/i.exec(fillRaw.trim()) : null;
      const gradient = urlMatch && gradMap.has(urlMatch[1]) ? { ...gradMap.get(urlMatch[1]) } : undefined;
      const fillOpacity = readAttr(el, styleMap, 'fill-opacity', null);
      const parsedFill = gradient ? hexToRgb(gradient.from) : parseCssColor(fillRaw, fillOpacity);
      const fill = parsedFill === undefined ? [0, 0, 0] : parsedFill;

      const strokeRaw = readAttr(el, styleMap, 'stroke', null);
      const strokeOpacity = readAttr(el, styleMap, 'stroke-opacity', null);
      const parsedStroke = parseCssColor(strokeRaw, strokeOpacity);
      const stroke = parsedStroke === undefined ? null : parsedStroke;

      const weightRaw = readAttr(el, styleMap, 'stroke-width', '1');
      const strokeWeight = Math.max(0, roundNum(parseFloat(weightRaw) || 1));

      const applyMeta = (s) => {
        if (gradient && s.type !== 'line') s.gradient = gradient;
        if (ctx.groupId) s.groupId = ctx.groupId;
        if (elHidden) s.hidden = true;
        const opPct = Math.round(elOpacity * 100);
        if (opPct < 100) s.opacity = opPct;
        return s;
      };

      if (tag === 'rect') {
        const x = readNum(el, 'x', 0);
        const y = readNum(el, 'y', 0);
        const w = readNum(el, 'width', 0);
        const h = readNum(el, 'height', 0);
        if (!ctx.groupId && idx === 0 && x === 0 && y === 0 && w === width && h === height && !stroke && fill && !elHidden) {
          background = fill;
          continue;
        }
        const rShape = applyMeta({ id: nextShapeId(), type: 'rect', x, y, w, h, fill, stroke, strokeWeight });
        const rRot = parseRotateTransform(el);
        if (Math.abs(rRot) >= 0.05) rShape.rotation = rRot;
        shapes.push(rShape);
      } else if (tag === 'circle') {
        const cx = readNum(el, 'cx', 0);
        const cy = readNum(el, 'cy', 0);
        const r = readNum(el, 'r', 0);
        shapes.push(
          applyMeta({
            id: nextShapeId(),
            type: 'circle',
            x: cx,
            y: cy,
            d: roundNum(r * 2),
            fill,
            stroke,
            strokeWeight,
          })
        );
      } else if (tag === 'ellipse') {
        const cx = readNum(el, 'cx', 0);
        const cy = readNum(el, 'cy', 0);
        const rx = readNum(el, 'rx', 0);
        const ry = readNum(el, 'ry', 0);
        const eShape = applyMeta({
          id: nextShapeId(),
          type: 'ellipse',
          x: cx,
          y: cy,
          w: roundNum(rx * 2),
          h: roundNum(ry * 2),
          fill,
          stroke,
          strokeWeight,
        });
        const eRot = parseRotateTransform(el);
        if (Math.abs(eRot) >= 0.05) eShape.rotation = eRot;
        shapes.push(eShape);
      } else if (tag === 'line') {
        shapes.push(
          applyMeta({
            id: nextShapeId(),
            type: 'line',
            x1: readNum(el, 'x1', 0),
            y1: readNum(el, 'y1', 0),
            x2: readNum(el, 'x2', 0),
            y2: readNum(el, 'y2', 0),
            fill: null,
            stroke: stroke || [0, 0, 0],
            strokeWeight,
          })
        );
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
          shapes.push(
            applyMeta({
              id: nextShapeId(),
              type: 'path',
              points,
              closed: tag === 'polygon',
              fill,
              stroke,
              strokeWeight,
            })
          );
        }
      } else if (tag === 'path') {
        const parsed = parseSimplePathD(el.getAttribute('d'));
        if (!parsed) {
          return { ok: false, error: 'Unsupported SVG <path> command (use M, L, H, V, C, S, Z).' };
        }
        const pShape = applyMeta({
          id: nextShapeId(),
          type: 'path',
          points: parsed.points,
          closed: parsed.closed,
          fill,
          stroke,
          strokeWeight,
        });
        if (parsed.handles) pShape.handles = parsed.handles;
        if (parsed.contours?.length) pShape.contours = parsed.contours;
        if (parsed.contourHandles?.length) pShape.contourHandles = parsed.contourHandles;
        shapes.push(pShape);
      } else if (tag === 'text') {
        const tspans = Array.from(el.querySelectorAll('tspan'));
        const textContent = tspans.length > 0 ? tspans.map((t) => t.textContent || '').join('\n') : el.textContent || '';
        const famRaw = (readAttr(el, styleMap, 'font-family', 'Inter') || 'Inter').split(',')[0].replace(/['"]/g, '').trim();
        const fSize = Math.max(8, roundNum(parseFloat(readAttr(el, styleMap, 'font-size', '64')) || 64, 1));
        const fwRaw = readAttr(el, styleMap, 'font-weight', '700');
        const fontWeight = fwRaw === 'bold' || Number(fwRaw) >= 600 ? 700 : 400;
        const anchorRaw = (readAttr(el, styleMap, 'text-anchor', 'start') || 'start').toLowerCase();
        const align = anchorRaw === 'middle' ? 'center' : anchorRaw === 'end' ? 'right' : 'left';
        const ls = parseFloat(readAttr(el, styleMap, 'letter-spacing', '0')) || 0;
        const tShape = applyMeta({
          id: nextShapeId(),
          type: 'text',
          text: textContent,
          x: readNum(el, 'x', 0),
          y: readNum(el, 'y', 0),
          fontFamily: famRaw || 'Inter',
          fontSize: fSize,
          fontWeight,
          letterSpacing: roundNum(ls, 1),
          lineHeight: 1.15,
          align,
          fill,
          stroke,
          strokeWeight,
        });
        const tRot = parseRotateTransform(el);
        if (Math.abs(tRot) >= 0.05) tShape.rotation = tRot;
        shapes.push(tShape);
      }
    }
    return null;
  };

  const err = parseChildren(svg);
  if (err) return err;

  return {
    ok: true,
    model: { width, height, background, shapes },
  };
}
