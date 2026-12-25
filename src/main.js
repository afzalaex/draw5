import './style.css';
import {
  cloneModel,
  createEmptyModel,
  createStarterModel,
  formatCssColor,
  getShapeBounds,
  hexToRgb,
  hitTestShapes,
  nextShapeId,
  rgbToHex,
  roundNum,
  simplifyPoints,
  translateShape,
} from './model.js';
import { modelToP5, tryParseP5ToModel } from './codegen.js';
import { modelToSVG, svgToModel } from './svg.js';
import { createSketchRunner } from './runner.js';
import { createCodeEditor } from './editor.js';

const STORAGE_KEY = 'draw5:v1';
const THEME_KEY = 'draw5:theme';
const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_HISTORY = 50;

const TOOL_HINTS = {
  select: 'Click a shape to select or drag to move · Del to remove',
  pen: 'Drag to sketch a freehand path',
  circle: 'Drag outward from center to draw a circle',
  rect: 'Drag to draw a rectangle',
  line: 'Drag to draw a line',
  interact: 'Pointer events pass through to the live p5.js sketch',
};

// ── DOM References ───────────────────────────────────────────────
const workspaceEl = document.getElementById('workspace');
const splitDividerEl = document.getElementById('split-divider');
const canvasStageEl = document.getElementById('canvas-stage');
const sketchFrameEl = document.getElementById('sketch-frame');
const runnerHostEl = document.getElementById('runner-host');
const overlayEl = document.getElementById('draw-overlay');
const customBannerEl = document.getElementById('custom-banner');
const btnBannerInteract = document.getElementById('btn-banner-interact');
const btnBannerReset = document.getElementById('btn-banner-reset');

const toolButtons = Array.from(document.querySelectorAll('.tool-btn'));
const btnRun = document.getElementById('btn-run');
const toggleAutoRun = document.getElementById('toggle-autorun');
const btnToggleSvg = document.getElementById('btn-toggle-svg');
const btnClear = document.getElementById('btn-clear');
const btnExportJs = document.getElementById('btn-export-js');
const btnExportSvg = document.getElementById('btn-export-svg');

const fillEnabledEl = document.getElementById('fill-enabled');
const fillColorEl = document.getElementById('fill-color');
const strokeEnabledEl = document.getElementById('stroke-enabled');
const strokeColorEl = document.getElementById('stroke-color');
const strokeWeightEl = document.getElementById('stroke-weight');
const strokeWeightValEl = document.getElementById('stroke-weight-val');
const bgColorEl = document.getElementById('bg-color');

const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnDuplicate = document.getElementById('btn-duplicate');
const btnDelete = document.getElementById('btn-delete');
const btnTheme = document.getElementById('btn-theme');
const btnCopyJs = document.getElementById('btn-copy-js');
const btnCopySvg = document.getElementById('btn-copy-svg');

const canvasMetaEl = document.getElementById('canvas-meta');
const toolHintEl = document.getElementById('tool-hint');
const cursorCoordsEl = document.getElementById('cursor-coords');

const syncBadgeEl = document.getElementById('sync-badge');
const svgPaneEl = document.getElementById('svg-pane');
const svgBadgeEl = document.getElementById('svg-badge');
const jsEditorHost = document.getElementById('js-editor');
const svgEditorHost = document.getElementById('svg-editor');

const consoleBarEl = document.getElementById('console-bar');
const consoleTitleEl = document.getElementById('console-title');
const consoleOutputEl = document.getElementById('console-output');
const btnClearConsole = document.getElementById('btn-clear-console');

// ── State ────────────────────────────────────────────────────────
function loadInitialState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.model && Array.isArray(parsed.model.shapes)) {
        return {
          model: parsed.model,
          code: typeof parsed.code === 'string' ? parsed.code : modelToP5(parsed.model),
          mode: parsed.mode === 'custom' ? 'custom' : 'model',
        };
      }
    }
  } catch (_) {}

  const starter = createStarterModel();
  return {
    model: starter,
    code: modelToP5(starter),
    mode: 'model',
  };
}

function loadInitialTheme() {
  try {
    const saved = localStorage.getItem(THEME_KEY);
    if (saved === 'light' || saved === 'dark') return saved;
  } catch (_) {}
  return 'dark';
}

const initial = loadInitialState();

const state = {
  model: initial.model,
  mode: initial.mode, // 'model' | 'custom'
  theme: loadInitialTheme(),
  tool: 'circle',
  selectedId: null,
  autoRun: true,
  svgOpen: false,
  hasError: false,
  consoleEntries: [],
  style: {
    fillEnabled: true,
    fillHex: '#e0475b',
    strokeEnabled: true,
    strokeHex: '#ffffff',
    strokeWeight: 3,
  },
  undoStack: [],
  redoStack: [],
  drag: null, // active drawing or move gesture
  pendingShapePreview: null,
};

