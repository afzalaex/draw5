import {
  formatCssColor,
  getCombinedBounds,
  getGradientStops,
  getShapeBounds,
  getTextLocalBox,
  hasBezierHandles,
  hexToRgb,
  normalizeColor,
  pathHasCurves,
  resolveGridSpacing,
  rotatePoint,
  roundNum,
  splitCubicBezier,
} from './model.js';
import { buildContourPathD } from './svg.js';
import { getTransformPivot, resolveKeyObject } from './tools.js';
import {
  computeSmartSnap as computeSmartSnapRaw,
  findHoverSmartTarget as findHoverSmartTargetRaw,
  getSnapTolerance,
  snapPointToTargets as snapPointToTargetsRaw,
} from './snapping.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

export function createOverlayRenderer({
  overlayEl,
  state,
  getDisplaySize,
  getActiveShapes,
  getSelectedShapes,
}) {
  let previewGradSeq = 1;
  function makePreviewGradient(g) {
    if (!g) return null;
    const stops = getGradientStops(g);
    if (stops.length < 2) return null;
    const id = `d5-prev-grad-${previewGradSeq++}`;
    let defs = overlayEl.querySelector('defs[data-preview-defs]');
    if (!defs) {
      defs = createSvgEl('defs', { 'data-preview-defs': '1' });
      overlayEl.insertBefore(defs, overlayEl.firstChild);
    }
    const el =
      g.type === 'radial'
        ? createSvgEl('radialGradient', { id, cx: '50%', cy: '50%', r: '50%' })
        : (() => {
            const rad = ((Number(g.angle) || 0) * Math.PI) / 180;
            return createSvgEl('linearGradient', {
              id,
              x1: `${roundNum(50 - Math.cos(rad) * 50, 1)}%`,
              y1: `${roundNum(50 - Math.sin(rad) * 50, 1)}%`,
              x2: `${roundNum(50 + Math.cos(rad) * 50, 1)}%`,
              y2: `${roundNum(50 + Math.sin(rad) * 50, 1)}%`,
            });
          })();
    for (const st of stops) {
      el.appendChild(createSvgEl('stop', { offset: `${roundNum(st.pos * 100, 1)}%`, 'stop-color': st.color }));
    }
    defs.appendChild(el);
    return id;
  }

  function renderShapeToOverlay(shape, extraAttrs = {}) {
    const gradId = shape.type !== 'line' ? makePreviewGradient(shape.gradient) : null;
    const fill = shape.type === 'line' ? 'none' : gradId ? `url(#${gradId})` : formatCssColor(shape.fill);
    const stroke = formatCssColor(shape.stroke);
    const shapeOp = shape.opacity != null && Number(shape.opacity) < 100 ? Math.max(0, Math.min(1, Number(shape.opacity) / 100)) : 1;
    const extraOp = extraAttrs.opacity != null ? Number(extraAttrs.opacity) : 1;
    const mergedOp = shapeOp * extraOp;
    const opAttr = mergedOp < 0.999 ? { opacity: roundNum(mergedOp, 2) } : {};
    const base = {
      fill,
      stroke,
      'stroke-width': shape.stroke ? shape.strokeWeight ?? 2 : 0,
      'stroke-linecap': 'round',
      'stroke-linejoin': 'round',
      ...extraAttrs,
      ...opAttr,
    };

    switch (shape.type) {
      case 'circle':
        return createSvgEl('circle', { cx: shape.x, cy: shape.y, r: shape.d / 2, ...base });
      case 'ellipse': {
        const rot = Number(shape.rotation) || 0;
        const tf = Math.abs(rot) >= 0.05 ? { transform: `rotate(${rot} ${shape.x} ${shape.y})` } : {};
        return createSvgEl('ellipse', { cx: shape.x, cy: shape.y, rx: shape.w / 2, ry: shape.h / 2, ...tf, ...base });
      }
      case 'rect': {
        const rot = Number(shape.rotation) || 0;
        const cx = shape.x + shape.w / 2;
        const cy = shape.y + shape.h / 2;
        const tf = Math.abs(rot) >= 0.05 ? { transform: `rotate(${rot} ${cx} ${cy})` } : {};
        return createSvgEl('rect', { x: shape.x, y: shape.y, width: shape.w, height: shape.h, ...tf, ...base });
      }
      case 'line':
        return createSvgEl('line', {
          x1: shape.x1,
          y1: shape.y1,
          x2: shape.x2,
          y2: shape.y2,
          ...base,
          fill: 'none',
        });
      case 'path': {
        const rawPts = shape.points || [];
        if (rawPts.length === 1) {
          const [px, py] = rawPts[0];
          const dotColor = shape.stroke ? stroke : formatCssColor(shape.fill || [255, 255, 255]);
          return createSvgEl('circle', {
            cx: px,
            cy: py,
            r: Math.max(1.5, (shape.strokeWeight ?? 2) / 2),
            fill: dotColor,
            stroke: 'none',
            ...extraAttrs,
          });
        }
        if (shape.contours?.length || pathHasCurves(shape)) {
          const attrs = {
            d: buildContourPathD(rawPts, shape.contours, Boolean(shape.closed), shape.handles, shape.contourHandles),
            ...base,
          };
          if (shape.contours?.length) attrs['fill-rule'] = 'evenodd';
          return createSvgEl('path', attrs);
        }
        const pts = rawPts.map(([x, y]) => `${x},${y}`).join(' ');
        return createSvgEl(shape.closed ? 'polygon' : 'polyline', { points: pts, ...base });
      }
      case 'text': {
        const lb = getTextLocalBox(shape);
        const fSize = Math.max(8, Number(shape.fontSize) || 64);
        const fWeight = Number(shape.fontWeight) >= 600 || shape.fontWeight === 'bold' ? 700 : 400;
        const anchor = shape.align === 'center' ? 'middle' : shape.align === 'right' ? 'end' : 'start';
        const rot = Number(shape.rotation) || 0;
        const tf = Math.abs(rot) >= 0.05 ? { transform: `rotate(${rot} ${lb.cx} ${lb.cy})` } : {};
        const el = createSvgEl('text', {
          x: shape.x,
          y: shape.y,
          'font-family': `${shape.fontFamily || 'Inter'}, sans-serif`,
          'font-size': fSize,
          'font-weight': fWeight,
          'text-anchor': anchor,
          'dominant-baseline': 'text-before-edge',
          ...(Number(shape.letterSpacing) ? { 'letter-spacing': shape.letterSpacing } : {}),
          ...tf,
          ...base,
        });
        if (lb.lines.length <= 1) {
          el.textContent = lb.lines[0] || '';
        } else {
          lb.lines.forEach((line, li) => {
            const ts = createSvgEl('tspan', { x: shape.x, ...(li > 0 ? { dy: roundNum(lb.lh, 1) } : {}) });
            ts.textContent = line;
            el.appendChild(ts);
          });
        }
        return el;
      }
      default:
        return null;
    }
  }

  function renderGridOverlay() {
    if (!state.showGrid) return;
    const w = Number(state.model.width) || 800;
    const h = Number(state.model.height) || 600;
    const grid = resolveGridSpacing(state.gridStep, w, h);
    const scale = getOverlayStrokeScale();
    const bgNorm = normalizeColor(state.model.background || [0, 0, 0]) || [0, 0, 0];
    const lum = (0.2126 * bgNorm[0] + 0.7152 * bgNorm[1] + 0.0722 * bgNorm[2]) / 255;
    const isLightCanvas = lum >= 0.5;
    const dense = Math.max(grid.cols, grid.rows) >= 60;

    const minorStroke = isLightCanvas
      ? dense ? 'rgba(0, 0, 0, 0.07)' : 'rgba(0, 0, 0, 0.1)'
      : dense ? 'rgba(255, 255, 255, 0.08)' : 'rgba(255, 255, 255, 0.13)';
    const majorStroke = isLightCanvas ? 'rgba(0, 0, 0, 0.2)' : 'rgba(255, 255, 255, 0.24)';
    const centerStroke = isLightCanvas ? 'rgba(217, 56, 78, 0.34)' : 'rgba(224, 71, 91, 0.38)';
    const hairW = roundNum(1 / scale, 2);
    const pickMajorEvery = (count) => {
      if (count >= 10 && count % 5 === 0) return 5;
      if (count >= 8 && count % 4 === 0) return 4;
      return 0;
    };
    const majorX = pickMajorEvery(grid.cols);
    const majorY = pickMajorEvery(grid.rows);

    const g = createSvgEl('g', { 'pointer-events': 'none', 'shape-rendering': 'crispEdges' });
    const xStride = grid.cols > 200 ? Math.ceil(grid.cols / 200) : 1;
    const yStride = grid.rows > 200 ? Math.ceil(grid.rows / 200) : 1;
    const minorLines = [];
    const majorLines = [];
    const centerLines = [];

    for (let i = xStride; i < grid.cols; i += xStride) {
      const x = roundNum(i * grid.stepX, 2);
      const isCenter = Math.abs(x - w / 2) < 0.01;
      const isMajor = majorX > 0 && i % majorX === 0;
      const line = createSvgEl('line', {
        x1: x,
        y1: 0,
        x2: x,
        y2: h,
        stroke: isCenter ? centerStroke : isMajor ? majorStroke : minorStroke,
        'stroke-width': hairW,
      });
      if (isCenter) centerLines.push(line);
      else if (isMajor) majorLines.push(line);
      else minorLines.push(line);
    }
    for (let j = yStride; j < grid.rows; j += yStride) {
      const y = roundNum(j * grid.stepY, 2);
      const isCenter = Math.abs(y - h / 2) < 0.01;
      const isMajor = majorY > 0 && j % majorY === 0;
      const line = createSvgEl('line', {
        x1: 0,
        y1: y,
        x2: w,
        y2: y,
        stroke: isCenter ? centerStroke : isMajor ? majorStroke : minorStroke,
        'stroke-width': hairW,
      });
      if (isCenter) centerLines.push(line);
      else if (isMajor) majorLines.push(line);
      else minorLines.push(line);
    }
    for (const l of minorLines) g.appendChild(l);
    for (const l of majorLines) g.appendChild(l);
    for (const l of centerLines) g.appendChild(l);
    overlayEl.appendChild(g);
  }

  function getOverlayViewportMapping() {
    const rect = overlayEl.getBoundingClientRect();
    const { width: w, height: h } = getDisplaySize();
    const scale = Math.min(rect.width / Math.max(1, w), rect.height / Math.max(1, h));
    const offsetX = rect.left + (rect.width - w * scale) / 2;
    const offsetY = rect.top + (rect.height - h * scale) / 2;
    return { rect, w, h, scale: Math.max(0.05, scale), offsetX, offsetY };
  }

  function getOverlayStrokeScale() {
    return Math.max(0.2, getOverlayViewportMapping().scale);
  }

  function findUserGuideAt(clientX, clientY, tolerancePx = 10) {
    if (!state.showGuides || state.mode === 'custom') return null;
    if (state.userGuides.length === 0) return null;
    const { rect, w, h, scale, offsetX, offsetY } = getOverlayViewportMapping();
    if (rect.width <= 0 || rect.height <= 0) return null;
    let best = null;
    let bestDist = tolerancePx;
    for (const guide of state.userGuides) {
      const pos = Number(guide.pos);
      if (!Number.isFinite(pos)) continue;
      const isVert = guide.axis === 'x';
      const clampedPos = Math.max(0, Math.min(isVert ? w : h, pos));
      const screenCoord = isVert ? offsetX + clampedPos * scale : offsetY + clampedPos * scale;
      const dist = Math.abs((isVert ? clientX : clientY) - screenCoord);
      if (dist <= bestDist) {
        bestDist = dist;
        best = guide;
      }
    }
    return best;
  }

  function createGuideTicks(grp, isVert, pos, w, h, strokeColor, tickLen, scale) {
    const thickness = roundNum(4 / scale, 1);
    const makeTick = (attrs) =>
      createSvgEl('rect', {
        ...attrs,
        fill: strokeColor,
        'pointer-events': 'none',
      });
    if (isVert) {
      grp.appendChild(makeTick({ x: pos - tickLen / 2, y: 0, width: tickLen, height: thickness, 'data-guide-tick': 'start' }));
      grp.appendChild(makeTick({ x: pos - tickLen / 2, y: h - thickness, width: tickLen, height: thickness, 'data-guide-tick': 'end' }));
    } else {
      grp.appendChild(makeTick({ x: 0, y: pos - tickLen / 2, width: thickness, height: tickLen, 'data-guide-tick': 'start' }));
      grp.appendChild(makeTick({ x: w - thickness, y: pos - tickLen / 2, width: thickness, height: tickLen, 'data-guide-tick': 'end' }));
    }
  }

  function updateGuideVisualInPlace(guide) {
    const grp = overlayEl.querySelector(`g[data-guide-group="${guide.id}"]`);
    if (!grp) {
      renderOverlay();
      return;
    }
    const { width: w, height: h } = getDisplaySize();
    const scale = getOverlayStrokeScale();
    const tickLen = roundNum(6 / scale, 1);
    const thickness = roundNum(4 / scale, 1);
    const pos = Number(guide.pos);
    const isVert = guide.axis === 'x';
    const limit = isVert ? w : h;
    const willRemove = pos <= 0 || pos >= limit;
    const strokeColor = willRemove ? '#e0475b' : '#7cc4ff';
    const strokeW = roundNum(1.8 / scale, 2);

    const line = grp.querySelector(`line[data-guide-id="${guide.id}"]`);
    if (line) {
      line.setAttribute('x1', String(isVert ? pos : 0));
      line.setAttribute('y1', String(isVert ? 0 : pos));
      line.setAttribute('x2', String(isVert ? pos : w));
      line.setAttribute('y2', String(isVert ? h : pos));
      line.setAttribute('stroke', strokeColor);
      line.setAttribute('stroke-width', String(strokeW));
      line.removeAttribute('stroke-dasharray');
    }

    let startTick = grp.querySelector('rect[data-guide-tick="start"]');
    let endTick = grp.querySelector('rect[data-guide-tick="end"]');
    if (!startTick || !endTick) {
      createGuideTicks(grp, isVert, pos, w, h, strokeColor, tickLen, scale);
      startTick = grp.querySelector('rect[data-guide-tick="start"]');
      endTick = grp.querySelector('rect[data-guide-tick="end"]');
    }
    if (startTick && endTick) {
      if (isVert) {
        startTick.setAttribute('x', String(pos - tickLen / 2));
        startTick.setAttribute('y', '0');
        startTick.setAttribute('width', String(tickLen));
        startTick.setAttribute('height', String(thickness));
        endTick.setAttribute('x', String(pos - tickLen / 2));
        endTick.setAttribute('y', String(h - thickness));
        endTick.setAttribute('width', String(tickLen));
        endTick.setAttribute('height', String(thickness));
      } else {
        startTick.setAttribute('x', '0');
        startTick.setAttribute('y', String(pos - tickLen / 2));
        startTick.setAttribute('width', String(thickness));
        startTick.setAttribute('height', String(tickLen));
        endTick.setAttribute('x', String(w - thickness));
        endTick.setAttribute('y', String(pos - tickLen / 2));
        endTick.setAttribute('width', String(thickness));
        endTick.setAttribute('height', String(tickLen));
      }
      startTick.setAttribute('fill', strokeColor);
      endTick.setAttribute('fill', strokeColor);
    }
  }

  function renderUserGuides() {
    if (!state.showGuides || state.userGuides.length === 0) return;
    const { width: w, height: h } = getDisplaySize();
    const scale = getOverlayStrokeScale();
    const dash = `${roundNum(6 / scale, 1)} ${roundNum(4 / scale, 1)}`;
    const tickLen = roundNum(6 / scale, 1);
    const activeGuide = state.drag?.kind === 'guide' ? state.drag : null;
    const activeGuideId = activeGuide ? activeGuide.guideId : null;
    const isDupGuide = Boolean(activeGuide?.altDuplicate);

    const root = createSvgEl('g', { 'pointer-events': 'none' });
    for (const guide of state.userGuides) {
      const pos = Number(guide.pos);
      if (!Number.isFinite(pos)) continue;
      const isVert = guide.axis === 'x';
      const limit = isVert ? w : h;
      const isActive = !isDupGuide && guide.id === activeGuideId;
      const isHovered = !activeGuideId && guide.id === state.hoveredGuideId;
      const isSelectedGuide = (state.selectedGuideIds || []).includes(guide.id);
      const isKeyGuide = state.guideAlignTo === 'key' && isSelectedGuide && state.keyGuideId === guide.id;
      const willRemove = isActive && (pos <= 0 || pos >= limit);
      const strokeColor = willRemove
        ? '#e0475b'
        : isKeyGuide
        ? '#e0475b'
        : isActive || isHovered || isSelectedGuide
        ? '#7cc4ff'
        : '#4da6ff';
      const strokeW = roundNum((isKeyGuide ? 2.4 : isActive || isHovered || isSelectedGuide ? 1.8 : 1.25) / scale, 2);

      const grp = createSvgEl('g', {
        'data-guide-group': guide.id,
        'pointer-events': 'none',
      });

      const lineAttrs = {
        x1: isVert ? pos : 0,
        y1: isVert ? 0 : pos,
        x2: isVert ? pos : w,
        y2: isVert ? h : pos,
        stroke: strokeColor,
        'stroke-width': strokeW,
        'pointer-events': 'none',
        'data-guide-id': guide.id,
      };
      if (!isActive && !isHovered && !isSelectedGuide) {
        lineAttrs['stroke-dasharray'] = dash;
      }
      grp.appendChild(createSvgEl('line', lineAttrs));

      if (isActive || isHovered || isSelectedGuide) {
        createGuideTicks(grp, isVert, pos, w, h, strokeColor, tickLen, scale);
      }
      root.appendChild(grp);
    }

    if (isDupGuide && Number.isFinite(activeGuide.previewPos)) {
      const pos = Number(activeGuide.previewPos);
      const isVert = activeGuide.axis === 'x';
      const limit = isVert ? w : h;
      const willCancel = pos <= 0 || pos >= limit;
      const strokeColor = willCancel ? '#e0475b' : '#7cc4ff';
      const dupGrp = createSvgEl('g', {
        'data-guide-dup-preview': '1',
        'pointer-events': 'none',
      });
      dupGrp.appendChild(
        createSvgEl('line', {
          x1: isVert ? pos : 0,
          y1: isVert ? 0 : pos,
          x2: isVert ? pos : w,
          y2: isVert ? h : pos,
          stroke: strokeColor,
          'stroke-width': roundNum(1.8 / scale, 2),
          'pointer-events': 'none',
        })
      );
      createGuideTicks(dupGrp, isVert, pos, w, h, strokeColor, tickLen, scale);
      root.appendChild(dupGrp);
    }
    overlayEl.appendChild(root);
  }

  function renderSmartBadge(text, cx, cy, color, scale) {
    const fontSize = roundNum(9.5 / scale, 1);
    const padX = roundNum(4.5 / scale, 1);
    const h = roundNum(14.5 / scale, 1);
    const w = roundNum(Math.max(20 / scale, (text.length * 6.0) / scale + padX * 2), 1);
    const { width: cw, height: ch } = getDisplaySize();
    const bx = Math.max(2 / scale, Math.min(cw - w - 2 / scale, cx - w / 2));
    const by = Math.max(2 / scale, Math.min(ch - h - 2 / scale, cy - h / 2));
    overlayEl.appendChild(
      createSvgEl('rect', {
        x: bx,
        y: by,
        width: w,
        height: h,
        fill: color,
        'pointer-events': 'none',
      })
    );
    const label = createSvgEl('text', {
      x: bx + w / 2,
      y: by + h * 0.71,
      fill: '#ffffff',
      'font-size': fontSize,
      'font-family': 'Departure Mono, JetBrains Mono, ui-monospace, monospace',
      'text-anchor': 'middle',
      'pointer-events': 'none',
    });
    label.textContent = text;
    overlayEl.appendChild(label);
  }

  function renderSmartHintLabel(text, anchorX, anchorY, color, scale) {
    const fontSize = roundNum(9.5 / scale, 1);
    const padX = roundNum(3.5 / scale, 1);
    const h = roundNum(13.5 / scale, 1);
    const w = roundNum(Math.max(24 / scale, (text.length * 5.9) / scale + padX * 2), 1);
    const { width: cw, height: ch } = getDisplaySize();
    const ox = 8 / scale;
    const oy = 8 / scale;
    const bx = anchorX + ox + w <= cw - 2 / scale ? anchorX + ox : Math.max(2 / scale, anchorX - ox - w);
    const by = anchorY + oy + h <= ch - 2 / scale ? anchorY + oy : Math.max(2 / scale, anchorY - oy - h);
    overlayEl.appendChild(
      createSvgEl('rect', {
        x: bx,
        y: by,
        width: w,
        height: h,
        fill: 'rgba(10, 10, 12, 0.86)',
        stroke: color,
        'stroke-width': roundNum(0.8 / scale, 2),
        'pointer-events': 'none',
      })
    );
    const label = createSvgEl('text', {
      x: bx + w / 2,
      y: by + h * 0.72,
      fill: color,
      'font-size': fontSize,
      'font-family': 'Departure Mono, JetBrains Mono, ui-monospace, monospace',
      'text-anchor': 'middle',
      'pointer-events': 'none',
    });
    label.textContent = text;
    overlayEl.appendChild(label);
  }

  function renderSmartGuides() {
    const hasAlign = state.smartGuides && state.smartGuides.length > 0;
    const hasSpacing = state.spacingGuides && state.spacingGuides.length > 0;
    const hover = state.smartHover;
    const readout = state.smartReadout;
    if (!hasAlign && !hasSpacing && !hover && !readout) return;
    const scale = getOverlayStrokeScale();
    const strokeW = roundNum(1.1 / scale, 2);
    const guideDash = `${roundNum(4 / scale, 1)} ${roundNum(3 / scale, 1)}`;
    const dotSize = roundNum(4.4 / scale, 2);
    const tickHalf = roundNum(5 / scale, 2);

    if (hasAlign) {
      for (const g of state.smartGuides) {
        const color = g.kind === 'guide' ? '#4da6ff' : '#e0475b';
        const isVert = g.axis === 'x';
        const attrs = {
          x1: isVert ? g.pos : g.start,
          y1: isVert ? g.start : g.pos,
          x2: isVert ? g.pos : g.end,
          y2: isVert ? g.end : g.pos,
          stroke: color,
          'stroke-width': strokeW,
          'pointer-events': 'none',
        };
        if (g.kind === 'guide') attrs['stroke-dasharray'] = guideDash;
        overlayEl.appendChild(createSvgEl('line', attrs));

        if (g.markers && g.markers.length > 0) {
          for (const m of g.markers) {
            const mx = isVert ? g.pos : m;
            const my = isVert ? m : g.pos;
            overlayEl.appendChild(
              createSvgEl('rect', {
                x: mx - dotSize / 2,
                y: my - dotSize / 2,
                width: dotSize,
                height: dotSize,
                fill: color,
                transform: `rotate(45 ${mx} ${my})`,
                'pointer-events': 'none',
              })
            );
          }
        }

        if (g.label === 'center') {
          const { width: cw, height: ch } = getDisplaySize();
          const lx = isVert ? g.pos : 28 / scale;
          const ly = isVert ? 12 / scale : g.pos;
          if (lx >= 0 && lx <= cw && ly >= 0 && ly <= ch) {
            renderSmartBadge('center', lx, ly, color, scale);
          }
        }
      }
    }

    if (hasSpacing) {
      const color = '#e0475b';
      for (const sg of state.spacingGuides) {
        const isX = sg.axis === 'x';
        const label = String(sg.gap);
        for (const seg of sg.segments || []) {
          const from = seg.from;
          const to = seg.to;
          const c = seg.crossPos;
          const mid = (from + to) / 2;
          if (isX) {
            overlayEl.appendChild(
              createSvgEl('line', {
                x1: from,
                y1: c,
                x2: to,
                y2: c,
                stroke: color,
                'stroke-width': strokeW,
                'pointer-events': 'none',
              })
            );
            overlayEl.appendChild(
              createSvgEl('line', {
                x1: from,
                y1: c - tickHalf,
                x2: from,
                y2: c + tickHalf,
                stroke: color,
                'stroke-width': strokeW,
                'pointer-events': 'none',
              })
            );
            overlayEl.appendChild(
              createSvgEl('line', {
                x1: to,
                y1: c - tickHalf,
                x2: to,
                y2: c + tickHalf,
                stroke: color,
                'stroke-width': strokeW,
                'pointer-events': 'none',
              })
            );
            renderSmartBadge(label, mid, c, color, scale);
          } else {
            overlayEl.appendChild(
              createSvgEl('line', {
                x1: c,
                y1: from,
                x2: c,
                y2: to,
                stroke: color,
                'stroke-width': strokeW,
                'pointer-events': 'none',
              })
            );
            overlayEl.appendChild(
              createSvgEl('line', {
                x1: c - tickHalf,
                y1: from,
                x2: c + tickHalf,
                y2: from,
                stroke: color,
                'stroke-width': strokeW,
                'pointer-events': 'none',
              })
            );
            overlayEl.appendChild(
              createSvgEl('line', {
                x1: c - tickHalf,
                y1: to,
                x2: c + tickHalf,
                y2: to,
                stroke: color,
                'stroke-width': strokeW,
                'pointer-events': 'none',
              })
            );
            renderSmartBadge(label, c, mid, color, scale);
          }
        }
      }
    }

    if (hover && hover.label) {
      const hColor = hover.kind === 'guide' ? '#4da6ff' : '#e0475b';
      const hx = hover.x;
      const hy = hover.y;
      if (hover.role === 'anchor') {
        const sq = roundNum(6.5 / scale, 2);
        overlayEl.appendChild(
          createSvgEl('rect', {
            x: hx - sq / 2,
            y: hy - sq / 2,
            width: sq,
            height: sq,
            fill: '#0a0a0c',
            stroke: hColor,
            'stroke-width': roundNum(1.4 / scale, 2),
            'pointer-events': 'none',
          })
        );
      } else if (hover.role === 'center') {
        const arm = roundNum(5 / scale, 2);
        overlayEl.appendChild(
          createSvgEl('line', { x1: hx - arm, y1: hy, x2: hx + arm, y2: hy, stroke: hColor, 'stroke-width': strokeW, 'pointer-events': 'none' })
        );
        overlayEl.appendChild(
          createSvgEl('line', { x1: hx, y1: hy - arm, x2: hx, y2: hy + arm, stroke: hColor, 'stroke-width': strokeW, 'pointer-events': 'none' })
        );
        overlayEl.appendChild(
          createSvgEl('circle', { cx: hx, cy: hy, r: roundNum(2.4 / scale, 2), fill: hColor, 'pointer-events': 'none' })
        );
      } else if (hover.role === 'intersect') {
        const arm = roundNum(4.2 / scale, 2);
        overlayEl.appendChild(
          createSvgEl('line', { x1: hx - arm, y1: hy - arm, x2: hx + arm, y2: hy + arm, stroke: hColor, 'stroke-width': roundNum(1.3 / scale, 2), 'pointer-events': 'none' })
        );
        overlayEl.appendChild(
          createSvgEl('line', { x1: hx - arm, y1: hy + arm, x2: hx + arm, y2: hy - arm, stroke: hColor, 'stroke-width': roundNum(1.3 / scale, 2), 'pointer-events': 'none' })
        );
      } else if (hover.role === 'path') {
        overlayEl.appendChild(
          createSvgEl('circle', {
            cx: hx,
            cy: hy,
            r: roundNum(2.6 / scale, 2),
            fill: hColor,
            'pointer-events': 'none',
          })
        );
      }
      renderSmartHintLabel(hover.label, hx, hy, hColor, scale);
    }

    if (readout && readout.text) {
      const fontSize = roundNum(9.5 / scale, 1);
      const padX = roundNum(5 / scale, 1);
      const h = roundNum(16 / scale, 1);
      const w = roundNum(Math.max(44 / scale, (readout.text.length * 5.9) / scale + padX * 2), 1);
      const { width: cw, height: ch } = getDisplaySize();
      const ox = 14 / scale;
      const oy = -24 / scale;
      const bx = Math.max(2 / scale, Math.min(cw - w - 2 / scale, readout.x + ox));
      const by = Math.max(2 / scale, Math.min(ch - h - 2 / scale, readout.y + oy));
      overlayEl.appendChild(
        createSvgEl('rect', {
          x: bx,
          y: by,
          width: w,
          height: h,
          fill: 'rgba(18, 18, 22, 0.9)',
          stroke: 'rgba(255, 255, 255, 0.25)',
          'stroke-width': roundNum(0.8 / scale, 2),
          'pointer-events': 'none',
        })
      );
      const txt = createSvgEl('text', {
        x: bx + w / 2,
        y: by + h * 0.69,
        fill: '#f4f4f5',
        'font-size': fontSize,
        'font-family': 'Departure Mono, JetBrains Mono, ui-monospace, monospace',
        'text-anchor': 'middle',
        'pointer-events': 'none',
      });
      txt.textContent = readout.text;
      overlayEl.appendChild(txt);
    }
  }

  function findHoverSmartTarget(pt, excludeIds = [], opts = {}) {
    const { width: w, height: h } = getDisplaySize();
    const scale = getOverlayStrokeScale();
    const tol = opts.tol ?? getSnapTolerance(scale, 7);
    return findHoverSmartTargetRaw({
      pt,
      width: w,
      height: h,
      shapes: getActiveShapes(),
      userGuides: state.userGuides,
      excludeIds,
      extraPoints: opts.extraPoints || [],
      tol,
      enableUserGuides: state.showGuides && opts.enableUserGuides !== false,
      enableShapes: opts.enableShapes !== false,
      enableCanvas: opts.enableCanvas !== false,
      includeAlignmentLines: Boolean(opts.includeAlignmentLines),
    });
  }

  function computeSmartSnap(movingBounds, excludeIds = [], opts = {}) {
    const { width: w, height: h } = getDisplaySize();
    const scale = getOverlayStrokeScale();
    const tol = opts.tol ?? getSnapTolerance(scale, 6);
    return computeSmartSnapRaw({
      movingBounds,
      width: w,
      height: h,
      shapes: getActiveShapes(),
      userGuides: state.userGuides,
      excludeIds,
      tol,
      enableUserGuides: state.showGuides && opts.enableUserGuides !== false,
      enableShapes: opts.enableShapes !== false,
      enableCanvas: opts.enableCanvas !== false,
      enableSpacing: opts.enableSpacing !== false,
    });
  }

  function snapPointToGuides(pt, excludeIds = [], opts = {}) {
    const { width: w, height: h } = getDisplaySize();
    const scale = getOverlayStrokeScale();
    const tol = opts.tol ?? getSnapTolerance(scale, 6);
    return snapPointToTargetsRaw({
      pt,
      width: w,
      height: h,
      shapes: getActiveShapes(),
      userGuides: state.userGuides,
      excludeIds,
      extraPoints: opts.extraPoints || [],
      tol,
      snapX: opts.snapX !== false,
      snapY: opts.snapY !== false,
      enableUserGuides: state.showGuides && opts.enableUserGuides !== false,
      enableShapes: opts.enableShapes !== false,
      enableCanvas: opts.enableCanvas !== false,
      canvasQuarters: Boolean(opts.canvasQuarters),
    });
  }

  function getHandleSize() {
    const rect = overlayEl.getBoundingClientRect();
    const w = Number(state.model.width) || 800;
    const scale = Math.max(0.2, rect.width / w);
    return roundNum(7 / scale, 1);
  }

  function renderHandleSquare(cx, cy, cursor, dataAttrs = {}, accent = false, isSelected = false) {
    const sz = getHandleSize();
    const hitSz = roundNum(sz * 2.3, 1);
    const g = createSvgEl('g', { style: `cursor: ${cursor}`, ...dataAttrs });
    g.appendChild(
      createSvgEl('rect', {
        x: cx - hitSz / 2,
        y: cy - hitSz / 2,
        width: hitSz,
        height: hitSz,
        fill: 'transparent',
        ...dataAttrs,
      })
    );
    g.appendChild(
      createSvgEl('rect', {
        x: cx - sz / 2,
        y: cy - sz / 2,
        width: sz,
        height: sz,
        fill: isSelected ? '#ffffff' : accent ? '#e0475b' : '#000000',
        stroke: isSelected ? '#e0475b' : '#ffffff',
        'stroke-width': roundNum(sz * (isSelected ? 0.3 : 0.22), 2),
        'pointer-events': 'none',
      })
    );
    return g;
  }

  function renderCenterDot(x, y) {
    overlayEl.appendChild(
      createSvgEl('rect', {
        x: x - 3,
        y: y - 3,
        width: 6,
        height: 6,
        fill: '#e0475b',
        stroke: '#ffffff',
        'stroke-width': 1.2,
      })
    );
  }

  function renderRotateBadge(text, x, y) {
    const scale = getOverlayStrokeScale();
    const fontSize = roundNum(11 / scale, 1);
    const padX = roundNum(6 / scale, 1);
    const h = roundNum(18 / scale, 1);
    const w = roundNum(Math.max(36 / scale, (text.length * 6.8) / scale + padX * 2), 1);
    const { width: cw, height: ch } = getDisplaySize();
    const bx = Math.max(4 / scale, Math.min(cw - w - 4 / scale, x - w / 2));
    const by = Math.max(4 / scale, Math.min(ch - h - 4 / scale, y));
    overlayEl.appendChild(
      createSvgEl('rect', {
        x: bx,
        y: by,
        width: w,
        height: h,
        fill: '#000000',
        stroke: '#e0475b',
        'stroke-width': roundNum(1 / scale, 2),
        'pointer-events': 'none',
      })
    );
    const label = createSvgEl('text', {
      x: bx + w / 2,
      y: by + h * 0.68,
      fill: '#ffffff',
      'font-size': fontSize,
      'font-family': 'JetBrains Mono, ui-monospace, monospace',
      'text-anchor': 'middle',
      'pointer-events': 'none',
    });
    label.textContent = text;
    overlayEl.appendChild(label);
  }

  function renderTransformBox({ x, y, w, h, cx, cy, rot = 0, isGroup = false }) {
    const scale = getOverlayStrokeScale();
    const sz = getHandleSize();
    const stemLen = roundNum(22 / scale, 1);
    const rotHandleR = roundNum(sz * 0.56, 2);
    const grpAttrs = Math.abs(rot) >= 0.05 ? { transform: `rotate(${rot} ${cx} ${cy})` } : {};
    const g = createSvgEl('g', grpAttrs);

    g.appendChild(
      createSvgEl('rect', {
        x,
        y,
        width: w,
        height: h,
        fill: 'none',
        stroke: '#000000',
        'stroke-width': roundNum(2.4 / scale, 2),
        'pointer-events': 'none',
      })
    );
    g.appendChild(
      createSvgEl('rect', {
        x,
        y,
        width: w,
        height: h,
        fill: 'none',
        stroke: '#ffffff',
        'stroke-width': roundNum(1.2 / scale, 2),
        'stroke-dasharray': `${roundNum(5 / scale, 1)} ${roundNum(4 / scale, 1)}`,
        'pointer-events': 'none',
      })
    );

    const topMidX = x + w / 2;
    const [, worldTopY] = rot
      ? rotatePoint(topMidX, y - stemLen - rotHandleR, cx, cy, rot)
      : [topMidX, y - stemLen - rotHandleR];
    const flipDown = !rot && worldTopY < rotHandleR + 4 / scale;
    const stemY1 = flipDown ? y + h : y;
    const stemY2 = flipDown ? y + h + stemLen : y - stemLen;

    g.appendChild(
      createSvgEl('line', {
        x1: topMidX,
        y1: stemY1,
        x2: topMidX,
        y2: stemY2,
        stroke: '#000000',
        'stroke-width': roundNum(2.4 / scale, 2),
        'pointer-events': 'none',
      })
    );
    g.appendChild(
      createSvgEl('line', {
        x1: topMidX,
        y1: stemY1,
        x2: topMidX,
        y2: stemY2,
        stroke: '#ffffff',
        'stroke-width': roundNum(1.2 / scale, 2),
        'pointer-events': 'none',
      })
    );
    g.appendChild(
      createSvgEl('circle', {
        cx: topMidX,
        cy: stemY2,
        r: roundNum(rotHandleR * 1.9, 2),
        fill: 'transparent',
        style: 'cursor: grab',
        'data-handle': 'rotate',
        ...(isGroup ? { 'data-group-handle': '1' } : {}),
      })
    );
    g.appendChild(
      createSvgEl('circle', {
        cx: topMidX,
        cy: stemY2,
        r: rotHandleR,
        fill: '#e0475b',
        stroke: '#ffffff',
        'stroke-width': roundNum(sz * 0.2, 2),
        'pointer-events': 'none',
      })
    );

    const handles = [
      ['nw', x, y, 'nwse-resize'],
      ['n', x + w / 2, y, 'ns-resize'],
      ['ne', x + w, y, 'nesw-resize'],
      ['e', x + w, y + h / 2, 'ew-resize'],
      ['se', x + w, y + h, 'nwse-resize'],
      ['s', x + w / 2, y + h, 'ns-resize'],
      ['sw', x, y + h, 'nesw-resize'],
      ['w', x, y + h / 2, 'ew-resize'],
    ];
    for (const [key, hx, hy, cur] of handles) {
      const attrs = { 'data-handle': key };
      if (isGroup) attrs['data-group-handle'] = '1';
      g.appendChild(renderHandleSquare(hx, hy, cur, attrs));
    }

    overlayEl.appendChild(g);
  }

  function renderBezierHandleKnob(ax, ay, hx, hy, dataAttrs = {}) {
    const scale = getOverlayStrokeScale();
    const knobR = roundNum(3.6 / scale, 2);
    const hitR = roundNum(9.5 / scale, 2);
    const g = createSvgEl('g', { style: 'cursor: pointer', ...dataAttrs });
    g.appendChild(
      createSvgEl('circle', {
        cx: hx,
        cy: hy,
        r: hitR,
        fill: 'transparent',
        ...dataAttrs,
      })
    );
    g.appendChild(
      createSvgEl('circle', {
        cx: hx,
        cy: hy,
        r: knobR,
        fill: '#ffffff',
        stroke: '#e0475b',
        'stroke-width': roundNum(1.4 / scale, 2),
        'pointer-events': 'none',
      })
    );
    return g;
  }

  function renderSelectionHandles(shape) {
    if (state.vertexEditMode && shape.type === 'path') {
      const pts = shape.points || [];
      const scale = getOverlayStrokeScale();
      const selV = state.selectedVertex;
      const collectHandlesToDraw = (ringPts, hList, closedRing, contourIndex) => {
        if (!hasBezierHandles(hList)) return [];
        const n = ringPts.length;
        const showIdx = new Set();
        if (n <= 12) {
          for (let i = 0; i < n; i++) showIdx.add(i);
        } else if (selV && selV.contourIndex === contourIndex && selV.index >= 0 && selV.index < n) {
          showIdx.add(selV.index);
          if (closedRing || selV.index > 0) showIdx.add((selV.index - 1 + n) % n);
          if (closedRing || selV.index < n - 1) showIdx.add((selV.index + 1) % n);
        }
        const items = [];
        for (const i of showIdx) {
          const h = hList[i];
          if (!h) continue;
          const vp = ringPts[i];
          for (const kind of ['in', 'out']) {
            const hp = h[kind];
            if (!hp) continue;
            if (Math.hypot(hp[0] - vp[0], hp[1] - vp[1]) < 0.5 / scale) continue;
            items.push({
              ax: vp[0],
              ay: vp[1],
              hx: hp[0],
              hy: hp[1],
              attrs: {
                'data-handle-kind': kind,
                'data-vertex-index': String(i),
                'data-contour-index': String(contourIndex),
              },
            });
          }
        }
        return items;
      };

      const renderRingDash = (ringPts, hList, closedRing, dashScale = 4) => {
        if (hasBezierHandles(hList)) {
          return createSvgEl('path', {
            d: buildContourPathD(ringPts, [], closedRing, hList),
            fill: 'none',
            stroke: '#e0475b',
            'stroke-width': roundNum(1.4 / scale, 2),
            'stroke-dasharray': `${roundNum(dashScale / scale, 1)} ${roundNum(3 / scale, 1)}`,
            'pointer-events': 'none',
          });
        }
        return createSvgEl(closedRing ? 'polygon' : 'polyline', {
          points: ringPts.map(([x, y]) => `${x},${y}`).join(' '),
          fill: 'none',
          stroke: '#e0475b',
          'stroke-width': roundNum(1.4 / scale, 2),
          'stroke-dasharray': `${roundNum(dashScale / scale, 1)} ${roundNum(3 / scale, 1)}`,
          'pointer-events': 'none',
        });
      };

      const handleItems = [];

      if (pts.length >= 2) {
        overlayEl.appendChild(renderRingDash(pts, shape.handles || null, Boolean(shape.closed), 4));

        const segCount = shape.closed ? pts.length : pts.length - 1;
        const midR = roundNum(4.5 / scale, 2);
        const midHitR = roundNum(9 / scale, 2);
        if (pts.length <= 24) {
          for (let i = 0; i < segCount; i++) {
            const nextIdx = (i + 1) % pts.length;
            const a = pts[i];
            const b = pts[nextIdx];
            const hA = shape.handles?.[i];
            const hB = shape.handles?.[nextIdx];
            let mx;
            let my;
            if (hA?.out || hB?.in) {
              const c1 = hA?.out || a;
              const c2 = hB?.in || b;
              const sp = splitCubicBezier(a, c1, c2, b, 0.5);
              mx = sp.mid[0];
              my = sp.mid[1];
            } else {
              if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 24 / scale) continue;
              mx = (a[0] + b[0]) / 2;
              my = (a[1] + b[1]) / 2;
            }
            overlayEl.appendChild(
              createSvgEl('circle', {
                cx: mx,
                cy: my,
                r: midHitR,
                fill: 'transparent',
                style: 'cursor: copy',
                'data-insert-edge': String(i),
              })
            );
            overlayEl.appendChild(
              createSvgEl('circle', {
                cx: mx,
                cy: my,
                r: midR,
                fill: '#000000',
                stroke: '#e0475b',
                'stroke-width': roundNum(1.2 / scale, 2),
                'pointer-events': 'none',
              })
            );
          }
        }
        handleItems.push(...collectHandlesToDraw(pts, shape.handles || null, Boolean(shape.closed), -1));
      }

      if (shape.contours?.length) {
        for (let ci = 0; ci < shape.contours.length; ci++) {
          const c = shape.contours[ci];
          if (!c || c.length < 2) continue;
          const ch = shape.contourHandles?.[ci] || null;
          overlayEl.appendChild(renderRingDash(c, ch, true, 3));
          handleItems.push(...collectHandlesToDraw(c, ch, true, ci));
        }
      }

      for (const item of handleItems) {
        overlayEl.appendChild(
          createSvgEl('line', {
            x1: item.ax,
            y1: item.ay,
            x2: item.hx,
            y2: item.hy,
            stroke: '#e0475b',
            'stroke-width': roundNum(1 / scale, 2),
            opacity: '0.88',
            'pointer-events': 'none',
          })
        );
      }

      if (shape.contours?.length) {
        for (let ci = 0; ci < shape.contours.length; ci++) {
          const c = shape.contours[ci];
          if (!c || c.length < 2) continue;
          for (let i = 0; i < c.length; i++) {
            const isSel = Boolean(selV && selV.contourIndex === ci && selV.index === i);
            overlayEl.appendChild(
              renderHandleSquare(
                c[i][0],
                c[i][1],
                'move',
                { 'data-vertex-index': String(i), 'data-contour-index': String(ci) },
                true,
                isSel
              )
            );
          }
        }
      }

      for (let i = 0; i < pts.length; i++) {
        const isSel = Boolean(selV && selV.contourIndex === -1 && selV.index === i);
        overlayEl.appendChild(
          renderHandleSquare(
            pts[i][0],
            pts[i][1],
            'move',
            { 'data-vertex-index': String(i), 'data-contour-index': '-1' },
            true,
            isSel
          )
        );
      }

      for (const item of handleItems) {
        overlayEl.appendChild(renderBezierHandleKnob(item.ax, item.ay, item.hx, item.hy, item.attrs));
      }
      return;
    }

    if (shape.type === 'line') {
      overlayEl.appendChild(
        createSvgEl('line', {
          x1: shape.x1,
          y1: shape.y1,
          x2: shape.x2,
          y2: shape.y2,
          stroke: '#e0475b',
          'stroke-width': 1.25,
          'stroke-dasharray': '4 3',
          'pointer-events': 'none',
        })
      );
      overlayEl.appendChild(renderHandleSquare(shape.x1, shape.y1, 'crosshair', { 'data-handle': 'p1' }, true));
      overlayEl.appendChild(renderHandleSquare(shape.x2, shape.y2, 'crosshair', { 'data-handle': 'p2' }, true));
      return;
    }

    const pad = 6;
    if (shape.type === 'rect') {
      renderTransformBox({
        x: shape.x - pad,
        y: shape.y - pad,
        w: Math.max(12, shape.w + pad * 2),
        h: Math.max(12, shape.h + pad * 2),
        cx: shape.x + shape.w / 2,
        cy: shape.y + shape.h / 2,
        rot: Number(shape.rotation) || 0,
      });
      return;
    }
    if (shape.type === 'ellipse') {
      renderTransformBox({
        x: shape.x - shape.w / 2 - pad,
        y: shape.y - shape.h / 2 - pad,
        w: Math.max(12, shape.w + pad * 2),
        h: Math.max(12, shape.h + pad * 2),
        cx: shape.x,
        cy: shape.y,
        rot: Number(shape.rotation) || 0,
      });
      return;
    }

    if (shape.type === 'text') {
      const lb = getTextLocalBox(shape);
      const tPad = 4;
      renderTransformBox({
        x: lb.x - tPad,
        y: lb.y - tPad,
        w: Math.max(14, lb.w + tPad * 2),
        h: Math.max(14, lb.h + tPad * 2),
        cx: lb.cx,
        cy: lb.cy,
        rot: Number(shape.rotation) || 0,
      });
      return;
    }

    const b = getShapeBounds(shape);
    renderTransformBox({
      x: b.x - pad,
      y: b.y - pad,
      w: Math.max(12, b.w + pad * 2),
      h: Math.max(12, b.h + pad * 2),
      cx: b.x + b.w / 2,
      cy: b.y + b.h / 2,
      rot: 0,
    });
  }

  function renderPenDraft() {
    const draft = state.penDraft;
    if (!draft || draft.points.length === 0) return;

    const scale = getOverlayStrokeScale();
    const sz = getHandleSize();
    const strokeCol = state.style.strokeEnabled ? state.style.strokeHex : '#ffffff';
    const fillCol = state.style.fillEnabled ? hexToRgb(state.style.fillHex) : null;
    const sw = Math.max(1, Number(state.style.strokeWeight) || 2);
    const first = draft.points[0];
    const isClosing = Boolean(draft.closingHover && draft.points.length >= 3);

    if (draft.points.length >= 3 && fillCol) {
      const previewPts = isClosing || !draft.hover ? draft.points : [...draft.points, [draft.hover.x, draft.hover.y]];
      overlayEl.appendChild(
        createSvgEl('polygon', {
          points: previewPts.map(([x, y]) => `${x},${y}`).join(' '),
          fill: formatCssColor([fillCol[0], fillCol[1], fillCol[2], 72]),
          stroke: 'none',
          'pointer-events': 'none',
        })
      );
    }

    if (draft.points.length >= 2) {
      overlayEl.appendChild(
        createSvgEl('polyline', {
          points: draft.points.map(([x, y]) => `${x},${y}`).join(' '),
          fill: 'none',
          stroke: strokeCol,
          'stroke-width': sw,
          'stroke-linecap': 'round',
          'stroke-linejoin': 'round',
          'pointer-events': 'none',
        })
      );
    } else {
      overlayEl.appendChild(
        createSvgEl('circle', {
          cx: first[0],
          cy: first[1],
          r: Math.max(2, sw / 2),
          fill: strokeCol,
          stroke: 'none',
          'pointer-events': 'none',
        })
      );
    }

    if (draft.hover) {
      const last = draft.points[draft.points.length - 1];
      const target = isClosing ? first : [draft.hover.x, draft.hover.y];
      overlayEl.appendChild(
        createSvgEl('line', {
          x1: last[0],
          y1: last[1],
          x2: target[0],
          y2: target[1],
          stroke: '#e0475b',
          'stroke-width': roundNum(1.6 / scale, 2),
          'stroke-dasharray': `${roundNum(5 / scale, 1)} ${roundNum(4 / scale, 1)}`,
          'pointer-events': 'none',
        })
      );
    }

    if (isClosing) {
      overlayEl.appendChild(
        createSvgEl('circle', {
          cx: first[0],
          cy: first[1],
          r: roundNum(sz * 1.15, 2),
          fill: 'rgba(224, 71, 91, 0.2)',
          stroke: '#e0475b',
          'stroke-width': roundNum(1.8 / scale, 2),
          'pointer-events': 'none',
        })
      );
    }

    for (let i = 0; i < draft.points.length; i++) {
      const [px, py] = draft.points[i];
      const isStart = i === 0 && draft.points.length >= 3;
      overlayEl.appendChild(
        createSvgEl('rect', {
          x: px - sz / 2,
          y: py - sz / 2,
          width: sz,
          height: sz,
          fill: isStart ? '#e0475b' : '#ffffff',
          stroke: '#000000',
          'stroke-width': roundNum(1.5 / scale, 2),
          'pointer-events': 'none',
        })
      );
    }
  }

  function renderRefAnchorMarker(selected) {
    if (!selected || selected.length === 0) return;
    if (Math.abs(state.refAnchor.x - 0.5) < 0.01 && Math.abs(state.refAnchor.y - 0.5) < 0.01) return;
    const pivot = getTransformPivot(selected, state.refAnchor);
    const scale = getOverlayStrokeScale();
    const r = roundNum(4.5 / scale, 2);
    const arm = roundNum(8 / scale, 2);
    const g = createSvgEl('g', { 'pointer-events': 'none' });
    g.appendChild(createSvgEl('line', { x1: pivot.x - arm, y1: pivot.y, x2: pivot.x + arm, y2: pivot.y, stroke: '#e0475b', 'stroke-width': roundNum(1.4 / scale, 2) }));
    g.appendChild(createSvgEl('line', { x1: pivot.x, y1: pivot.y - arm, x2: pivot.x, y2: pivot.y + arm, stroke: '#e0475b', 'stroke-width': roundNum(1.4 / scale, 2) }));
    g.appendChild(createSvgEl('circle', { cx: pivot.x, cy: pivot.y, r, fill: '#ffffff', stroke: '#e0475b', 'stroke-width': roundNum(1.6 / scale, 2) }));
    overlayEl.appendChild(g);
  }

  function renderGroupSelectionBox(shapes) {
    const scale = getOverlayStrokeScale();
    const keyShape = state.alignTo === 'key' && shapes.length >= 2 ? resolveKeyObject(shapes, state.keyObjectId) : null;
    for (const s of shapes) {
      const isKey = keyShape && s.id === keyShape.id;
      const pad = isKey ? 4 : 3;
      if (isKey && (s.type === 'rect' || s.type === 'ellipse') && (Number(s.rotation) || 0)) {
        const cx = s.type === 'rect' ? s.x + s.w / 2 : s.x;
        const cy = s.type === 'rect' ? s.y + s.h / 2 : s.y;
        const rx = s.type === 'rect' ? s.x - pad : s.x - s.w / 2 - pad;
        const ry = s.type === 'rect' ? s.y - pad : s.y - s.h / 2 - pad;
        const g = createSvgEl('g', {
          transform: `rotate(${Number(s.rotation) || 0} ${cx} ${cy})`,
          'pointer-events': 'none',
        });
        g.appendChild(
          createSvgEl('rect', {
            x: rx,
            y: ry,
            width: Math.max(10, s.w + pad * 2),
            height: Math.max(10, s.h + pad * 2),
            fill: 'none',
            stroke: '#e0475b',
            'stroke-width': roundNum(2.6 / scale, 2),
          })
        );
        overlayEl.appendChild(g);
        continue;
      }
      const b = getShapeBounds(s);
      overlayEl.appendChild(
        createSvgEl('rect', {
          x: b.x - pad,
          y: b.y - pad,
          width: Math.max(8, b.w + pad * 2),
          height: Math.max(8, b.h + pad * 2),
          fill: 'none',
          stroke: isKey ? '#e0475b' : 'rgba(224, 71, 91, 0.65)',
          'stroke-width': isKey ? roundNum(2.6 / scale, 2) : 1,
          'pointer-events': 'none',
        })
      );
    }
    const cb = getCombinedBounds(shapes);
    const pad = 6;
    renderTransformBox({
      x: cb.x - pad,
      y: cb.y - pad,
      w: Math.max(12, cb.w + pad * 2),
      h: Math.max(12, cb.h + pad * 2),
      cx: cb.x + cb.w / 2,
      cy: cb.y + cb.h / 2,
      rot: 0,
      isGroup: true,
    });
  }

  function renderOverlay() {
    overlayEl.innerHTML = '';
    if (state.mode === 'custom') return;
    renderGridOverlay();
    renderUserGuides();

    if (state.pendingShapePreview) {
      const ghost = renderShapeToOverlay(state.pendingShapePreview);
      if (ghost) overlayEl.appendChild(ghost);
    }

    if (state.drag?.kind === 'draw' && state.drag.preview) {
      const previewEl = renderShapeToOverlay(state.drag.preview, { opacity: 0.85 });
      if (previewEl) overlayEl.appendChild(previewEl);
      renderSmartGuides();

      if (state.drag.preview.type === 'circle' || state.drag.preview.type === 'ellipse') {
        renderCenterDot(state.drag.preview.x, state.drag.preview.y);
      } else if (state.drag.tool === 'polygon') {
        const r = state.drag.curr
          ? Math.hypot(state.drag.curr.x - state.drag.start.x, state.drag.curr.y - state.drag.start.y)
          : 0;
        renderCenterDot(state.drag.start.x, state.drag.start.y);
        const b = getShapeBounds(state.drag.preview);
        renderRotateBadge(`${state.polygonSides} sides · ${roundNum(r, 0)} px`, b.x + b.w / 2, b.y + b.h + 14);
      } else if (state.drag.tool === 'star') {
        const r = state.drag.curr
          ? Math.hypot(state.drag.curr.x - state.drag.start.x, state.drag.curr.y - state.drag.start.y)
          : 0;
        renderCenterDot(state.drag.start.x, state.drag.start.y);
        const b = getShapeBounds(state.drag.preview);
        renderRotateBadge(`${state.starPoints} pts · ${state.starInner}% · ${roundNum(r, 0)} px`, b.x + b.w / 2, b.y + b.h + 14);
      }
    } else if (state.drag?.kind === 'move' && state.drag.previewShapes) {
      for (const ps of state.drag.previewShapes) {
        const ghost = renderShapeToOverlay(ps, { opacity: 0.88 });
        if (ghost) overlayEl.appendChild(ghost);
      }
      renderSmartGuides();
      if (state.drag.previewShapes.length === 1) renderSelectionHandles(state.drag.previewShapes[0]);
      else renderGroupSelectionBox(state.drag.previewShapes);
      return;
    } else if (state.drag?.kind === 'rotate' && state.drag.previewShapes) {
      for (const ps of state.drag.previewShapes) {
        const ghost = renderShapeToOverlay(ps, { opacity: 0.88 });
        if (ghost) overlayEl.appendChild(ghost);
      }
      if (state.drag.previewShapes.length === 1) renderSelectionHandles(state.drag.previewShapes[0]);
      else renderGroupSelectionBox(state.drag.previewShapes);
      renderRotateBadge(`${roundNum(state.drag.displayAngle ?? 0, 1)}°`, state.drag.pivot.x, state.drag.pivot.y - 12);
      return;
    } else if (state.drag?.kind === 'groupResize' && state.drag.previewShapes) {
      for (const ps of state.drag.previewShapes) {
        const ghost = renderShapeToOverlay(ps, { opacity: 0.88 });
        if (ghost) overlayEl.appendChild(ghost);
      }
      renderSmartGuides();
      renderGroupSelectionBox(state.drag.previewShapes);
      const gb = getCombinedBounds(state.drag.previewShapes);
      renderRotateBadge(`${roundNum(gb.w, 0)} × ${roundNum(gb.h, 0)}`, gb.x + gb.w / 2, gb.y + gb.h + 14);
      return;
    } else if ((state.drag?.kind === 'resize' || state.drag?.kind === 'vertex' || state.drag?.kind === 'bezierHandle') && state.drag.previewShape) {
      const ghost = renderShapeToOverlay(state.drag.previewShape, { opacity: 0.88 });
      if (ghost) overlayEl.appendChild(ghost);
      renderSmartGuides();
      renderSelectionHandles(state.drag.previewShape);
      if (state.drag.kind === 'resize') {
        const s = state.drag.previewShape;
        const b = getShapeBounds(s);
        const text =
          s.type === 'line'
            ? `${roundNum(Math.hypot(s.x2 - s.x1, s.y2 - s.y1), 0)} px`
            : s.type === 'circle'
            ? `Ø ${roundNum(s.d, 0)}`
            : s.type === 'text'
            ? `${roundNum(s.fontSize, 0)} px`
            : `${roundNum(s.type === 'rect' || s.type === 'ellipse' ? s.w : b.w, 0)} × ${roundNum(
                s.type === 'rect' || s.type === 'ellipse' ? s.h : b.h,
                0
              )}`;
        renderRotateBadge(text, b.x + b.w / 2, b.y + b.h + 14);
      }
      return;
    }
    // Marquee selection box is rendered in #stage-marquee so it spans seamlessly outside the canvas frame.

    if (state.penDraft) renderPenDraft();
    if (!state.drag || state.drag.kind === 'guide' || (state.drag.kind === 'draw' && !state.drag.preview)) {
      renderSmartGuides();
    }

    const selected = getSelectedShapes();
    if (state.editingTextId) {
      // Hide selection frame/handles while editing text directly on canvas
    } else if (selected.length === 1) {
      renderSelectionHandles(selected[0]);
      renderRefAnchorMarker(selected);
    } else if (selected.length > 1) {
      renderGroupSelectionBox(selected);
      renderRefAnchorMarker(selected);
    }

    if (state.tool === 'brush' && !state.drag && state.brushCursor) {
      const scale = getOverlayStrokeScale();
      const r = Math.max(2, state.style.brushSize / 2);
      const col = state.style.fillEnabled ? state.style.fillHex : state.style.strokeEnabled ? state.style.strokeHex : '#ffffff';
      overlayEl.appendChild(
        createSvgEl('circle', {
          cx: state.brushCursor.x,
          cy: state.brushCursor.y,
          r,
          fill: col,
          'fill-opacity': 0.16,
          stroke: '#000000',
          'stroke-width': roundNum(2.2 / scale, 2),
          'pointer-events': 'none',
        })
      );
      overlayEl.appendChild(
        createSvgEl('circle', {
          cx: state.brushCursor.x,
          cy: state.brushCursor.y,
          r,
          fill: 'none',
          stroke: '#ffffff',
          'stroke-width': roundNum(1.1 / scale, 2),
          'stroke-dasharray': `${roundNum(3 / scale, 1)} ${roundNum(3 / scale, 1)}`,
          'pointer-events': 'none',
        })
      );
    }
  }

  return {
    renderOverlay,
    renderShapeToOverlay,
    findUserGuideAt,
    updateGuideVisualInPlace,
    computeSmartSnap,
    snapPointToGuides,
    findHoverSmartTarget,
    getOverlayViewportMapping,
    getOverlayStrokeScale,
  };
}