document.documentElement.setAttribute('data-theme', state.theme);

let codeDebounceTimer = null;
let svgDebounceTimer = null;
let pendingClearTimer = null;

// ── Helpers ──────────────────────────────────────────────────────
function persistState() {
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        model: state.model,
        code: jsEditor.getValue(),
        mode: state.mode,
      })
    );
  } catch (_) {}
}

function pushHistory() {
  state.undoStack.push(cloneModel(state.model));
  if (state.undoStack.length > MAX_HISTORY) {
    state.undoStack.shift();
  }
  state.redoStack = [];
  updateHistoryButtons();
}

function updateHistoryButtons() {
  btnUndo.disabled = state.undoStack.length === 0;
  btnRedo.disabled = state.redoStack.length === 0;
}

function setBadge(el, text, variant) {
  el.textContent = text;
  el.className = `status-badge status-${variant}`;
}

function setSyncStatus() {
  if (state.hasError) {
    setBadge(syncBadgeEl, 'Error', 'error');
  } else if (state.mode === 'custom') {
    setBadge(syncBadgeEl, 'Custom code', 'custom');
  } else {
    setBadge(syncBadgeEl, 'Synced', 'synced');
  }
  customBannerEl.hidden = state.mode !== 'custom';
  updateOverlayClass();
}

function updateOverlayClass() {
  overlayEl.classList.remove('mode-select', 'mode-interact', 'mode-locked');
  if (state.tool === 'interact') {
    overlayEl.classList.add('mode-interact');
  } else if (state.mode === 'custom') {
    overlayEl.classList.add('mode-locked');
  } else if (state.tool === 'select') {
    overlayEl.classList.add('mode-select');
  }
}

function updateMeta() {
  const count = state.model.shapes.length;
  const shapeLabel = state.mode === 'custom' ? 'custom sketch' : `${count} ${count === 1 ? 'shape' : 'shapes'}`;
  canvasMetaEl.textContent = `${roundNum(state.model.width)} × ${roundNum(state.model.height)} · ${shapeLabel}`;
  if (state.mode === 'custom' && state.tool !== 'interact') {
    toolHintEl.textContent = 'Custom code active · switch to Interact or Reset to shapes';
  } else {
    toolHintEl.textContent = TOOL_HINTS[state.tool] || '';
  }
  btnDuplicate.hidden = !state.selectedId || state.mode === 'custom';
  btnDelete.hidden = !state.selectedId || state.mode === 'custom';
}

function updateFrameDimensions() {
  const w = Math.max(1, Number(state.model.width) || 800);
  const h = Math.max(1, Number(state.model.height) || 600);
  overlayEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
  sketchFrameEl.style.background = formatCssColor(state.model.background || [255, 255, 255]);
  fitSketchFrame();
}

function fitSketchFrame() {
  const w = Math.max(1, Number(state.model.width) || 800);
  const h = Math.max(1, Number(state.model.height) || 600);
  const rect = canvasStageEl.getBoundingClientRect();
  const bannerHeight = customBannerEl.hidden ? 0 : customBannerEl.offsetHeight + 12;
  const availW = Math.max(120, rect.width - 40);
  const availH = Math.max(120, rect.height - 40 - bannerHeight);
  const scale = Math.min(availW / w, availH / h);
  sketchFrameEl.style.width = `${Math.floor(w * scale)}px`;
  sketchFrameEl.style.height = `${Math.floor(h * scale)}px`;
}

function clearConsole() {
  state.consoleEntries = [];
  consoleOutputEl.innerHTML = '';
  consoleBarEl.hidden = true;
  consoleBarEl.classList.remove('has-error');
  consoleTitleEl.textContent = 'Console';
}

function appendConsole(level, message) {
  state.consoleEntries.push({ level, message });
  if (state.consoleEntries.length > 50) {
    state.consoleEntries.shift();
    if (consoleOutputEl.firstChild) consoleOutputEl.firstChild.remove();
  }
  const line = document.createElement('div');
  line.className = `console-line ${level}`;
  line.textContent = message;
  consoleOutputEl.appendChild(line);
  consoleOutputEl.scrollTop = consoleOutputEl.scrollHeight;
  consoleBarEl.hidden = false;

  if (level === 'error') {
    consoleBarEl.classList.add('has-error');
    consoleTitleEl.textContent = 'Sketch Error';
  } else if (!consoleBarEl.classList.contains('has-error')) {
    consoleTitleEl.textContent = `Console (${state.consoleEntries.length})`;
  }
}

function getSelectedShape() {
  if (!state.selectedId) return null;
  return state.model.shapes.find((s) => s.id === state.selectedId) || null;
}

function syncStyleControlsFromSelection() {
  const shape = getSelectedShape();
  if (!shape) {
    fillEnabledEl.checked = state.style.fillEnabled;
    fillColorEl.value = state.style.fillHex;
    fillColorEl.disabled = !state.style.fillEnabled;
    strokeEnabledEl.checked = state.style.strokeEnabled;
    strokeColorEl.value = state.style.strokeHex;
    strokeColorEl.disabled = !state.style.strokeEnabled;
    strokeWeightEl.value = String(state.style.strokeWeight);
    strokeWeightValEl.textContent = String(state.style.strokeWeight);
  } else {
    if (shape.type !== 'line') {
      fillEnabledEl.checked = Boolean(shape.fill);
      if (shape.fill) fillColorEl.value = rgbToHex(shape.fill);
      fillColorEl.disabled = !shape.fill;
    }
    strokeEnabledEl.checked = Boolean(shape.stroke);
    if (shape.stroke) strokeColorEl.value = rgbToHex(shape.stroke);
    strokeColorEl.disabled = !shape.stroke;
    const sw = roundNum(shape.strokeWeight ?? 2, 0);
    strokeWeightEl.value = String(Math.max(1, Math.min(20, sw)));
    strokeWeightValEl.textContent = String(sw);
  }
  bgColorEl.value = rgbToHex(state.model.background || [255, 255, 255]);
}

function flashCustomBanner() {
  customBannerEl.classList.remove('flash');
  void customBannerEl.offsetWidth;
  customBannerEl.classList.add('flash');
  setTimeout(() => customBannerEl.classList.remove('flash'), 320);
}

// ── SVG Overlay Rendering (Preview & Selection) ──────────────────
function createSvgEl(tag, attrs = {}) {
  const el = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) {
    el.setAttribute(k, String(v));
  }
  return el;
}

function renderShapeToOverlay(shape, extraAttrs = {}) {
  const fill = shape.type === 'line' ? 'none' : formatCssColor(shape.fill);
  const stroke = formatCssColor(shape.stroke);
  const base = {
    fill,
    stroke,
    'stroke-width': shape.stroke ? shape.strokeWeight ?? 2 : 0,
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    ...extraAttrs,
  };

  switch (shape.type) {
    case 'circle':
      return createSvgEl('circle', { cx: shape.x, cy: shape.y, r: shape.d / 2, ...base });
    case 'ellipse':
      return createSvgEl('ellipse', { cx: shape.x, cy: shape.y, rx: shape.w / 2, ry: shape.h / 2, ...base });
    case 'rect':
      return createSvgEl('rect', { x: shape.x, y: shape.y, width: shape.w, height: shape.h, ...base });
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
      const pts = (shape.points || []).map(([x, y]) => `${x},${y}`).join(' ');
      return createSvgEl(shape.closed ? 'polygon' : 'polyline', { points: pts, ...base });
    }
    default:
      return null;
  }
}

function renderOverlay() {
  overlayEl.innerHTML = '';

  // Keep just-committed shape visible until sandboxed iframe paints its first frame
  if (state.pendingShapePreview) {
    const ghost = renderShapeToOverlay(state.pendingShapePreview);
    if (ghost) overlayEl.appendChild(ghost);
  }

  // Live preview while dragging a new shape or moving an existing shape
  if (state.drag?.kind === 'draw' && state.drag.preview) {
    const previewEl = renderShapeToOverlay(state.drag.preview, { opacity: 0.85 });
    if (previewEl) overlayEl.appendChild(previewEl);

    if (state.drag.preview.type === 'circle') {
      overlayEl.appendChild(
        createSvgEl('rect', {
          x: state.drag.preview.x - 3,
          y: state.drag.preview.y - 3,
          width: 6,
          height: 6,
          fill: '#ffffff',
          stroke: '#000000',
          'stroke-width': 1.5,
        })
      );
    }
  } else if (state.drag?.kind === 'move' && state.drag.movedShape) {
    const movedEl = renderShapeToOverlay(state.drag.movedShape, { opacity: 0.82 });
    if (movedEl) overlayEl.appendChild(movedEl);
    renderSelectionBox(state.drag.movedShape);
    return;
  }

  if (state.mode === 'model' && state.selectedId) {
    const selected = getSelectedShape();
    if (selected) renderSelectionBox(selected);
  }
}

function renderSelectionBox(shape) {
  const b = getShapeBounds(shape);
  const pad = 6;
  const x = b.x - pad;
  const y = b.y - pad;
  const w = Math.max(12, b.w + pad * 2);
  const h = Math.max(12, b.h + pad * 2);

  overlayEl.appendChild(
    createSvgEl('rect', {
      x,
      y,
      width: w,
      height: h,
      fill: 'none',
      stroke: '#000000',
      'stroke-width': 2.5,
      'pointer-events': 'none',
    })
  );

  overlayEl.appendChild(
    createSvgEl('rect', {
      x,
      y,
      width: w,
      height: h,
      fill: 'none',
      stroke: '#ffffff',
      'stroke-width': 1.25,
      'stroke-dasharray': '5 4',
      'pointer-events': 'none',
    })
  );

  const corners = [
    [x, y],
    [x + w, y],
    [x + w, y + h],
    [x, y + h],
  ];
  for (const [cx, cy] of corners) {
    overlayEl.appendChild(
      createSvgEl('rect', {
        x: cx - 3.5,
        y: cy - 3.5,
        width: 7,
        height: 7,
        fill: '#000000',
        stroke: '#ffffff',
        'stroke-width': 1.5,
        'pointer-events': 'none',
      })
    );
  }
}

// ── Sandboxed Runner & Editors ───────────────────────────────────
const runner = createSketchRunner({
  host: runnerHostEl,
  onReady({ width, height }) {
    if (pendingClearTimer) {
      clearTimeout(pendingClearTimer);
      pendingClearTimer = null;
    }
    state.pendingShapePreview = null;
    if (state.mode === 'custom' && width > 0 && height > 0) {
      if (state.model.width !== width || state.model.height !== height) {
        state.model.width = width;
        state.model.height = height;
        updateFrameDimensions();
        updateMeta();
      }
    }
    renderOverlay();
  },
  onError({ message }) {
    if (pendingClearTimer) {
      clearTimeout(pendingClearTimer);
      pendingClearTimer = null;
    }
    state.pendingShapePreview = null;
    state.hasError = true;
    setSyncStatus();
    appendConsole('error', message);
    renderOverlay();
  },
  onConsole({ level, message }) {
    appendConsole(level, message);
  },
});

function runSketch(code, previewShape = null) {
  state.hasError = false;
  clearConsole();
  if (previewShape) {
    state.pendingShapePreview = previewShape;
    if (pendingClearTimer) clearTimeout(pendingClearTimer);
    pendingClearTimer = setTimeout(() => {
      state.pendingShapePreview = null;
      renderOverlay();
    }, 600);
  }
  setSyncStatus();
  runner.run(code);
  renderOverlay();
}

function applyModelChange({
  pushUndo = false,
  run = true,
  previewShape = null,
  syncJs = true,
  syncSvg = true,
} = {}) {
  if (pushUndo) {
    // Callers should pushHistory() before mutating state.model when needed.
  }
  state.mode = 'model';
  const code = modelToP5(state.model);
  if (syncJs) {
    jsEditor.setValue(code, { silent: true });
  }
  if (syncSvg) {
    svgEditor.setValue(modelToSVG(state.model), { silent: true });
    setBadge(svgBadgeEl, 'Live', 'synced');
  }
  updateFrameDimensions();
  updateMeta();
  setSyncStatus();
  syncStyleControlsFromSelection();
  persistState();
  if (run) {
    runSketch(code, previewShape);
  } else {
    renderOverlay();
  }
}

const jsEditor = createCodeEditor({
  parent: jsEditorHost,
  initialDoc: initial.code,
  language: 'js',
  theme: state.theme,
  onRunShortcut: () => runSketch(jsEditor.getValue()),
  onChange(newCode) {
    if (codeDebounceTimer) clearTimeout(codeDebounceTimer);
    codeDebounceTimer = setTimeout(() => {
      handleCodeEdited(newCode);
    }, 240);
  },
});

const svgEditor = createCodeEditor({
  parent: svgEditorHost,
  initialDoc: modelToSVG(initial.model),
  language: 'xml',
  theme: state.theme,
  lineWrapping: true,
  onRunShortcut: () => runSketch(jsEditor.getValue()),
  onChange(newSvg) {
    if (svgDebounceTimer) clearTimeout(svgDebounceTimer);
    svgDebounceTimer = setTimeout(() => {
      handleSvgEdited(newSvg);
    }, 240);
  },
});

function applyTheme(nextTheme) {
  state.theme = nextTheme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', state.theme);
  btnTheme.title = state.theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme';
  jsEditor.setTheme(state.theme);
  svgEditor.setTheme(state.theme);
  try {
    localStorage.setItem(THEME_KEY, state.theme);
  } catch (_) {}
}

btnTheme.addEventListener('click', () => {
  applyTheme(state.theme === 'dark' ? 'light' : 'dark');
});

async function copyWithFeedback(button, text) {
  const orig = button.textContent;
  try {
    await navigator.clipboard.writeText(text);
    button.textContent = 'Copied';
  } catch (_) {
    button.textContent = 'Failed';
  }
  setTimeout(() => {
    button.textContent = orig;
  }, 1200);
}

btnCopyJs.addEventListener('click', () => copyWithFeedback(btnCopyJs, jsEditor.getValue()));
btnCopySvg.addEventListener('click', () => {
  const content = state.svgOpen ? svgEditor.getValue() : modelToSVG(state.model);
  copyWithFeedback(btnCopySvg, content);
});

function handleCodeEdited(code) {
  const parsed = tryParseP5ToModel(code, {
    width: state.model.width,
    height: state.model.height,
  });

  if (parsed.ok) {
    state.model = parsed.model;
    state.mode = 'model';
    if (state.selectedId && !state.model.shapes.some((s) => s.id === state.selectedId)) {
      state.selectedId = null;
    }
    svgEditor.setValue(modelToSVG(state.model), { silent: true });
    setBadge(svgBadgeEl, 'Live', 'synced');
    updateFrameDimensions();
    syncStyleControlsFromSelection();
  } else {
    state.mode = 'custom';
    state.selectedId = null;
    setBadge(svgBadgeEl, 'Paused', 'custom');
  }

  updateMeta();
  setSyncStatus();
  persistState();

  if (state.autoRun) {
    runSketch(code);
  } else {
    renderOverlay();
  }
}

function handleSvgEdited(svgText) {
  const parsed = svgToModel(svgText, {
    width: state.model.width,
    height: state.model.height,
  });

  if (!parsed.ok) {
    setBadge(svgBadgeEl, 'Invalid', 'error');
    svgBadgeEl.title = parsed.error || 'Could not parse SVG.';
    return;
  }

  svgBadgeEl.title = '';
  pushHistory();
  state.model = parsed.model;
  state.selectedId = null;
  setBadge(svgBadgeEl, 'Live', 'synced');
  applyModelChange({ syncSvg: false, run: state.autoRun });
}

// ── Coordinate Mapping & Drawing Gestures ────────────────────────
function getCanvasCoords(event) {
  const rect = overlayEl.getBoundingClientRect();
  const w = Number(state.model.width) || 800;
  const h = Number(state.model.height) || 600;
  const x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * w;
  const y = ((event.clientY - rect.top) / Math.max(1, rect.height)) * h;
  return {
    x: roundNum(Math.max(0, Math.min(w, x)), 0),
    y: roundNum(Math.max(0, Math.min(h, y)), 0),
  };
}

function currentStyleForTool(tool) {
  const stroke = state.style.strokeEnabled ? hexToRgb(state.style.strokeHex) : null;
  const fill = state.style.fillEnabled ? hexToRgb(state.style.fillHex) : null;
  const strokeWeight = state.style.strokeWeight;

  if (tool === 'line') {
    return {
      fill: null,
      stroke: stroke || hexToRgb(state.style.strokeHex) || [255, 255, 255],
      strokeWeight,
    };
  }
  if (tool === 'pen') {
    return {
      fill: null,
      stroke: stroke || [255, 255, 255],
      strokeWeight,
    };
  }
  return {
    fill: fill || (!stroke ? [255, 255, 255] : null),
    stroke,
    strokeWeight,
  };
}

function buildDraftShape(tool, start, curr, points, style) {
  if (tool === 'circle') {
    const r = Math.hypot(curr.x - start.x, curr.y - start.y);
    return {
      id: nextShapeId(),
      type: 'circle',
      x: start.x,
      y: start.y,
      d: roundNum(r * 2, 0),
      ...style,
    };
  }
  if (tool === 'rect') {
    const x = Math.min(start.x, curr.x);
    const y = Math.min(start.y, curr.y);
    const w = Math.abs(curr.x - start.x);
    const h = Math.abs(curr.y - start.y);
    return {
      id: nextShapeId(),
      type: 'rect',
      x,
      y,
      w,
      h,
      ...style,
    };
  }
  if (tool === 'line') {
    return {
      id: nextShapeId(),
      type: 'line',
      x1: start.x,
      y1: start.y,
      x2: curr.x,
      y2: curr.y,
      ...style,
    };
  }
  if (tool === 'pen') {
    return {
      id: nextShapeId(),
      type: 'path',
      points: points.slice(),
      closed: false,
      ...style,
    };
  }
  return null;
}

overlayEl.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || state.tool === 'interact') return;
  if (state.mode === 'custom') {
    flashCustomBanner();
    return;
  }

  overlayEl.setPointerCapture(event.pointerId);
  const pt = getCanvasCoords(event);

  if (state.tool === 'select') {
    const hit = hitTestShapes(state.model.shapes, pt.x, pt.y);
    state.selectedId = hit ? hit.id : null;
    syncStyleControlsFromSelection();
    updateMeta();

    if (hit) {
      state.drag = {
        kind: 'move',
        pointerId: event.pointerId,
        start: pt,
        origShape: hit,
        movedShape: hit,
        moved: false,
      };
    } else {
      state.drag = null;
    }
    renderOverlay();
    return;
  }

  const style = currentStyleForTool(state.tool);
  const points = state.tool === 'pen' ? [[pt.x, pt.y]] : [];
  state.selectedId = null;
  updateMeta();
  state.drag = {
    kind: 'draw',
    pointerId: event.pointerId,
    tool: state.tool,
    start: pt,
    points,
    style,
    preview: null,
  };
});

overlayEl.addEventListener('pointermove', (event) => {
  const pt = getCanvasCoords(event);
  cursorCoordsEl.textContent = `x: ${pt.x}, y: ${pt.y}`;

  if (!state.drag || state.drag.pointerId !== event.pointerId) return;

  if (state.drag.kind === 'move') {
    const dx = pt.x - state.drag.start.x;
    const dy = pt.y - state.drag.start.y;
    if (Math.hypot(dx, dy) > 1) {
      state.drag.moved = true;
    }
    state.drag.movedShape = translateShape(state.drag.origShape, dx, dy);
    renderOverlay();
    return;
  }

  if (state.drag.kind === 'draw') {
    if (state.drag.tool === 'pen') {
      const last = state.drag.points[state.drag.points.length - 1];
      if (!last || Math.hypot(pt.x - last[0], pt.y - last[1]) >= 2) {
        state.drag.points.push([pt.x, pt.y]);
      }
    }
    state.drag.preview = buildDraftShape(
      state.drag.tool,
      state.drag.start,
      pt,
      state.drag.points,
      state.drag.style
    );
    renderOverlay();
  }
});

function finishDrag(event) {
  if (!state.drag || (event && state.drag.pointerId !== event.pointerId)) return;
  const drag = state.drag;
  state.drag = null;

  if (drag.kind === 'move') {
    if (drag.moved && drag.movedShape) {
      pushHistory();
      const idx = state.model.shapes.findIndex((s) => s.id === drag.origShape.id);
      if (idx !== -1) {
        state.model.shapes[idx] = drag.movedShape;
      }
      applyModelChange({ previewShape: drag.movedShape });
    } else {
      renderOverlay();
    }
    return;
  }

  if (drag.kind === 'draw' && drag.preview) {
    let finalShape = drag.preview;
    let valid = false;

    if (finalShape.type === 'circle') {
      valid = finalShape.d >= 6;
    } else if (finalShape.type === 'rect') {
      valid = finalShape.w >= 4 && finalShape.h >= 4;
    } else if (finalShape.type === 'line') {
      valid = Math.hypot(finalShape.x2 - finalShape.x1, finalShape.y2 - finalShape.y1) >= 4;
    } else if (finalShape.type === 'path') {
      finalShape = { ...finalShape, points: simplifyPoints(finalShape.points, 2.4) };
      valid = finalShape.points.length >= 2;
    }

    if (valid) {
      pushHistory();
      state.model.shapes.push(finalShape);
      applyModelChange({ previewShape: finalShape });
      return;
    }
  }

  renderOverlay();
}

overlayEl.addEventListener('pointerup', finishDrag);
overlayEl.addEventListener('pointercancel', finishDrag);
overlayEl.addEventListener('pointerleave', () => {
  if (!state.drag) {
    cursorCoordsEl.textContent = 'x: —, y: —';
  }
});

// ── Toolbar & Controls ───────────────────────────────────────────
function setTool(tool) {
  state.tool = tool;
  for (const btn of toolButtons) {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  }
  if (tool !== 'select') {
    state.selectedId = null;
    syncStyleControlsFromSelection();
  }
  updateOverlayClass();
  updateMeta();
  renderOverlay();
}

for (const btn of toolButtons) {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
}

btnRun.addEventListener('click', () => {
  runSketch(jsEditor.getValue());
});

toggleAutoRun.addEventListener('change', () => {
  state.autoRun = toggleAutoRun.checked;
});

btnToggleSvg.addEventListener('click', () => {
  state.svgOpen = !state.svgOpen;
  svgPaneEl.hidden = !state.svgOpen;
  btnToggleSvg.setAttribute('aria-pressed', String(state.svgOpen));
  if (state.svgOpen && state.mode === 'model') {
    svgEditor.setValue(modelToSVG(state.model), { silent: true });
    setBadge(svgBadgeEl, 'Live', 'synced');
  }
});

btnClear.addEventListener('click', () => {
  pushHistory();
  state.model = createEmptyModel(state.model.width, state.model.height);
  state.selectedId = null;
  applyModelChange({ run: true });
});

btnBannerInteract.addEventListener('click', () => setTool('interact'));

btnBannerReset.addEventListener('click', () => {
  applyModelChange({ run: true });
});

function downloadFile(filename, content, mimeType) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

btnExportJs.addEventListener('click', () => {
  downloadFile('sketch.js', jsEditor.getValue(), 'application/javascript;charset=utf-8');
});

btnExportSvg.addEventListener('click', () => {
  const svgContent = state.svgOpen ? svgEditor.getValue() : modelToSVG(state.model);
  downloadFile('sketch.svg', svgContent, 'image/svg+xml;charset=utf-8');
  if (state.mode === 'custom') {
    appendConsole(
      'warn',
      'Exported the last synced shape model as SVG (arbitrary generative code cannot be auto-converted).'
    );
  }
});

btnClearConsole.addEventListener('click', clearConsole);

// Style controls (update active tool style AND selected shape if any)
function mutateSelectedStyle(updater, recordUndo = true) {
  const shape = getSelectedShape();
  if (!shape || state.mode !== 'model') return;
  if (recordUndo) pushHistory();
  updater(shape);
  applyModelChange({ run: true, previewShape: shape });
}

fillEnabledEl.addEventListener('change', () => {
  state.style.fillEnabled = fillEnabledEl.checked;
  fillColorEl.disabled = !fillEnabledEl.checked;
  mutateSelectedStyle((s) => {
    if (s.type !== 'line') {
      s.fill = fillEnabledEl.checked ? hexToRgb(fillColorEl.value) : null;
    }
  });
});

fillColorEl.addEventListener('input', () => {
  state.style.fillHex = fillColorEl.value;
  if (!fillEnabledEl.checked) return;
  mutateSelectedStyle((s) => {
    if (s.type !== 'line') s.fill = hexToRgb(fillColorEl.value);
  }, false);
});

strokeEnabledEl.addEventListener('change', () => {
  state.style.strokeEnabled = strokeEnabledEl.checked;
  strokeColorEl.disabled = !strokeEnabledEl.checked;
  mutateSelectedStyle((s) => {
    s.stroke = strokeEnabledEl.checked ? hexToRgb(strokeColorEl.value) : null;
  });
});

strokeColorEl.addEventListener('input', () => {
  state.style.strokeHex = strokeColorEl.value;
  if (!strokeEnabledEl.checked) return;
  mutateSelectedStyle((s) => {
    s.stroke = hexToRgb(strokeColorEl.value);
  }, false);
});

strokeWeightEl.addEventListener('input', () => {
  const weight = Number(strokeWeightEl.value) || 1;
  state.style.strokeWeight = weight;
  strokeWeightValEl.textContent = String(weight);
  mutateSelectedStyle((s) => {
    s.strokeWeight = weight;
  }, false);
});

bgColorEl.addEventListener('input', () => {
  if (state.mode !== 'model') return;
  const rgb = hexToRgb(bgColorEl.value);
  if (!rgb) return;
  state.model.background = rgb;
  applyModelChange({ run: true });
});

function undo() {
  if (state.undoStack.length === 0) return;
  state.redoStack.push(cloneModel(state.model));
  state.model = state.undoStack.pop();
  state.selectedId = null;
  updateHistoryButtons();
  applyModelChange({ run: true });
}

function redo() {
  if (state.redoStack.length === 0) return;
  state.undoStack.push(cloneModel(state.model));
  state.model = state.redoStack.pop();
  state.selectedId = null;
  updateHistoryButtons();
  applyModelChange({ run: true });
}

function duplicateSelected() {
  const shape = getSelectedShape();
  if (!shape || state.mode !== 'model') return;
  pushHistory();
  const copy = { ...translateShape(shape, 24, 24), id: nextShapeId() };
  if (copy.fill) copy.fill = [...copy.fill];
  if (copy.stroke) copy.stroke = [...copy.stroke];
  state.model.shapes.push(copy);
  state.selectedId = copy.id;
  applyModelChange({ run: true, previewShape: copy });
}

function deleteSelected() {
  if (!state.selectedId || state.mode !== 'model') return;
  pushHistory();
  state.model.shapes = state.model.shapes.filter((s) => s.id !== state.selectedId);
  state.selectedId = null;
  applyModelChange({ run: true });
}

btnUndo.addEventListener('click', undo);
btnRedo.addEventListener('click', redo);
btnDuplicate.addEventListener('click', duplicateSelected);
btnDelete.addEventListener('click', deleteSelected);

// ── Keyboard Shortcuts ───────────────────────────────────────────
function isTypingTarget(target) {
  if (!target) return false;
  const tag = target.tagName;
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  if (target.isContentEditable) return true;
  if (target.closest?.('.cm-editor')) return true;
  return false;
}

window.addEventListener('keydown', (event) => {
  const mod = event.metaKey || event.ctrlKey;

  if (mod && event.key === 'Enter') {
    event.preventDefault();
    runSketch(jsEditor.getValue());
    return;
  }

  if (isTypingTarget(event.target)) return;

  if (mod && event.key.toLowerCase() === 'z') {
    event.preventDefault();
    if (event.shiftKey) redo();
    else undo();
    return;
  }

  if (mod && event.key.toLowerCase() === 'y') {
    event.preventDefault();
    redo();
    return;
  }

  if (mod && event.key.toLowerCase() === 'd') {
    if (state.selectedId && state.mode === 'model') {
      event.preventDefault();
      duplicateSelected();
    }
    return;
  }

  switch (event.key.toLowerCase()) {
    case 'v':
      setTool('select');
      break;
    case 'p':
      setTool('pen');
      break;
    case 'c':
      setTool('circle');
      break;
    case 'r':
      setTool('rect');
      break;
    case 'l':
      setTool('line');
      break;
    case 'i':
      setTool('interact');
      break;
    case 'escape':
      if (state.drag) {
        state.drag = null;
        renderOverlay();
      } else if (state.selectedId) {
        state.selectedId = null;
        syncStyleControlsFromSelection();
        updateMeta();
        renderOverlay();
      }
      break;
    case 'delete':
    case 'backspace':
      if (state.selectedId && state.mode === 'model') {
        event.preventDefault();
        deleteSelected();
      }
      break;
  }
});

// ── Resizable Split Divider ──────────────────────────────────────
let resizing = false;

splitDividerEl.addEventListener('pointerdown', (event) => {
  resizing = true;
  splitDividerEl.classList.add('dragging');
  splitDividerEl.setPointerCapture(event.pointerId);
});

splitDividerEl.addEventListener('pointermove', (event) => {
  if (!resizing) return;
  const rect = workspaceEl.getBoundingClientRect();
  const isStacked = window.innerWidth <= 860;

  if (isStacked) {
    const ratio = Math.max(0.25, Math.min(0.75, (event.clientY - rect.top) / Math.max(1, rect.height)));
    workspaceEl.style.gridTemplateRows = `${(ratio * 100).toFixed(1)}% 1px ${((1 - ratio) * 100).toFixed(1)}%`;
    workspaceEl.style.gridTemplateColumns = '';
  } else {
    const ratio = Math.max(0.28, Math.min(0.76, (event.clientX - rect.left) / Math.max(1, rect.width)));
    workspaceEl.style.gridTemplateColumns = `${(ratio * 100).toFixed(1)}% 1px ${((1 - ratio) * 100).toFixed(1)}%`;
    workspaceEl.style.gridTemplateRows = '';
  }
  fitSketchFrame();
});

function stopResize() {
  if (!resizing) return;
  resizing = false;
  splitDividerEl.classList.remove('dragging');
}

splitDividerEl.addEventListener('pointerup', stopResize);
splitDividerEl.addEventListener('pointercancel', stopResize);

const resizeObserver = new ResizeObserver(() => fitSketchFrame());
resizeObserver.observe(canvasStageEl);
window.addEventListener('resize', () => {
  if (window.innerWidth <= 860) {
    workspaceEl.style.gridTemplateColumns = '';
  } else {
    workspaceEl.style.gridTemplateRows = '';
  }
  fitSketchFrame();
});

// ── Boot ─────────────────────────────────────────────────────────
applyTheme(state.theme);
updateHistoryButtons();
updateFrameDimensions();
syncStyleControlsFromSelection();
updateMeta();
setSyncStatus();
runSketch(initial.code);
