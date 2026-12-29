import {
  alignShapeToCanvas,
  boundsIntersect,
  cloneModel,
  cloneShape,
  createEmptyModel,
  createStarterModel,
  ensureUniqueShapeIds,
  formatCssColor,
  getColorAlphaPercent,
  getCombinedBounds,
  getRotatedRectCorners,
  getShapeBounds,
  getShapeCenter,
  getShapeLabel,
  hexToRgb,
  hitTestShapes,
  nextShapeId,
  normalizeAngle,
  resizeShapeByHandle,
  rgbToHex,
  rotatePoint,
  rotateShape,
  roundNum,
  scaleShape,
  simplifyPoints,
  translateShape,
  withColorAlphaPercent,
} from './model.js';
import { bakeShapesIntoP5, emitOverlayDrawBody, modelToP5, tryParseP5ToModel } from './codegen.js';
import { GENERATIVE_STYLES, convertModelToGenerative } from './generative.js';
import { modelToSVG, svgToModel } from './svg.js';
import { createSketchRunner } from './runner.js';
import { createCodeEditor } from './editor.js';

const STORAGE_KEY = 'draw5:v3';
const THEME_KEY = 'draw5:theme';
const SVG_NS = 'http://www.w3.org/2000/svg';
const MAX_HISTORY = 50;

const DEFAULT_GENERATIVE_CODE = `const SIZE = 1000;
const ART = 500;
const OFFSET = 250;

const RINGS = 50;
const SEGMENTS = 100;

const MIN_COLOR = 155;
const MAX_COLOR = 255;

let palette = [];
let viewScale = 1;

function computeScale() {
  viewScale = min(1, windowWidth / SIZE, windowHeight / SIZE);
}

function setup() {
  computeScale();
  createCanvas(SIZE * viewScale, SIZE * viewScale);
  pixelDensity(1);
  noLoop();
  noStroke();
  generateArt();
}

function windowResized() {
  computeScale();
  resizeCanvas(SIZE * viewScale, SIZE * viewScale);
  generateArt();
}

function pickColor() {
  return color(
    random(MIN_COLOR, MAX_COLOR),
    random(MIN_COLOR, MAX_COLOR),
    random(MIN_COLOR, MAX_COLOR)
  );
}

function generateArt() {
  background(0);
  randomSeed(floor(random(1000000)));

  palette = [];
  for (let i = 0; i < 32; i++) {
    palette.push(pickColor());
  }

  const twist = random(0.08, 0.22);
  const baseRotation = random(TWO_PI);
  const radialJitter = random(0.015, 0.04);

  push();
  scale(viewScale);
  translate(OFFSET + ART / 2, OFFSET + ART / 2);

  const maxRadius = ART / 2 - 8;
  const minRadius = 12;

  for (let ring = 0; ring < RINGS; ring++) {
    const t = ring / (RINGS - 1);
    const rOuter = lerp(minRadius, maxRadius, t);
    const rInner = rOuter - ((maxRadius - minRadius) / RINGS) * 1.15;

    const rotation = baseRotation + ring * twist;
    const segmentAngle = TWO_PI / SEGMENTS;

    for (let seg = 0; seg < SEGMENTS; seg++) {
      const a1 = rotation + seg * segmentAngle;
      const a2 =
        a1 + segmentAngle * (0.92 + random(-radialJitter, radialJitter));

      const colorIndex = (seg + ring * 3 + floor(ring / 4)) % palette.length;
      fill(palette[colorIndex]);

      beginShape();
      vertex(cos(a1) * rOuter, sin(a1) * rOuter);
      vertex(cos(a2) * rOuter, sin(a2) * rOuter);
      vertex(cos(a2) * rInner, sin(a2) * rInner);
      vertex(cos(a1) * rInner, sin(a1) * rInner);
      endShape(CLOSE);
    }
  }

  fill(palette[0]);
  circle(0, 0, minRadius * 1.6);

  pop();
}

function mousePressed() {
  if (mouseX >= 0 && mouseX <= width && mouseY >= 0 && mouseY <= height) {
    generateArt();
  }
}

function keyPressed() {
  if (key === " ") generateArt();
}
`;

const TOOL_HINTS = {
  select: 'Click or drag box to select · Shift+click multi-select · double-click path for points',
  pencil: 'Drag to sketch a thin freehand stroke',
  brush: 'Drag to paint a variable-width stroke · [ / ] to resize brush',
  pen: 'Click to place points (Shift 45°) · click start to close polygon · Enter finishes even 1 pt or line',
  circle: 'Drag outward from center to draw a circle',
  ellipse: 'Drag to draw an ellipse · Shift to lock circle',
  rect: 'Drag to draw a rectangle · Shift for square',
  polygon: 'Drag outward from center · Shift snaps 15° · Up/Down arrows change sides',
  star: 'Drag outward from center · Shift snaps 15° · Up/Down points · Left/Right inner %',
  line: 'Drag to draw a line · Shift to snap 45°',
};

// ── DOM References ───────────────────────────────────────────────
const appShellEl = document.getElementById('app');
const workspaceEl = document.getElementById('workspace');
const splitDividerEl = document.getElementById('split-divider');
const canvasStageEl = document.getElementById('canvas-stage');
const sketchFrameEl = document.getElementById('sketch-frame');
const runnerHostEl = document.getElementById('runner-host');
const overlayEl = document.getElementById('draw-overlay');

const toolButtons = Array.from(document.querySelectorAll('.tool-btn'));
const btnRun = document.getElementById('btn-run');
const toggleAutoRun = document.getElementById('toggle-autorun');
const btnModeDraw = document.getElementById('btn-mode-draw');
const btnModeGen = document.getElementById('btn-mode-gen');
const btnToggleSvg = document.getElementById('btn-toggle-svg');
const btnOpenFile = document.getElementById('btn-open-file');
const menuOpen = document.getElementById('menu-open');
const btnOpenReplace = document.getElementById('btn-open-replace');
const btnOpenMerge = document.getElementById('btn-open-merge');
const fileOpenInput = document.getElementById('file-open-input');
const dropOverlayEl = document.getElementById('drop-overlay');
const appToastEl = document.getElementById('app-toast');
const appToastTextEl = document.getElementById('app-toast-text');
const btnSave = document.getElementById('btn-save');
const saveDirtyDotEl = document.getElementById('save-dirty-dot');
const btnSaveAs = document.getElementById('btn-save-as');
const btnExport = document.getElementById('btn-export');
const menuExport = document.getElementById('menu-export');
const btnExportJs = document.getElementById('btn-export-js');
const btnExportSvg = document.getElementById('btn-export-svg');
const btnExportPng = document.getElementById('btn-export-png');
const btnClear = document.getElementById('btn-clear');
const btnPalette = document.getElementById('btn-palette');
const btnShortcuts = document.getElementById('btn-shortcuts');
const btnTheme = document.getElementById('btn-theme');
const paletteModalEl = document.getElementById('palette-modal');
const paletteModalCloseBtn = document.getElementById('palette-modal-close');
const paletteModalDoneBtn = document.getElementById('palette-modal-done');
const palModeSharedBtn = document.getElementById('pal-mode-shared');
const palModeRgbBtn = document.getElementById('pal-mode-rgb');
const palCountInput = document.getElementById('pal-count');
const palSharedInputsEl = document.getElementById('pal-shared-inputs');
const palRgbInputsEl = document.getElementById('pal-rgb-inputs');
const palMinInput = document.getElementById('pal-min');
const palMaxInput = document.getElementById('pal-max');
const palRMinInput = document.getElementById('pal-r-min');
const palRMaxInput = document.getElementById('pal-r-max');
const palGMinInput = document.getElementById('pal-g-min');
const palGMaxInput = document.getElementById('pal-g-max');
const palBMinInput = document.getElementById('pal-b-min');
const palBMaxInput = document.getElementById('pal-b-max');
const palPresetBtns = Array.from(document.querySelectorAll('.palette-preset-btn'));
const palExprEl = document.getElementById('pal-expr');
const palCopyExprBtn = document.getElementById('pal-copy-expr');
const palSwatchesEl = document.getElementById('pal-swatches');
const palRollBtn = document.getElementById('pal-roll');
const palCopyHexBtn = document.getElementById('pal-copy-hex');
const palCopyP5Btn = document.getElementById('pal-copy-p5');
const shortcutsModalEl = document.getElementById('shortcuts-modal');
const shortcutsModalCloseBtn = document.getElementById('shortcuts-modal-close');
const shortcutsModalDoneBtn = document.getElementById('shortcuts-modal-done');

// Style bar
const fillEnabledEl = document.getElementById('fill-enabled');
const fillColorEl = document.getElementById('fill-color');
const fillHexEl = document.getElementById('fill-hex');
const strokeEnabledEl = document.getElementById('stroke-enabled');
const strokeColorEl = document.getElementById('stroke-color');
const strokeHexEl = document.getElementById('stroke-hex');
const strokeWeightEl = document.getElementById('stroke-weight');
const strokeWeightValEl = document.getElementById('stroke-weight-val');
const polygonSidesWrapEl = document.getElementById('polygon-sides-wrap');
const polygonSidesInput = document.getElementById('polygon-sides');
const starPointsWrapEl = document.getElementById('star-points-wrap');
const starPointsInput = document.getElementById('star-points');
const starInnerWrapEl = document.getElementById('star-inner-wrap');
const starInnerInput = document.getElementById('star-inner');
const btnGrid = document.getElementById('btn-grid');
const btnSnap = document.getElementById('btn-snap');
const btnGuides = document.getElementById('btn-guides');
const btnAddVGuide = document.getElementById('btn-add-v-guide');
const btnAddHGuide = document.getElementById('btn-add-h-guide');
const btnClearGuides = document.getElementById('btn-clear-guides');
const guidesListEl = document.getElementById('guides-list');

const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnDuplicate = document.getElementById('btn-duplicate');
const btnDelete = document.getElementById('btn-delete');

// Inspector
const inspectorEl = document.getElementById('inspector');
const inspectorBackdropEl = document.getElementById('inspector-backdrop');
const btnToggleInspector = document.getElementById('btn-toggle-inspector');
const inspectorCloseBtn = document.getElementById('inspector-close-btn');
const inspectorCanvasSection = document.getElementById('inspector-canvas-section');
const inspectorShapeSection = document.getElementById('inspector-shape-section');
const canvasWInput = document.getElementById('canvas-w');
const canvasHInput = document.getElementById('canvas-h');
const bgColorEl = document.getElementById('bg-color');
const bgHexEl = document.getElementById('bg-hex');
const gridStepEl = document.getElementById('grid-step');

const inspectorShapeTitle = document.getElementById('inspector-shape-title');
const btnDeselect = document.getElementById('btn-deselect');
const inspectorGeomEl = document.getElementById('inspector-geom');
const inspectorPathRow = document.getElementById('inspector-path-row');
const shapeClosedEl = document.getElementById('shape-closed');
const btnEditVertices = document.getElementById('btn-edit-vertices');

const inspectorFillGroup = document.getElementById('inspector-fill-group');
const inspFillEnabled = document.getElementById('insp-fill-enabled');
const inspFillColor = document.getElementById('insp-fill-color');
const inspFillHex = document.getElementById('insp-fill-hex');
const inspFillAlpha = document.getElementById('insp-fill-alpha');
const inspFillAlphaVal = document.getElementById('insp-fill-alpha-val');
const inspStrokeEnabled = document.getElementById('insp-stroke-enabled');
const inspStrokeColor = document.getElementById('insp-stroke-color');
const inspStrokeHex = document.getElementById('insp-stroke-hex');
const inspStrokeWeight = document.getElementById('insp-stroke-weight');
const inspStrokeWeightVal = document.getElementById('insp-stroke-weight-val');
const inspStrokeAlpha = document.getElementById('insp-stroke-alpha');
const inspStrokeAlphaVal = document.getElementById('insp-stroke-alpha-val');

const alignToModeEl = document.getElementById('align-to-mode');
const alignKeyHintEl = document.getElementById('align-key-hint');
const distributeGapInput = document.getElementById('distribute-gap');
const alignButtons = Array.from(document.querySelectorAll('[data-align]'));
const distributeButtons = Array.from(document.querySelectorAll('[data-distribute]'));
const inspForward = document.getElementById('insp-forward');
const inspBackward = document.getElementById('insp-backward');
const inspDup = document.getElementById('insp-dup');
const inspDel = document.getElementById('insp-del');

const refAnchorDots = Array.from(document.querySelectorAll('.ref-anchor-dot'));
const btnLockAspect = document.getElementById('btn-lock-aspect');
const inspRotationInput = document.getElementById('insp-rotation');
const inspScaleInput = document.getElementById('insp-scale');
const inspRotCcw = document.getElementById('insp-rot-ccw');
const inspRotCw = document.getElementById('insp-rot-cw');
const inspFlipH = document.getElementById('insp-flip-h');
const inspFlipV = document.getElementById('insp-flip-v');

const penDraftBarEl = document.getElementById('pen-draft-bar');
const penDraftCountEl = document.getElementById('pen-draft-count');
const btnPenUndo = document.getElementById('btn-pen-undo');
const btnPenClose = document.getElementById('btn-pen-close');
const btnPenFinish = document.getElementById('btn-pen-finish');
const btnPenCancel = document.getElementById('btn-pen-cancel');

const layerCountEl = document.getElementById('layer-count');
const layersListEl = document.getElementById('layers-list');

// Footer & editors
const canvasMetaEl = document.getElementById('canvas-meta');
const toolHintEl = document.getElementById('tool-hint');
const cursorCoordsEl = document.getElementById('cursor-coords');

const syncBadgeEl = document.getElementById('sync-badge');
const svgPaneEl = document.getElementById('svg-pane');
const svgBadgeEl = document.getElementById('svg-badge');
const jsEditorHost = document.getElementById('js-editor');
const svgEditorHost = document.getElementById('svg-editor');
const btnCopyJs = document.getElementById('btn-copy-js');
const btnOpenP5 = document.getElementById('btn-open-p5');
const btnCopySvg = document.getElementById('btn-copy-svg');
const btnOpenSvgViewer = document.getElementById('btn-open-svg-viewer');
const p5ModalEl = document.getElementById('p5-modal');
const p5ModalTitleEl = document.getElementById('p5-modal-title');
const p5ModalBodyEl = document.getElementById('p5-modal-body');
const p5ModalCloseBtn = document.getElementById('p5-modal-close');
const p5ModalCancelBtn = document.getElementById('p5-modal-cancel');
const p5ModalOpenLink = document.getElementById('p5-modal-open');

const btnConvertGen = document.getElementById('btn-convert-gen');
const genModalEl = document.getElementById('gen-convert-modal');
const genModalCloseBtn = document.getElementById('gen-modal-close');
const genModalCancelBtn = document.getElementById('gen-modal-cancel');
const genModalConfirmBtn = document.getElementById('gen-modal-confirm');
const genStyleGridEl = document.getElementById('gen-style-grid');
const genStyleDescEl = document.getElementById('gen-style-desc');
const genIntensityEl = document.getElementById('gen-intensity');
const genIntensityValEl = document.getElementById('gen-intensity-val');
const genPaletteShiftEl = document.getElementById('gen-palette-shift');
const genPaletteShiftValEl = document.getElementById('gen-palette-shift-val');
const genPreserveBgEl = document.getElementById('gen-preserve-bg');
const genAnimateEl = document.getElementById('gen-animate');

const consoleBarEl = document.getElementById('console-bar');
const consoleTitleEl = document.getElementById('console-title');
const consoleOutputEl = document.getElementById('console-output');
const btnClearConsole = document.getElementById('btn-clear-console');

// ── State ────────────────────────────────────────────────────────
let guideSeq = 1;

function createUniqueGuideId(existing = []) {
  const used = new Set(existing.map((g) => g.id));
  let id = `g-${Date.now().toString(36)}-${guideSeq++}`;
  while (used.has(id)) {
    id = `g-${Date.now().toString(36)}-${guideSeq++}`;
  }
  return id;
}

function sanitizeUserGuides(rawGuides) {
  if (!Array.isArray(rawGuides)) return [];
  const used = new Set();
  const clean = [];
  for (const item of rawGuides) {
    if (!item || (item.axis !== 'x' && item.axis !== 'y')) continue;
    const pos = Number(item.pos);
    if (!Number.isFinite(pos)) continue;
    let id = typeof item.id === 'string' && item.id ? item.id : createUniqueGuideId(clean);
    if (used.has(id)) {
      id = createUniqueGuideId(clean);
    }
    used.add(id);
    clean.push({ id, axis: item.axis, pos: roundNum(pos, 0) });
  }
  return clean;
}

function loadInitialState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.model && Array.isArray(parsed.model.shapes)) {
        const overlayShapes = Array.isArray(parsed.overlayShapes) ? parsed.overlayShapes : [];
        ensureUniqueShapeIds(parsed.model.shapes, overlayShapes);
        return {
          model: parsed.model,
          overlayShapes,
          userGuides: sanitizeUserGuides(parsed.userGuides),
          showGuides: parsed.showGuides !== false,
          generativeCode:
            typeof parsed.generativeCode === 'string' && parsed.generativeCode.trim()
              ? parsed.generativeCode
              : DEFAULT_GENERATIVE_CODE,
          code: typeof parsed.code === 'string' ? parsed.code : modelToP5(parsed.model),
          mode: parsed.mode === 'custom' ? 'custom' : 'model',
        };
      }
    }
  } catch (_) {}

  const starter = createStarterModel();
  return {
    model: starter,
    overlayShapes: [],
    userGuides: [],
    showGuides: true,
    generativeCode: DEFAULT_GENERATIVE_CODE,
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
  customCanvasSize: null,
  overlayShapes: initial.overlayShapes,
  generativeCode: initial.generativeCode,
  mode: initial.mode, // 'model' | 'custom'
  theme: loadInitialTheme(),
  tool: 'select',
  selectedIds: [],
  keyObjectId: null,
  alignTo: 'canvas', // 'canvas' | 'selection' | 'key'
  refAnchor: { x: 0.5, y: 0.5 },
  lockAspect: false,
  polygonSides: 6,
  starPoints: 5,
  starInner: 45,
  vertexEditMode: false,
  autoRun: true,
  inspectorOpen: window.innerWidth > 960,
  svgOpen: initial.mode !== 'custom',
  showGrid: false,
  snapToGrid: false,
  showGuides: initial.showGuides,
  userGuides: initial.userGuides,
  hoveredGuideId: null,
  smartGuides: [],
  gridStep: 20,
  hasError: false,
  consoleEntries: [],
  style: {
    fillEnabled: true,
    fillHex: '#e0475b',
    strokeEnabled: true,
    strokeHex: '#ffffff',
    strokeWeight: 3,
    brushSize: 18,
  },
  brushCursor: null,
  fileLinks: {
    model: { handle: null, name: null, kind: null, savedContent: null },
    custom: { handle: null, name: null, kind: null, savedContent: null },
  },
  undoStack: [],
  redoStack: [],
  drag: null, // draw | move | resize | vertex | marquee | guide
  penDraft: null, // { points: [[x, y], ...], hover: {x, y} | null }
  guides: { x: null, y: null },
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
        overlayShapes: state.overlayShapes,
        userGuides: state.userGuides,
        showGuides: state.showGuides,
        generativeCode: state.generativeCode,
        code: jsEditor.getValue(),
        mode: state.mode,
      })
    );
  } catch (_) {}
}

function getActiveShapes() {
  return state.mode === 'custom' ? state.overlayShapes : state.model.shapes;
}

function setActiveShapes(nextShapes) {
  if (state.mode === 'custom') {
    state.overlayShapes = nextShapes;
  } else {
    state.model.shapes = nextShapes;
  }
}

function snapshotState() {
  return {
    model: cloneModel(state.model),
    overlayShapes: state.overlayShapes.map(cloneShape),
    mode: state.mode,
    code: typeof jsEditor !== 'undefined' ? jsEditor.getValue() : '',
  };
}

function pushHistory() {
  state.undoStack.push(snapshotState());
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
  const isGen = state.mode === 'custom';
  document.documentElement.classList.toggle('is-generative', isGen);
  appShellEl.classList.toggle('is-generative', isGen);

  if (state.hasError) {
    setBadge(syncBadgeEl, 'Error', 'error');
  } else if (isGen) {
    setBadge(syncBadgeEl, 'Generative', 'custom');
  } else {
    setBadge(syncBadgeEl, 'Synced', 'synced');
  }

  btnModeDraw.classList.toggle('active', !isGen);
  btnModeDraw.setAttribute('aria-pressed', String(!isGen));
  btnModeGen.classList.toggle('active', isGen);
  btnModeGen.setAttribute('aria-pressed', String(isGen));

  // Grey out SVG toggle + Export SVG in generative mode
  btnToggleSvg.classList.toggle('is-disabled', isGen);
  btnToggleSvg.setAttribute('aria-disabled', String(isGen));
  if (isGen) {
    btnToggleSvg.removeAttribute('title');
  } else {
    btnToggleSvg.title = 'Toggle editable SVG panel';
  }

  btnExportSvg.classList.toggle('is-disabled', isGen);
  btnExportSvg.setAttribute('aria-disabled', String(isGen));
  btnExportSvg.title = isGen ? 'SVG is not supported in generative mode' : 'Download sketch.svg';

  if (isGen && state.svgOpen) {
    state.svgOpen = false;
    svgPaneEl.hidden = true;
    btnToggleSvg.setAttribute('aria-pressed', 'false');
  }

  updateOverlayClass();
  fitSketchFrame();
}

function updateOverlayClass() {
  overlayEl.classList.remove('mode-select', 'mode-grab', 'mode-grabbing', 'mode-interact', 'mode-locked');
  if (state.mode === 'custom') {
    overlayEl.classList.add('mode-interact');
  } else if (state.drag?.kind === 'move') {
    overlayEl.classList.add('mode-grabbing');
  } else if (state.tool === 'select') {
    overlayEl.classList.add('mode-select');
  }
}

function isSelected(id) {
  return state.selectedIds.includes(id);
}

function getSelectedShapes() {
  if (state.selectedIds.length === 0) return [];
  return getActiveShapes().filter((s) => state.selectedIds.includes(s.id));
}

function getSelectedShape() {
  const shapes = getSelectedShapes();
  return shapes.length === 1 ? shapes[0] : null;
}

function setSelection(ids) {
  state.selectedIds = Array.from(new Set(ids));
  if (state.selectedIds.length !== 1) state.vertexEditMode = false;
  if (!state.selectedIds.includes(state.keyObjectId)) state.keyObjectId = null;
}

function toggleSelection(id) {
  if (isSelected(id)) {
    state.selectedIds = state.selectedIds.filter((x) => x !== id);
  } else {
    state.selectedIds = [...state.selectedIds, id];
  }
  if (state.selectedIds.length !== 1) state.vertexEditMode = false;
  if (!state.selectedIds.includes(state.keyObjectId)) state.keyObjectId = null;
}

function clearSelection() {
  state.selectedIds = [];
  state.keyObjectId = null;
  state.vertexEditMode = false;
}

function pruneSelection() {
  const validIds = new Set(getActiveShapes().map((s) => s.id));
  state.selectedIds = state.selectedIds.filter((id) => validIds.has(id));
  if (state.selectedIds.length !== 1) state.vertexEditMode = false;
  if (!state.selectedIds.includes(state.keyObjectId)) state.keyObjectId = null;
}

function getDisplaySize() {
  if (state.mode === 'custom' && state.customCanvasSize) {
    return state.customCanvasSize;
  }
  return {
    width: Math.max(1, Number(state.model.width) || 1000),
    height: Math.max(1, Number(state.model.height) || 1000),
  };
}

function syncPenDraftBar() {
  if (!penDraftBarEl) return;
  const draft = state.mode === 'model' ? state.penDraft : null;
  if (!draft || draft.points.length === 0) {
    penDraftBarEl.hidden = true;
    return;
  }
  const n = draft.points.length;
  penDraftBarEl.hidden = false;
  penDraftCountEl.textContent = `${n} ${n === 1 ? 'pt' : 'pts'}`;
  btnPenClose.disabled = n < 3;
  btnPenFinish.textContent = n === 1 ? 'Dot' : n === 2 ? 'Line' : 'Done';
}

function updateMeta() {
  const activeLink = activeFileLink();
  const fileSuffix = (() => {
    if (!activeLink?.name) return '';
    const short =
      activeLink.name.length > 22
        ? `${activeLink.name.slice(0, 19)}...`
        : activeLink.name;
    return ` · ${short}${isFileDirty() ? ' *' : ''}`;
  })();

  if (state.mode === 'custom') {
    const disp = getDisplaySize();
    canvasMetaEl.textContent = `${roundNum(disp.width)} × ${roundNum(disp.height)} · p5.js${fileSuffix}`;
    toolHintEl.textContent = 'Generative sketch · edit code or click Run';
    btnDuplicate.disabled = true;
    btnDelete.disabled = true;
    syncPenDraftBar();
    syncSaveUI();
    return;
  }

  const count = state.model.shapes.length;
  const selCount = state.selectedIds.length;
  const selSuffix = selCount > 1 ? ` · ${selCount} selected` : '';
  canvasMetaEl.textContent = `${roundNum(state.model.width)} × ${roundNum(state.model.height)} · ${count} ${count === 1 ? 'shape' : 'shapes'}${selSuffix}${fileSuffix}`;

  if (state.vertexEditMode) {
    toolHintEl.textContent = 'Drag vertices · click midpoint + to add · Alt+click to delete · Esc when done';
  } else if (state.penDraft) {
    const n = state.penDraft.points.length;
    toolHintEl.textContent =
      n >= 3
        ? `${n} pts · click start to close polygon · Enter to finish open · Backspace undo · Esc cancel`
        : `${n} ${n === 1 ? 'pt' : 'pts'} · Shift snap 45° · Enter to finish ${n === 1 ? 'dot' : 'line'} · Backspace undo · Esc cancel`;
  } else {
    toolHintEl.textContent = TOOL_HINTS[state.tool] || '';
  }

  const hasSel = selCount > 0;
  btnDuplicate.disabled = !hasSel;
  btnDelete.disabled = !hasSel;
  btnConvertGen.disabled = count === 0;
  btnConvertGen.title =
    count === 0
      ? 'Draw at least one element first to convert'
      : 'Convert your current drawing into standalone generative p5.js code';
  syncPenDraftBar();
  syncSaveUI();
}

function updateFrameDimensions() {
  const { width: w, height: h } = getDisplaySize();
  overlayEl.setAttribute('viewBox', `0 0 ${w} ${h}`);
  sketchFrameEl.style.background =
    state.mode === 'custom'
      ? 'var(--color-surface)'
      : formatCssColor(state.model.background || [0, 0, 0]);
  fitSketchFrame();
}

function fitSketchFrame() {
  const { width: w, height: h } = getDisplaySize();
  const rect = canvasStageEl.getBoundingClientRect();
  const cs = window.getComputedStyle(canvasStageEl);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const availW = Math.max(80, rect.width - padX);
  const availH = Math.max(80, rect.height - padY);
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

function flashCustomBanner() {}

// ── Inspector & Layers Sync ──────────────────────────────────────
function syncInspectorVisibility() {
  const isNarrow = window.innerWidth <= 960;
  inspectorEl.hidden = !state.inspectorOpen;
  if (btnToggleInspector) {
    btnToggleInspector.setAttribute('aria-expanded', String(state.inspectorOpen));
    btnToggleInspector.setAttribute('aria-pressed', String(state.inspectorOpen));
  }
  if (inspectorBackdropEl) {
    inspectorBackdropEl.hidden = !(state.inspectorOpen && isNarrow);
  }
  fitSketchFrame();
}

function setInspectorOpen(open) {
  state.inspectorOpen = Boolean(open);
  syncInspectorVisibility();
}

if (btnToggleInspector) {
  btnToggleInspector.addEventListener('click', () => setInspectorOpen(!state.inspectorOpen));
}
if (inspectorCloseBtn) {
  inspectorCloseBtn.addEventListener('click', () => setInspectorOpen(false));
}
if (inspectorBackdropEl) {
  inspectorBackdropEl.addEventListener('click', () => setInspectorOpen(false));
}

function syncStyleControlsFromSelection() {
  if (polygonSidesWrapEl) {
    polygonSidesWrapEl.hidden = state.tool !== 'polygon' || state.mode === 'custom';
  }
  if (polygonSidesInput && document.activeElement !== polygonSidesInput) {
    polygonSidesInput.value = String(state.polygonSides);
  }
  const showStarControls = state.tool === 'star' && state.mode !== 'custom';
  if (starPointsWrapEl) starPointsWrapEl.hidden = !showStarControls;
  if (starInnerWrapEl) starInnerWrapEl.hidden = !showStarControls;
  if (starPointsInput && document.activeElement !== starPointsInput) {
    starPointsInput.value = String(state.starPoints);
  }
  if (starInnerInput && document.activeElement !== starInnerInput) {
    starInnerInput.value = String(state.starInner);
  }
  const selected = getSelectedShapes();
  const shape = selected[0] || null;
  if (!shape) {
    fillEnabledEl.checked = state.style.fillEnabled;
    fillColorEl.value = state.style.fillHex;
    fillColorEl.disabled = !state.style.fillEnabled;
    if (document.activeElement !== fillHexEl) fillHexEl.value = state.style.fillHex;
    fillHexEl.disabled = !state.style.fillEnabled;
    strokeEnabledEl.checked = state.style.strokeEnabled;
    strokeColorEl.value = state.style.strokeHex;
    strokeColorEl.disabled = !state.style.strokeEnabled;
    if (document.activeElement !== strokeHexEl) strokeHexEl.value = state.style.strokeHex;
    strokeHexEl.disabled = !state.style.strokeEnabled;
    if (state.tool === 'brush') {
      strokeWeightEl.min = '4';
      strokeWeightEl.max = '64';
      strokeWeightEl.value = String(state.style.brushSize);
      strokeWeightValEl.textContent = String(state.style.brushSize);
    } else {
      strokeWeightEl.min = '1';
      strokeWeightEl.max = '24';
      strokeWeightEl.value = String(state.style.strokeWeight);
      strokeWeightValEl.textContent = String(state.style.strokeWeight);
    }
  } else {
    strokeWeightEl.min = '1';
    strokeWeightEl.max = '24';
    if (shape.type !== 'line') {
      fillEnabledEl.checked = Boolean(shape.fill);
      if (shape.fill) {
        const fh = rgbToHex(shape.fill);
        fillColorEl.value = fh;
        if (document.activeElement !== fillHexEl) fillHexEl.value = fh;
      }
      fillColorEl.disabled = !shape.fill;
      fillHexEl.disabled = !shape.fill;
    }
    strokeEnabledEl.checked = Boolean(shape.stroke);
    if (shape.stroke) {
      const sh = rgbToHex(shape.stroke);
      strokeColorEl.value = sh;
      if (document.activeElement !== strokeHexEl) strokeHexEl.value = sh;
    }
    strokeColorEl.disabled = !shape.stroke;
    strokeHexEl.disabled = !shape.stroke;
    const sw = roundNum(shape.strokeWeight ?? 2, 0);
    strokeWeightEl.value = String(Math.max(1, Math.min(24, sw)));
    strokeWeightValEl.textContent = String(sw);
  }
  syncInspector();
}

function buildGeomField(label, value, onCommit) {
  const wrap = document.createElement('label');
  wrap.className = 'num-field';
  const lbl = document.createElement('span');
  lbl.textContent = label;
  const input = document.createElement('input');
  input.type = 'number';
  input.step = '1';
  input.value = String(roundNum(value, 0));
  input.addEventListener('change', () => {
    const num = Number(input.value);
    if (Number.isFinite(num)) onCommit(roundNum(num, 0));
  });
  wrap.append(lbl, input);
  return wrap;
}

function getTransformPivot(selected) {
  if (!selected || selected.length === 0) return { x: 0, y: 0 };
  if (selected.length === 1) {
    const s = selected[0];
    if (s.type === 'rect' || s.type === 'ellipse') {
      const cx = s.type === 'rect' ? s.x + s.w / 2 : s.x;
      const cy = s.type === 'rect' ? s.y + s.h / 2 : s.y;
      const ox = (state.refAnchor.x - 0.5) * s.w;
      const oy = (state.refAnchor.y - 0.5) * s.h;
      const rot = Number(s.rotation) || 0;
      if (rot) {
        const [rx, ry] = rotatePoint(cx + ox, cy + oy, cx, cy, rot);
        return { x: rx, y: ry };
      }
      return { x: cx + ox, y: cy + oy };
    }
  }
  const cb = getCombinedBounds(selected);
  return {
    x: cb.x + cb.w * state.refAnchor.x,
    y: cb.y + cb.h * state.refAnchor.y,
  };
}

function scaleBoxFromAnchor(shape, targetW, targetH) {
  const cx = shape.type === 'rect' ? shape.x + shape.w / 2 : shape.x;
  const cy = shape.type === 'rect' ? shape.y + shape.h / 2 : shape.y;
  const ox = (state.refAnchor.x - 0.5) * shape.w;
  const oy = (state.refAnchor.y - 0.5) * shape.h;
  const rot = Number(shape.rotation) || 0;
  const [anchorX, anchorY] = rot ? rotatePoint(cx + ox, cy + oy, cx, cy, rot) : [cx + ox, cy + oy];
  const nox = (state.refAnchor.x - 0.5) * targetW;
  const noy = (state.refAnchor.y - 0.5) * targetH;
  const [roffX, roffY] = rot ? rotatePoint(nox, noy, 0, 0, rot) : [nox, noy];
  const ncx = anchorX - roffX;
  const ncy = anchorY - roffY;
  if (shape.type === 'rect') {
    shape.x = roundNum(ncx - targetW / 2, 1);
    shape.y = roundNum(ncy - targetH / 2, 1);
  } else {
    shape.x = roundNum(ncx, 1);
    shape.y = roundNum(ncy, 1);
  }
  shape.w = roundNum(targetW, 1);
  shape.h = roundNum(targetH, 1);
}

function resolveKeyObject(selected) {
  if (!selected || selected.length < 2) return null;
  if (state.keyObjectId) {
    const match = selected.find((s) => s.id === state.keyObjectId);
    if (match) return match;
  }
  return selected[0];
}

function effectiveAlignMode(selected) {
  if (!selected || selected.length < 2) return 'canvas';
  if (state.alignTo === 'key') return 'key';
  if (state.alignTo === 'selection') return 'selection';
  return 'canvas';
}

function alignShapeToBounds(shape, mode, tb) {
  const b = getShapeBounds(shape);
  let dx = 0;
  let dy = 0;
  switch (mode) {
    case 'left': dx = tb.x - b.x; break;
    case 'centerX': dx = tb.x + tb.w / 2 - (b.x + b.w / 2); break;
    case 'right': dx = tb.x + tb.w - (b.x + b.w); break;
    case 'top': dy = tb.y - b.y; break;
    case 'centerY': dy = tb.y + tb.h / 2 - (b.y + b.h / 2); break;
    case 'bottom': dy = tb.y + tb.h - (b.y + b.h); break;
  }
  return dx !== 0 || dy !== 0 ? translateShape(shape, dx, dy) : shape;
}

function getDistributeGapValue() {
  if (!distributeGapInput) return null;
  const raw = distributeGapInput.value.trim();
  if (raw === '') return null;
  const num = Number(raw);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function syncDistributeButtons(selected) {
  if (distributeGapInput) distributeGapInput.disabled = selected.length < 2;
  const hasGap = getDistributeGapValue() !== null;
  for (const btn of distributeButtons) {
    const kind = btn.dataset.distribute;
    if (kind === 'spaceX' || kind === 'spaceY') {
      btn.disabled = hasGap ? selected.length < 2 : selected.length < 3;
    } else {
      btn.disabled = selected.length < 3;
    }
  }
}

function syncAlignUI(selected) {
  if (alignToModeEl) {
    const multi = selected.length >= 2;
    const selOpt = alignToModeEl.querySelector('option[value="selection"]');
    const keyOpt = alignToModeEl.querySelector('option[value="key"]');
    if (selOpt) selOpt.disabled = !multi;
    if (keyOpt) keyOpt.disabled = !multi;
    alignToModeEl.value = effectiveAlignMode(selected);
  }
  if (alignKeyHintEl) {
    if (selected.length >= 2 && state.alignTo === 'key') {
      const keyShape = resolveKeyObject(selected);
      if (keyShape) {
        state.keyObjectId = keyShape.id;
        alignKeyHintEl.textContent = `Key: ${getShapeLabel(keyShape)} · Alt+click selected to change`;
        alignKeyHintEl.hidden = false;
      } else {
        alignKeyHintEl.hidden = true;
      }
    } else {
      alignKeyHintEl.hidden = true;
    }
  }
  syncDistributeButtons(selected);
}

function syncRefAnchorUI() {
  for (const dot of refAnchorDots) {
    const ax = Number(dot.dataset.ax);
    const ay = Number(dot.dataset.ay);
    const active = Math.abs(ax - state.refAnchor.x) < 0.01 && Math.abs(ay - state.refAnchor.y) < 0.01;
    dot.classList.toggle('active', active);
    dot.setAttribute('aria-pressed', String(active));
  }
  if (btnLockAspect) {
    btnLockAspect.setAttribute('aria-pressed', String(state.lockAspect));
    btnLockAspect.classList.toggle('active', state.lockAspect);
  }
}

function getSelectionRotation(shapes) {
  if (!shapes || shapes.length === 0) return null;
  const first = roundNum(Number(shapes[0].rotation) || 0, 1);
  if (shapes.length === 1) return first;
  const allMatch = shapes.every((s) => Math.abs((Number(s.rotation) || 0) - first) < 0.15);
  return allMatch ? first : null;
}

function syncInspector() {
  // Canvas section always updated
  const w = roundNum(state.model.width, 0);
  const h = roundNum(state.model.height, 0);
  if (document.activeElement !== canvasWInput) canvasWInput.value = String(w);
  if (document.activeElement !== canvasHInput) canvasHInput.value = String(h);
  const bgHex = rgbToHex(state.model.background || [0, 0, 0]);
  bgColorEl.value = bgHex;
  if (document.activeElement !== bgHexEl) bgHexEl.value = bgHex;
  gridStepEl.value = String(state.gridStep);
  renderGuidesList();

  const selected = getSelectedShapes();
  const shape = selected.length === 1 ? selected[0] : null;
  const primary = selected[0] || null;
  inspectorCanvasSection.hidden = selected.length > 0;
  inspectorShapeSection.hidden = selected.length === 0;
  btnClear.textContent = state.mode === 'custom' ? 'Clear top' : 'Clear';

  if (selected.length > 0) {
    inspectorShapeTitle.textContent =
      selected.length > 1 ? `${selected.length} selected` : getShapeLabel(shape);
    inspDel.textContent = selected.length > 1 ? `Delete (${selected.length})` : 'Delete';
    inspectorGeomEl.innerHTML = '';
    inspectorGeomEl.hidden = false;
    inspectorPathRow.hidden = true;

    if (shape) {
      const mutateGeom = (fn) => {
        pushHistory();
        fn(shape);
        applyActiveChange({ run: true, previewShape: shape });
      };

      if (shape.type === 'circle') {
        const pivot = getTransformPivot([shape]);
        inspectorGeomEl.append(
          buildGeomField('X', shape.x, (v) => mutateGeom((s) => (s.x = v))),
          buildGeomField('Y', shape.y, (v) => mutateGeom((s) => (s.y = v))),
          buildGeomField('D', shape.d, (v) => {
            const targetD = Math.max(2, v);
            const f = targetD / Math.max(1, shape.d);
            mutateGeom((s) => {
              const scaled = scaleShape(s, f, f, pivot.x, pivot.y);
              s.x = scaled.x;
              s.y = scaled.y;
              s.d = scaled.d;
            });
          })
        );
      } else if (shape.type === 'ellipse') {
        inspectorGeomEl.append(
          buildGeomField('X', shape.x, (v) => mutateGeom((s) => (s.x = v))),
          buildGeomField('Y', shape.y, (v) => mutateGeom((s) => (s.y = v))),
          buildGeomField('W', shape.w, (v) => {
            const nw = Math.max(2, v);
            const nh = state.lockAspect ? Math.max(2, (nw * shape.h) / Math.max(1, shape.w)) : shape.h;
            mutateGeom((s) => scaleBoxFromAnchor(s, nw, nh));
          }),
          buildGeomField('H', shape.h, (v) => {
            const nh = Math.max(2, v);
            const nw = state.lockAspect ? Math.max(2, (nh * shape.w) / Math.max(1, shape.h)) : shape.w;
            mutateGeom((s) => scaleBoxFromAnchor(s, nw, nh));
          })
        );
      } else if (shape.type === 'rect') {
        inspectorGeomEl.append(
          buildGeomField('X', shape.x, (v) => mutateGeom((s) => (s.x = v))),
          buildGeomField('Y', shape.y, (v) => mutateGeom((s) => (s.y = v))),
          buildGeomField('W', shape.w, (v) => {
            const nw = Math.max(2, v);
            const nh = state.lockAspect ? Math.max(2, (nw * shape.h) / Math.max(1, shape.w)) : shape.h;
            mutateGeom((s) => scaleBoxFromAnchor(s, nw, nh));
          }),
          buildGeomField('H', shape.h, (v) => {
            const nh = Math.max(2, v);
            const nw = state.lockAspect ? Math.max(2, (nh * shape.w) / Math.max(1, shape.h)) : shape.w;
            mutateGeom((s) => scaleBoxFromAnchor(s, nw, nh));
          })
        );
      } else if (shape.type === 'line') {
        inspectorGeomEl.append(
          buildGeomField('X1', shape.x1, (v) => mutateGeom((s) => (s.x1 = v))),
          buildGeomField('Y1', shape.y1, (v) => mutateGeom((s) => (s.y1 = v))),
          buildGeomField('X2', shape.x2, (v) => mutateGeom((s) => (s.x2 = v))),
          buildGeomField('Y2', shape.y2, (v) => mutateGeom((s) => (s.y2 = v)))
        );
      } else if (shape.type === 'path') {
        const b = getShapeBounds(shape);
        const pivot = getTransformPivot([shape]);
        const fields = [
          buildGeomField('X', b.x, (v) => {
            const dx = v - b.x;
            mutateGeom((s) => {
              s.points = s.points.map(([px, py]) => [roundNum(px + dx, 0), py]);
            });
          }),
          buildGeomField('Y', b.y, (v) => {
            const dy = v - b.y;
            mutateGeom((s) => {
              s.points = s.points.map(([px, py]) => [px, roundNum(py + dy, 0)]);
            });
          }),
        ];
        if (b.w >= 1) {
          fields.push(
            buildGeomField('W', b.w, (v) => {
              const targetW = Math.max(2, v);
              const sx = targetW / Math.max(1, b.w);
              const sy = state.lockAspect ? sx : 1;
              mutateGeom((s) => {
                const scaled = scaleShape(s, sx, sy, pivot.x, pivot.y);
                s.points = scaled.points;
              });
            })
          );
        }
        if (b.h >= 1) {
          fields.push(
            buildGeomField('H', b.h, (v) => {
              const targetH = Math.max(2, v);
              const sy = targetH / Math.max(1, b.h);
              const sx = state.lockAspect ? sy : 1;
              mutateGeom((s) => {
                const scaled = scaleShape(s, sx, sy, pivot.x, pivot.y);
                s.points = scaled.points;
              });
            })
          );
        }
        inspectorGeomEl.append(...fields);
      }

      const isPath = shape.type === 'path';
      inspectorPathRow.hidden = !isPath;
      if (isPath) {
        shapeClosedEl.checked = Boolean(shape.closed);
        shapeClosedEl.disabled = (shape.points || []).length < 3;
        btnEditVertices.classList.toggle('active', state.vertexEditMode);
        btnEditVertices.textContent = state.vertexEditMode ? 'Done pts' : `Edit pts (${shape.points.length})`;
      }
      if (document.activeElement !== inspRotationInput) {
        inspRotationInput.value = String(roundNum(Number(shape.rotation) || 0, 1));
        inspRotationInput.placeholder = '';
        inspRotationInput.title = 'Rotation in degrees';
      }
    } else {
      // Multi-selection group bounds X, Y, W, H
      const cb = getCombinedBounds(selected);
      const pivot = getTransformPivot(selected);
      const mutateGroup = (fn) => {
        pushHistory();
        const shapes = getActiveShapes();
        const idSet = new Set(state.selectedIds);
        for (let i = 0; i < shapes.length; i++) {
          if (idSet.has(shapes[i].id)) shapes[i] = fn(shapes[i]);
        }
        applyActiveChange({ run: true });
      };
      inspectorGeomEl.append(
        buildGeomField('X', cb.x, (v) => mutateGroup((s) => translateShape(s, v - cb.x, 0))),
        buildGeomField('Y', cb.y, (v) => mutateGroup((s) => translateShape(s, 0, v - cb.y))),
        buildGeomField('W', cb.w, (v) => {
          const sx = Math.max(2, v) / Math.max(1, cb.w);
          const sy = state.lockAspect ? sx : 1;
          mutateGroup((s) => scaleShape(s, sx, sy, pivot.x, pivot.y));
        }),
        buildGeomField('H', cb.h, (v) => {
          const sy = Math.max(2, v) / Math.max(1, cb.h);
          const sx = state.lockAspect ? sy : 1;
          mutateGroup((s) => scaleShape(s, sx, sy, pivot.x, pivot.y));
        })
      );
      if (document.activeElement !== inspRotationInput) {
        const sharedRot = getSelectionRotation(selected);
        if (sharedRot !== null) {
          inspRotationInput.value = String(sharedRot);
          inspRotationInput.placeholder = '';
          inspRotationInput.title = 'Rotation in degrees';
        } else {
          inspRotationInput.value = '';
          inspRotationInput.placeholder = 'mix';
          inspRotationInput.title = 'Mixed angles (enter degrees to rotate group)';
        }
      }
    }
    if (document.activeElement !== inspScaleInput) {
      inspScaleInput.value = '100';
    }

    const allLines = selected.every((s) => s.type === 'line');
    inspectorFillGroup.hidden = allLines;
    if (!allLines) {
      const fillable = selected.find((s) => s.type !== 'line') || primary;
      inspFillEnabled.checked = Boolean(fillable.fill);
      if (fillable.fill) {
        const fh = rgbToHex(fillable.fill);
        inspFillColor.value = fh;
        if (document.activeElement !== inspFillHex) inspFillHex.value = fh;
      }
      inspFillColor.disabled = !fillable.fill;
      inspFillHex.disabled = !fillable.fill;
      const fa = fillable.fill ? getColorAlphaPercent(fillable.fill) : 100;
      inspFillAlpha.value = String(fa);
      inspFillAlpha.disabled = !fillable.fill;
      inspFillAlphaVal.textContent = `${fa}%`;
    }

    inspStrokeEnabled.checked = Boolean(primary.stroke);
    if (primary.stroke) {
      const sh = rgbToHex(primary.stroke);
      inspStrokeColor.value = sh;
      if (document.activeElement !== inspStrokeHex) inspStrokeHex.value = sh;
    }
    inspStrokeColor.disabled = !primary.stroke;
    inspStrokeHex.disabled = !primary.stroke;
    const sw = roundNum(primary.strokeWeight ?? 2, 0);
    inspStrokeWeight.value = String(Math.max(0, Math.min(32, sw)));
    inspStrokeWeight.disabled = !primary.stroke;
    inspStrokeWeightVal.textContent = String(sw);
    const sa = primary.stroke ? getColorAlphaPercent(primary.stroke) : 100;
    inspStrokeAlpha.value = String(sa);
    inspStrokeAlpha.disabled = !primary.stroke;
    inspStrokeAlphaVal.textContent = `${sa}%`;
    syncRefAnchorUI();
    syncAlignUI(selected);
  }

  renderLayersList();
}

function renderGuidesList() {
  guidesListEl.innerHTML = '';
  btnClearGuides.hidden = state.userGuides.length === 0;
  for (const g of state.userGuides) {
    const row = document.createElement('div');
    row.className = 'guide-row';

    const axis = document.createElement('span');
    axis.className = 'guide-axis';
    axis.textContent = g.axis === 'x' ? 'V' : 'H';

    const input = document.createElement('input');
    input.type = 'number';
    input.step = '1';
    input.value = String(roundNum(g.pos, 0));
    input.dataset.guideInput = g.id;
    input.setAttribute('aria-label', `${g.axis === 'x' ? 'Vertical' : 'Horizontal'} guide position`);
    const applyGuideInput = (persist = false) => {
      const val = Number(input.value);
      if (Number.isFinite(val)) {
        g.pos = roundNum(val, 0);
        if (persist) persistState();
        renderOverlay();
      }
    };
    input.addEventListener('input', () => applyGuideInput(false));
    input.addEventListener('change', () => applyGuideInput(true));

    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'guide-rm-btn';
    rm.title = 'Remove guide';
    rm.textContent = '×';
    rm.addEventListener('click', () => {
      state.userGuides = state.userGuides.filter((item) => item.id !== g.id);
      persistState();
      renderGuidesList();
      renderOverlay();
    });

    row.append(axis, input, rm);
    guidesListEl.appendChild(row);
  }
}

function renderLayersList() {
  layersListEl.innerHTML = '';
  const shapes = getActiveShapes();
  layerCountEl.textContent = String(shapes.length);

  if (shapes.length === 0 && state.mode !== 'custom') {
    const empty = document.createElement('div');
    empty.className = 'layer-empty';
    empty.textContent = 'No shapes yet. Draw on the canvas or pick a preset.';
    layersListEl.appendChild(empty);
    return;
  }

  // Front-to-back display order (last item in array draws on top)
  for (let i = shapes.length - 1; i >= 0; i--) {
    const shape = shapes[i];
    const row = document.createElement('div');
    row.className = 'layer-item';
    if (isSelected(shape.id)) row.classList.add('selected');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(isSelected(shape.id)));

    const swatch = document.createElement('span');
    swatch.className = 'layer-swatch';
    const previewColor = shape.fill || shape.stroke;
    swatch.style.background = previewColor ? formatCssColor(previewColor) : 'transparent';

    const name = document.createElement('span');
    name.className = 'layer-name';
    name.textContent = `${getShapeLabel(shape)} ${i + 1}`;

    const actions = document.createElement('div');
    actions.className = 'layer-actions';

    const btnUp = document.createElement('button');
    btnUp.type = 'button';
    btnUp.className = 'layer-act-btn';
    btnUp.title = 'Bring forward';
    btnUp.textContent = '↑';
    btnUp.disabled = i === shapes.length - 1;
    btnUp.addEventListener('click', (e) => {
      e.stopPropagation();
      reorderShape(shape.id, 1);
    });

    const btnDown = document.createElement('button');
    btnDown.type = 'button';
    btnDown.className = 'layer-act-btn';
    btnDown.title = 'Send backward';
    btnDown.textContent = '↓';
    btnDown.disabled = i === 0;
    btnDown.addEventListener('click', (e) => {
      e.stopPropagation();
      reorderShape(shape.id, -1);
    });

    const btnRm = document.createElement('button');
    btnRm.type = 'button';
    btnRm.className = 'layer-act-btn';
    btnRm.title = 'Delete shape';
    btnRm.textContent = '×';
    btnRm.addEventListener('click', (e) => {
      e.stopPropagation();
      setSelection([shape.id]);
      deleteSelected();
    });

    actions.append(btnUp, btnDown, btnRm);
    row.append(swatch, name, actions);
    row.addEventListener('click', (e) => {
      setTool('select');
      if (e.shiftKey) {
        toggleSelection(shape.id);
      } else {
        setSelection([shape.id]);
      }
      syncStyleControlsFromSelection();
      updateMeta();
      renderOverlay();
    });
    layersListEl.appendChild(row);
  }

  if (state.mode === 'custom') {
    const baseRow = document.createElement('div');
    baseRow.className = 'layer-item layer-item-base';
    const baseName = document.createElement('span');
    baseName.className = 'layer-name';
    baseName.textContent = 'Generative sketch';
    const baseTag = document.createElement('span');
    baseTag.className = 'layer-base-tag';
    baseTag.textContent = 'code';
    baseRow.append(baseName, baseTag);
    layersListEl.appendChild(baseRow);
  }
}

// ── SVG Overlay Rendering (Grid, Guides, Preview, Handles) ───────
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
      const pts = rawPts.map(([x, y]) => `${x},${y}`).join(' ');
      return createSvgEl(shape.closed ? 'polygon' : 'polyline', { points: pts, ...base });
    }
    default:
      return null;
  }
}

function renderGridOverlay() {
  if (!state.showGrid) return;
  const w = Number(state.model.width) || 800;
  const h = Number(state.model.height) || 600;
  const step = Math.max(5, Number(state.gridStep) || 20);
  const g = createSvgEl('g', { 'pointer-events': 'none' });
  for (let x = step; x < w; x += step) {
    g.appendChild(
      createSvgEl('line', {
        x1: x,
        y1: 0,
        x2: x,
        y2: h,
        stroke: 'var(--color-grid)',
        'stroke-width': x === w / 2 ? 1.2 : 0.75,
      })
    );
  }
  for (let y = step; y < h; y += step) {
    g.appendChild(
      createSvgEl('line', {
        x1: 0,
        y1: y,
        x2: w,
        y2: y,
        stroke: 'var(--color-grid)',
        'stroke-width': y === h / 2 ? 1.2 : 0.75,
      })
    );
  }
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
  if (isVert) {
    grp.appendChild(
      createSvgEl('rect', {
        x: pos - tickLen / 2,
        y: 0,
        width: tickLen,
        height: thickness,
        fill: strokeColor,
        'pointer-events': 'none',
        'data-guide-tick': 'start',
      })
    );
    grp.appendChild(
      createSvgEl('rect', {
        x: pos - tickLen / 2,
        y: h - thickness,
        width: tickLen,
        height: thickness,
        fill: strokeColor,
        'pointer-events': 'none',
        'data-guide-tick': 'end',
      })
    );
  } else {
    grp.appendChild(
      createSvgEl('rect', {
        x: 0,
        y: pos - tickLen / 2,
        width: thickness,
        height: tickLen,
        fill: strokeColor,
        'pointer-events': 'none',
        'data-guide-tick': 'start',
      })
    );
    grp.appendChild(
      createSvgEl('rect', {
        x: w - thickness,
        y: pos - tickLen / 2,
        width: thickness,
        height: tickLen,
        fill: strokeColor,
        'pointer-events': 'none',
        'data-guide-tick': 'end',
      })
    );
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
  const activeGuideId = state.drag?.kind === 'guide' ? state.drag.guideId : null;

  const root = createSvgEl('g', { 'pointer-events': 'none' });
  for (const guide of state.userGuides) {
    const pos = Number(guide.pos);
    if (!Number.isFinite(pos)) continue;
    const isVert = guide.axis === 'x';
    const limit = isVert ? w : h;
    const isActive = guide.id === activeGuideId;
    const isHovered = !activeGuideId && guide.id === state.hoveredGuideId;
    const willRemove = isActive && (pos <= 0 || pos >= limit);
    const strokeColor = willRemove ? '#e0475b' : isActive || isHovered ? '#7cc4ff' : '#4da6ff';
    const strokeW = roundNum((isActive || isHovered ? 1.8 : 1.25) / scale, 2);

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
    if (!isActive && !isHovered) {
      lineAttrs['stroke-dasharray'] = dash;
    }
    grp.appendChild(createSvgEl('line', lineAttrs));

    if (isActive || isHovered) {
      createGuideTicks(grp, isVert, pos, w, h, strokeColor, tickLen, scale);
    }
    root.appendChild(grp);
  }
  overlayEl.appendChild(root);
}

function renderSmartGuides() {
  if (!state.showGuides || state.smartGuides.length === 0) return;
  const scale = getOverlayStrokeScale();
  const strokeW = roundNum(1.15 / scale, 2);
  const dash = `${roundNum(4 / scale, 1)} ${roundNum(3 / scale, 1)}`;
  const dotR = roundNum(2.5 / scale, 2);

  for (const g of state.smartGuides) {
    const color = g.kind === 'guide' ? '#4da6ff' : '#e0475b';
    const isVert = g.axis === 'x';
    overlayEl.appendChild(
      createSvgEl('line', {
        x1: isVert ? g.pos : g.start,
        y1: isVert ? g.start : g.pos,
        x2: isVert ? g.pos : g.end,
        y2: isVert ? g.end : g.pos,
        stroke: color,
        'stroke-width': strokeW,
        'stroke-dasharray': dash,
        'pointer-events': 'none',
      })
    );
    if (g.kind === 'shape') {
      overlayEl.appendChild(
        createSvgEl('circle', {
          cx: isVert ? g.pos : g.start,
          cy: isVert ? g.start : g.pos,
          r: dotR,
          fill: color,
          'pointer-events': 'none',
        })
      );
      overlayEl.appendChild(
        createSvgEl('circle', {
          cx: isVert ? g.pos : g.end,
          cy: isVert ? g.end : g.pos,
          r: dotR,
          fill: color,
          'pointer-events': 'none',
        })
      );
    }
  }
}

function computeSmartSnap(movingBounds, excludeIds) {
  const { width: w, height: h } = getDisplaySize();
  const tol = Math.max(6, Math.round(w / 120));
  const exclude = new Set(excludeIds);

  const xTargets = [
    { pos: 0, start: 0, end: h, kind: 'canvas' },
    { pos: w / 2, start: 0, end: h, kind: 'canvas' },
    { pos: w, start: 0, end: h, kind: 'canvas' },
  ];
  const yTargets = [
    { pos: 0, start: 0, end: w, kind: 'canvas' },
    { pos: h / 2, start: 0, end: w, kind: 'canvas' },
    { pos: h, start: 0, end: w, kind: 'canvas' },
  ];

  for (const ug of state.userGuides) {
    if (ug.axis === 'x') xTargets.push({ pos: ug.pos, start: 0, end: h, kind: 'guide' });
    else yTargets.push({ pos: ug.pos, start: 0, end: w, kind: 'guide' });
  }

  for (const s of getActiveShapes()) {
    if (exclude.has(s.id)) continue;
    const b = getShapeBounds(s);
    const xEdges = [b.x, b.x + b.w / 2, b.x + b.w];
    const yEdges = [b.y, b.y + b.h / 2, b.y + b.h];
    for (const pos of xEdges) {
      xTargets.push({
        pos,
        start: Math.min(b.y, movingBounds.y),
        end: Math.max(b.y + b.h, movingBounds.y + movingBounds.h),
        kind: 'shape',
      });
    }
    for (const pos of yEdges) {
      yTargets.push({
        pos,
        start: Math.min(b.x, movingBounds.x),
        end: Math.max(b.x + b.w, movingBounds.x + movingBounds.w),
        kind: 'shape',
      });
    }
  }

  const mX = [movingBounds.x, movingBounds.x + movingBounds.w / 2, movingBounds.x + movingBounds.w];
  const mY = [movingBounds.y, movingBounds.y + movingBounds.h / 2, movingBounds.y + movingBounds.h];

  let bestX = null;
  for (const edge of mX) {
    for (const t of xTargets) {
      const diff = t.pos - edge;
      const ad = Math.abs(diff);
      if (ad <= tol && (!bestX || ad < bestX.dist)) {
        bestX = { diff, dist: ad, guide: { axis: 'x', pos: t.pos, start: t.start, end: t.end, kind: t.kind } };
      }
    }
  }

  let bestY = null;
  for (const edge of mY) {
    for (const t of yTargets) {
      const diff = t.pos - edge;
      const ad = Math.abs(diff);
      if (ad <= tol && (!bestY || ad < bestY.dist)) {
        bestY = { diff, dist: ad, guide: { axis: 'y', pos: t.pos, start: t.start, end: t.end, kind: t.kind } };
      }
    }
  }

  const guides = [];
  if (bestX) guides.push(bestX.guide);
  if (bestY) guides.push(bestY.guide);

  return {
    dx: bestX ? bestX.diff : 0,
    dy: bestY ? bestY.diff : 0,
    guides,
  };
}

function snapPointToGuides(pt, excludeIds) {
  const { width: w, height: h } = getDisplaySize();
  const tol = Math.max(6, Math.round(w / 120));
  const exclude = new Set(excludeIds);

  const xLines = [
    { pos: 0, start: 0, end: h, kind: 'canvas' },
    { pos: w / 2, start: 0, end: h, kind: 'canvas' },
    { pos: w, start: 0, end: h, kind: 'canvas' },
  ];
  const yLines = [
    { pos: 0, start: 0, end: w, kind: 'canvas' },
    { pos: h / 2, start: 0, end: w, kind: 'canvas' },
    { pos: h, start: 0, end: w, kind: 'canvas' },
  ];

  for (const ug of state.userGuides) {
    if (ug.axis === 'x') xLines.push({ pos: ug.pos, start: 0, end: h, kind: 'guide' });
    else yLines.push({ pos: ug.pos, start: 0, end: w, kind: 'guide' });
  }

  for (const s of getActiveShapes()) {
    if (exclude.has(s.id)) continue;
    const b = getShapeBounds(s);
    for (const pos of [b.x, b.x + b.w / 2, b.x + b.w]) {
      xLines.push({ pos, start: Math.min(b.y, pt.y), end: Math.max(b.y + b.h, pt.y), kind: 'shape' });
    }
    for (const pos of [b.y, b.y + b.h / 2, b.y + b.h]) {
      yLines.push({ pos, start: Math.min(b.x, pt.x), end: Math.max(b.x + b.w, pt.x), kind: 'shape' });
    }
  }

  let bx = null;
  for (const t of xLines) {
    const ad = Math.abs(t.pos - pt.x);
    if (ad <= tol && (!bx || ad < bx.dist)) bx = { dist: ad, t };
  }
  let by = null;
  for (const t of yLines) {
    const ad = Math.abs(t.pos - pt.y);
    if (ad <= tol && (!by || ad < by.dist)) by = { dist: ad, t };
  }

  const guides = [];
  if (bx) guides.push({ axis: 'x', ...bx.t });
  if (by) guides.push({ axis: 'y', ...by.t });

  return {
    x: bx ? bx.t.pos : pt.x,
    y: by ? by.t.pos : pt.y,
    guides,
  };
}

function getHandleSize() {
  const rect = overlayEl.getBoundingClientRect();
  const w = Number(state.model.width) || 800;
  const scale = Math.max(0.2, rect.width / w);
  return roundNum(7 / scale, 1);
}

function renderHandleSquare(cx, cy, cursor, dataAttrs = {}, accent = false) {
  const sz = getHandleSize();
  const el = createSvgEl('rect', {
    x: cx - sz / 2,
    y: cy - sz / 2,
    width: sz,
    height: sz,
    fill: accent ? '#e0475b' : '#000000',
    stroke: '#ffffff',
    'stroke-width': sz * 0.22,
    style: `cursor: ${cursor}`,
    ...dataAttrs,
  });
  return el;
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

  // Rotate handle stem + lollipop circle (auto-flips below bottom edge if clipped near top)
  const topMidX = x + w / 2;
  const [, worldTopY] = rot ? rotatePoint(topMidX, y - stemLen - rotHandleR, cx, cy, rot) : [topMidX, y - stemLen - rotHandleR];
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
      r: rotHandleR,
      fill: '#e0475b',
      stroke: '#ffffff',
      'stroke-width': roundNum(sz * 0.2, 2),
      style: 'cursor: grab',
      'data-handle': 'rotate',
      ...(isGroup ? { 'data-group-handle': '1' } : {}),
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

function renderSelectionHandles(shape) {
  if (state.vertexEditMode && shape.type === 'path') {
    const pts = shape.points || [];
    const scale = getOverlayStrokeScale();
    if (pts.length >= 2) {
      const pathEl = createSvgEl(shape.closed ? 'polygon' : 'polyline', {
        points: pts.map(([x, y]) => `${x},${y}`).join(' '),
        fill: 'none',
        stroke: '#e0475b',
        'stroke-width': roundNum(1.5 / scale, 2),
        'stroke-dasharray': `${roundNum(4 / scale, 1)} ${roundNum(3 / scale, 1)}`,
        'pointer-events': 'none',
      });
      overlayEl.appendChild(pathEl);

      // Midpoint + handles to insert new vertices along any segment
      const segCount = shape.closed ? pts.length : pts.length - 1;
      const midR = roundNum(4.5 / scale, 2);
      for (let i = 0; i < segCount; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % pts.length];
        if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 24 / scale) continue;
        const mx = (a[0] + b[0]) / 2;
        const my = (a[1] + b[1]) / 2;
        overlayEl.appendChild(
          createSvgEl('circle', {
            cx: mx,
            cy: my,
            r: midR,
            fill: '#000000',
            stroke: '#e0475b',
            'stroke-width': roundNum(1.2 / scale, 2),
            style: 'cursor: copy',
            'data-insert-edge': String(i),
          })
        );
      }
    }

    for (let i = 0; i < pts.length; i++) {
      overlayEl.appendChild(
        renderHandleSquare(
          pts[i][0],
          pts[i][1],
          'crosshair',
          { 'data-vertex-index': String(i) },
          true
        )
      );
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
    const cx = shape.x + shape.w / 2;
    const cy = shape.y + shape.h / 2;
    renderTransformBox({
      x: shape.x - pad,
      y: shape.y - pad,
      w: Math.max(12, shape.w + pad * 2),
      h: Math.max(12, shape.h + pad * 2),
      cx,
      cy,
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

  // Live fill preview when 3+ points and fill is enabled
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

  // Placed segments in real stroke color/weight so the user sees live ink immediately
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
    // Even a single placed anchor renders a visible live dot immediately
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

  // Rubber-band preview segment to cursor (snaps to start anchor when closing)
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

  // Illustrator-style closing ring around anchor #0 when ready/hovering to close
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
  const pivot = getTransformPivot(selected);
  const scale = getOverlayStrokeScale();
  const r = roundNum(4.5 / scale, 2);
  const arm = roundNum(8 / scale, 2);
  const g = createSvgEl('g', { 'pointer-events': 'none' });
  g.appendChild(
    createSvgEl('line', {
      x1: pivot.x - arm,
      y1: pivot.y,
      x2: pivot.x + arm,
      y2: pivot.y,
      stroke: '#e0475b',
      'stroke-width': roundNum(1.4 / scale, 2),
    })
  );
  g.appendChild(
    createSvgEl('line', {
      x1: pivot.x,
      y1: pivot.y - arm,
      x2: pivot.x,
      y2: pivot.y + arm,
      stroke: '#e0475b',
      'stroke-width': roundNum(1.4 / scale, 2),
    })
  );
  g.appendChild(
    createSvgEl('circle', {
      cx: pivot.x,
      cy: pivot.y,
      r,
      fill: '#ffffff',
      stroke: '#e0475b',
      'stroke-width': roundNum(1.6 / scale, 2),
    })
  );
  overlayEl.appendChild(g);
}

function renderGroupSelectionBox(shapes) {
  const scale = getOverlayStrokeScale();
  const keyShape = state.alignTo === 'key' && shapes.length >= 2 ? resolveKeyObject(shapes) : null;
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

function renderMarquee(marquee) {
  const x = Math.min(marquee.start.x, marquee.curr.x);
  const y = Math.min(marquee.start.y, marquee.curr.y);
  const w = Math.abs(marquee.curr.x - marquee.start.x);
  const h = Math.abs(marquee.curr.y - marquee.start.y);
  overlayEl.appendChild(
    createSvgEl('rect', {
      x,
      y,
      width: w,
      height: h,
      fill: 'rgba(224, 71, 91, 0.14)',
      stroke: '#e0475b',
      'stroke-width': 1.25,
      'stroke-dasharray': '4 3',
      'pointer-events': 'none',
    })
  );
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

    if (state.drag.preview.type === 'circle' || state.drag.preview.type === 'ellipse') {
      overlayEl.appendChild(
        createSvgEl('rect', {
          x: state.drag.preview.x - 3,
          y: state.drag.preview.y - 3,
          width: 6,
          height: 6,
          fill: '#e0475b',
          stroke: '#ffffff',
          'stroke-width': 1.2,
        })
      );
    } else if (state.drag.tool === 'polygon') {
      const r = state.drag.curr
        ? Math.hypot(state.drag.curr.x - state.drag.start.x, state.drag.curr.y - state.drag.start.y)
        : 0;
      overlayEl.appendChild(
        createSvgEl('rect', {
          x: state.drag.start.x - 3,
          y: state.drag.start.y - 3,
          width: 6,
          height: 6,
          fill: '#e0475b',
          stroke: '#ffffff',
          'stroke-width': 1.2,
        })
      );
      const b = getShapeBounds(state.drag.preview);
      renderRotateBadge(`${state.polygonSides} sides · ${roundNum(r, 0)} px`, b.x + b.w / 2, b.y + b.h + 14);
    } else if (state.drag.tool === 'star') {
      const r = state.drag.curr
        ? Math.hypot(state.drag.curr.x - state.drag.start.x, state.drag.curr.y - state.drag.start.y)
        : 0;
      overlayEl.appendChild(
        createSvgEl('rect', {
          x: state.drag.start.x - 3,
          y: state.drag.start.y - 3,
          width: 6,
          height: 6,
          fill: '#e0475b',
          stroke: '#ffffff',
          'stroke-width': 1.2,
        })
      );
      const b = getShapeBounds(state.drag.preview);
      renderRotateBadge(
        `${state.starPoints} pts · ${state.starInner}% · ${roundNum(r, 0)} px`,
        b.x + b.w / 2,
        b.y + b.h + 14
      );
    }
  } else if (state.drag?.kind === 'move' && state.drag.previewShapes) {
    for (const ps of state.drag.previewShapes) {
      const ghost = renderShapeToOverlay(ps, { opacity: 0.88 });
      if (ghost) overlayEl.appendChild(ghost);
    }
    renderSmartGuides();
    if (state.drag.previewShapes.length === 1) {
      renderSelectionHandles(state.drag.previewShapes[0]);
    } else {
      renderGroupSelectionBox(state.drag.previewShapes);
    }
    return;
  } else if (state.drag?.kind === 'rotate' && state.drag.previewShapes) {
    for (const ps of state.drag.previewShapes) {
      const ghost = renderShapeToOverlay(ps, { opacity: 0.88 });
      if (ghost) overlayEl.appendChild(ghost);
    }
    if (state.drag.previewShapes.length === 1) {
      renderSelectionHandles(state.drag.previewShapes[0]);
    } else {
      renderGroupSelectionBox(state.drag.previewShapes);
    }
    renderRotateBadge(`${roundNum(state.drag.displayAngle ?? 0, 1)}°`, state.drag.pivot.x, state.drag.pivot.y - 12);
    return;
  } else if (state.drag?.kind === 'groupResize' && state.drag.previewShapes) {
    for (const ps of state.drag.previewShapes) {
      const ghost = renderShapeToOverlay(ps, { opacity: 0.88 });
      if (ghost) overlayEl.appendChild(ghost);
    }
    renderGroupSelectionBox(state.drag.previewShapes);
    const gb = getCombinedBounds(state.drag.previewShapes);
    renderRotateBadge(`${roundNum(gb.w, 0)} × ${roundNum(gb.h, 0)}`, gb.x + gb.w / 2, gb.y + gb.h + 14);
    return;
  } else if ((state.drag?.kind === 'resize' || state.drag?.kind === 'vertex') && state.drag.previewShape) {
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
          : `${roundNum(s.type === 'rect' || s.type === 'ellipse' ? s.w : b.w, 0)} × ${roundNum(
              s.type === 'rect' || s.type === 'ellipse' ? s.h : b.h,
              0
            )}`;
      renderRotateBadge(text, b.x + b.w / 2, b.y + b.h + 14);
    }
    return;
  } else if (state.drag?.kind === 'marquee') {
    renderMarquee(state.drag);
  }

  if (state.penDraft) {
    renderPenDraft();
  }

  const selected = getSelectedShapes();
  if (selected.length === 1) {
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
      if (
        !state.customCanvasSize ||
        state.customCanvasSize.width !== width ||
        state.customCanvasSize.height !== height
      ) {
        state.customCanvasSize = { width, height };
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

function getOverlaySvgModel() {
  return {
    width: state.model.width,
    height: state.model.height,
    background: state.model.background || [0, 0, 0],
    shapes: state.overlayShapes,
  };
}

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
  runner.run(code, '');
  renderOverlay();
}

function applyActiveChange({
  run = true,
  previewShape = null,
  syncJs = true,
  syncSvg = true,
} = {}) {
  if (state.mode === 'custom') {
    if (syncSvg) {
      svgEditor.setValue(modelToSVG(getOverlaySvgModel()), { silent: true });
      setBadge(svgBadgeEl, state.overlayShapes.length > 0 ? 'Overlay' : 'Paused', 'custom');
    }
    updateFrameDimensions();
    updateMeta();
    setSyncStatus();
    syncStyleControlsFromSelection();
    persistState();
    if (run) {
      runSketch(jsEditor.getValue(), previewShape);
    } else {
      renderOverlay();
    }
    return;
  }
  applyModelChange({ run, previewShape, syncJs, syncSvg });
}

function renderLiveModel() {
  state.hasError = false;
  clearConsole();
  state.pendingShapePreview = null;
  setSyncStatus();
  runner.renderModel(state.model);
  renderOverlay();
}

function applyModelChange({
  run = true,
  previewShape = null,
  syncJs = true,
  syncSvg = true,
  clearOverlay = true,
} = {}) {
  state.mode = 'model';
  state.customCanvasSize = null;
  if (clearOverlay) state.overlayShapes = [];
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
    renderLiveModel();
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
    syncSaveUI();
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
    syncSaveUI();
    if (svgDebounceTimer) clearTimeout(svgDebounceTimer);
    svgDebounceTimer = setTimeout(() => {
      handleSvgEdited(newSvg);
    }, 240);
  },
});

function handleCodeEdited(code) {
  const parsed = tryParseP5ToModel(code, {
    width: state.model.width,
    height: state.model.height,
  });

  if (parsed.ok) {
    if (state.overlayShapes.length > 0) {
      parsed.model.shapes.push(...state.overlayShapes);
      state.overlayShapes = [];
      jsEditor.setValue(modelToP5(parsed.model), { silent: true });
    }
    state.model = parsed.model;
    state.mode = 'model';
    pruneSelection();
    svgEditor.setValue(modelToSVG(state.model), { silent: true });
    setBadge(svgBadgeEl, 'Live', 'synced');
    updateFrameDimensions();
    syncStyleControlsFromSelection();
  } else {
    state.mode = 'custom';
    state.generativeCode = code;
    pruneSelection();
    svgEditor.setValue(modelToSVG(getOverlaySvgModel()), { silent: true });
    setBadge(svgBadgeEl, state.overlayShapes.length > 0 ? 'Overlay' : 'Paused', 'custom');
    updateFrameDimensions();
    syncStyleControlsFromSelection();
  }

  updateMeta();
  setSyncStatus();
  persistState();

  if (state.autoRun) {
    if (parsed.ok) {
      renderLiveModel();
    } else {
      runSketch(code);
    }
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
  if (state.mode === 'custom') {
    state.overlayShapes = parsed.model.shapes;
    clearSelection();
    applyActiveChange({ syncSvg: false, run: state.autoRun });
    return;
  }
  state.model = parsed.model;
  clearSelection();
  setBadge(svgBadgeEl, 'Live', 'synced');
  applyModelChange({ syncSvg: false, run: state.autoRun });
}

// ── Coordinate Mapping, Snap & Gestures ──────────────────────────
function getCanvasCoords(event, { applySnap = false } = {}) {
  const rect = overlayEl.getBoundingClientRect();
  const w = Number(state.model.width) || 800;
  const h = Number(state.model.height) || 600;
  let x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * w;
  let y = ((event.clientY - rect.top) / Math.max(1, rect.height)) * h;
  x = Math.max(0, Math.min(w, x));
  y = Math.max(0, Math.min(h, y));
  if (applySnap && state.snapToGrid) {
    const step = Math.max(5, Number(state.gridStep) || 20);
    x = Math.round(x / step) * step;
    y = Math.round(y / step) * step;
  }
  return { x: roundNum(x, 0), y: roundNum(y, 0) };
}

function snapMovedShapeToCenter(shape) {
  const w = Number(state.model.width) || 800;
  const h = Number(state.model.height) || 600;
  const b = getShapeBounds(shape);
  const cx = b.x + b.w / 2;
  const cy = b.y + b.h / 2;
  let dx = 0;
  let dy = 0;
  let gx = null;
  let gy = null;
  if (Math.abs(cx - w / 2) <= 6) {
    dx = w / 2 - cx;
    gx = w / 2;
  }
  if (Math.abs(cy - h / 2) <= 6) {
    dy = h / 2 - cy;
    gy = h / 2;
  }
  state.guides = { x: gx, y: gy };
  return dx !== 0 || dy !== 0 ? translateShape(shape, dx, dy) : shape;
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
  if (tool === 'pencil' || tool === 'pen') {
    return {
      fill: null,
      stroke: stroke || [255, 255, 255],
      strokeWeight,
    };
  }
  if (tool === 'brush') {
    return {
      fill: fill || stroke || [255, 255, 255],
      stroke: null,
      strokeWeight: 0,
    };
  }
  return {
    fill: fill || (!stroke ? [255, 255, 255] : null),
    stroke,
    strokeWeight,
  };
}

function buildBrushStrokePolygon(samples, baseSize = 18) {
  const maxR = Math.max(2, baseSize * 0.5);
  if (!samples || samples.length === 0) return [];

  // Single click / tiny drag becomes a smooth round paint dab
  let totalDist = 0;
  for (let i = 1; i < samples.length; i++) {
    totalDist += Math.hypot(samples[i].x - samples[i - 1].x, samples[i].y - samples[i - 1].y);
  }
  if (samples.length === 1 || totalDist < 3) {
    const cx = samples[0].x;
    const cy = samples[0].y;
    const ring = [];
    const segs = 12;
    for (let i = 0; i < segs; i++) {
      const a = (Math.PI * 2 * i) / segs;
      ring.push([roundNum(cx + Math.cos(a) * maxR, 1), roundNum(cy + Math.sin(a) * maxR, 1)]);
    }
    return ring;
  }

  // Smooth speed-responsive radii with subtle start/end taper
  const n = samples.length;
  const radii = new Array(n);
  let prevR = maxR * 0.55;
  for (let i = 0; i < n; i++) {
    let targetR = maxR;
    if (i > 0) {
      const dx = samples[i].x - samples[i - 1].x;
      const dy = samples[i].y - samples[i - 1].y;
      const dt = Math.max(8, samples[i].t - samples[i - 1].t);
      const speed = Math.hypot(dx, dy) / dt; // px per ms
      const factor = Math.max(0.38, Math.min(1, 1.08 - speed * 0.36));
      targetR = maxR * factor;
    }
    // Taper smoothly near ends
    const edgeT = Math.min(i / Math.max(1, n * 0.14), (n - 1 - i) / Math.max(1, n * 0.14), 1);
    const taper = 0.35 + 0.65 * edgeT;
    const r = prevR * 0.55 + targetR * taper * 0.45;
    radii[i] = Math.max(1.2, r);
    prevR = r;
  }

  const left = [];
  const right = [];
  let lastNx = 0;
  let lastNy = -1;
  for (let i = 0; i < n; i++) {
    const prev = samples[Math.max(0, i - 1)];
    const next = samples[Math.min(n - 1, i + 1)];
    const dx = next.x - prev.x;
    const dy = next.y - prev.y;
    const len = Math.hypot(dx, dy);
    if (len > 0.001) {
      lastNx = -dy / len;
      lastNy = dx / len;
    }
    const r = radii[i];
    left.push([roundNum(samples[i].x + lastNx * r, 1), roundNum(samples[i].y + lastNy * r, 1)]);
    right.push([roundNum(samples[i].x - lastNx * r, 1), roundNum(samples[i].y - lastNy * r, 1)]);
  }

  // Round caps at end and start
  const endS = samples[n - 1];
  const endPrev = samples[n - 2];
  const endAng = Math.atan2(endS.y - endPrev.y, endS.x - endPrev.x);
  const endR = radii[n - 1];
  const endCap = [];
  for (let s = 1; s <= 3; s++) {
    const a = endAng + Math.PI / 2 - (Math.PI * s) / 4;
    endCap.push([roundNum(endS.x + Math.cos(a) * endR, 1), roundNum(endS.y + Math.sin(a) * endR, 1)]);
  }

  const startS = samples[0];
  const startNext = samples[1];
  const startAng = Math.atan2(startS.y - startNext.y, startS.x - startNext.x);
  const startR = radii[0];
  const startCap = [];
  for (let s = 1; s <= 3; s++) {
    const a = startAng + Math.PI / 2 - (Math.PI * s) / 4;
    startCap.push([roundNum(startS.x + Math.cos(a) * startR, 1), roundNum(startS.y + Math.sin(a) * startR, 1)]);
  }

  return [...left, ...endCap, ...right.reverse(), ...startCap];
}

function buildRegularPolygonPoints(cx, cy, radius, sides = 6, offsetRad = -Math.PI / 2) {
  const n = Math.max(3, Math.min(12, Math.round(sides)));
  const r = Math.max(1, radius);
  const pts = [];
  for (let i = 0; i < n; i++) {
    const a = offsetRad + (Math.PI * 2 * i) / n;
    pts.push([roundNum(cx + Math.cos(a) * r, 1), roundNum(cy + Math.sin(a) * r, 1)]);
  }
  return pts;
}

function buildStarPoints(cx, cy, outerRadius, points = 5, innerPct = 45, offsetRad = -Math.PI / 2) {
  const n = Math.max(3, Math.min(20, Math.round(points)));
  const rOuter = Math.max(1, outerRadius);
  const rInner = Math.max(0.5, rOuter * (Math.max(10, Math.min(90, innerPct)) / 100));
  const total = n * 2;
  const pts = [];
  for (let i = 0; i < total; i++) {
    const r = i % 2 === 0 ? rOuter : rInner;
    const a = offsetRad + (Math.PI * 2 * i) / total;
    pts.push([roundNum(cx + Math.cos(a) * r, 1), roundNum(cy + Math.sin(a) * r, 1)]);
  }
  return pts;
}

function buildDraftShape(tool, start, curr, points, style, shiftKey = false) {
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
  if (tool === 'ellipse') {
    let w = Math.abs(curr.x - start.x);
    let h = Math.abs(curr.y - start.y);
    if (shiftKey) {
      const m = Math.max(w, h);
      w = m;
      h = m;
    }
    const cx = start.x + (curr.x < start.x ? -w / 2 : w / 2);
    const cy = start.y + (curr.y < start.y ? -h / 2 : h / 2);
    return {
      id: nextShapeId(),
      type: 'ellipse',
      x: roundNum(cx, 0),
      y: roundNum(cy, 0),
      w: roundNum(w, 0),
      h: roundNum(h, 0),
      ...style,
    };
  }
  if (tool === 'rect') {
    let dx = curr.x - start.x;
    let dy = curr.y - start.y;
    if (shiftKey) {
      const m = Math.max(Math.abs(dx), Math.abs(dy));
      dx = dx < 0 ? -m : m;
      dy = dy < 0 ? -m : m;
    }
    return {
      id: nextShapeId(),
      type: 'rect',
      x: roundNum(Math.min(start.x, start.x + dx), 0),
      y: roundNum(Math.min(start.y, start.y + dy), 0),
      w: roundNum(Math.abs(dx), 0),
      h: roundNum(Math.abs(dy), 0),
      ...style,
    };
  }
  if (tool === 'polygon') {
    const dx = curr.x - start.x;
    const dy = curr.y - start.y;
    const r = Math.hypot(dx, dy);
    let angle = r >= 1 ? Math.atan2(dy, dx) : -Math.PI / 2;
    if (shiftKey && r >= 1) {
      angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
    }
    const sides = Math.max(3, Math.min(12, Math.round(Number(state.polygonSides) || 6)));
    return {
      id: nextShapeId(),
      type: 'path',
      points: buildRegularPolygonPoints(start.x, start.y, Math.max(1, r), sides, angle),
      closed: true,
      ...style,
    };
  }
  if (tool === 'star') {
    const dx = curr.x - start.x;
    const dy = curr.y - start.y;
    const r = Math.hypot(dx, dy);
    let angle = r >= 1 ? Math.atan2(dy, dx) : -Math.PI / 2;
    if (shiftKey && r >= 1) {
      angle = Math.round(angle / (Math.PI / 12)) * (Math.PI / 12);
    }
    const pts = Math.max(3, Math.min(20, Math.round(Number(state.starPoints) || 5)));
    const inner = Math.max(10, Math.min(90, Math.round(Number(state.starInner) || 45)));
    return {
      id: nextShapeId(),
      type: 'path',
      points: buildStarPoints(start.x, start.y, Math.max(1, r), pts, inner, angle),
      closed: true,
      ...style,
    };
  }
  if (tool === 'line') {
    let x2 = curr.x;
    let y2 = curr.y;
    if (shiftKey) {
      const dx = curr.x - start.x;
      const dy = curr.y - start.y;
      const dist = Math.hypot(dx, dy);
      const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
      x2 = roundNum(start.x + Math.cos(angle) * dist, 0);
      y2 = roundNum(start.y + Math.sin(angle) * dist, 0);
    }
    return {
      id: nextShapeId(),
      type: 'line',
      x1: start.x,
      y1: start.y,
      x2,
      y2,
      ...style,
    };
  }
  if (tool === 'pencil') {
    return {
      id: nextShapeId(),
      type: 'path',
      points: points.slice(),
      closed: false,
      ...style,
    };
  }
  if (tool === 'brush') {
    return {
      id: nextShapeId(),
      type: 'path',
      points: buildBrushStrokePolygon(points, state.style.brushSize),
      closed: true,
      ...style,
    };
  }
  return null;
}

function snapPenPoint(last, pt, shiftKey) {
  if (!shiftKey || !last) return pt;
  const dx = pt.x - last[0];
  const dy = pt.y - last[1];
  const dist = Math.hypot(dx, dy);
  const angle = Math.round(Math.atan2(dy, dx) / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: roundNum(last[0] + Math.cos(angle) * dist, 0),
    y: roundNum(last[1] + Math.sin(angle) * dist, 0),
  };
}

function undoPenPoint() {
  if (!state.penDraft) return;
  if (state.penDraft.points.length <= 1) {
    state.penDraft = null;
  } else {
    state.penDraft.points.pop();
    state.penDraft.closingHover = false;
  }
  updateMeta();
  renderOverlay();
}

function finishPenDraft({ closed = false } = {}) {
  const draft = state.penDraft;
  state.penDraft = null;
  const minPts = closed ? 3 : 1;
  if (!draft || draft.points.length < minPts) {
    updateMeta();
    renderOverlay();
    return;
  }
  const style = currentStyleForTool('pen');
  if (closed && state.style.fillEnabled) {
    style.fill = hexToRgb(state.style.fillHex);
  }
  const shape = {
    id: nextShapeId(),
    type: 'path',
    points: draft.points,
    closed: Boolean(closed && draft.points.length >= 3),
    ...style,
  };
  pushHistory();
  getActiveShapes().push(shape);
  setSelection([shape.id]);
  applyActiveChange({ previewShape: shape });
}

function detachGuideWindowListeners() {
  window.removeEventListener('pointermove', onGuideWindowMove);
  window.removeEventListener('pointerup', onGuideWindowUp);
  window.removeEventListener('pointercancel', onGuideWindowUp);
}

function onGuideWindowMove(event) {
  if (!state.drag || state.drag.kind !== 'guide' || state.drag.pointerId !== event.pointerId) return;
  const guide = state.userGuides.find((g) => g.id === state.drag.guideId);
  if (!guide) return;
  const { width: w, height: h } = getDisplaySize();
  const pt = getCanvasCoords(event, { applySnap: state.snapToGrid && !event.altKey });
  const pos = guide.axis === 'x' ? pt.x : pt.y;
  if (pos === state.drag.origPos && !state.drag.moved) return;
  state.drag.moved = true;
  const limit = guide.axis === 'x' ? w : h;
  guide.pos = pos;
  const removeHint = pos <= 0 || pos >= limit ? ' (release to remove)' : '';
  cursorCoordsEl.textContent =
    guide.axis === 'x' ? `guide x: ${pos}${removeHint}` : `guide y: ${pos}${removeHint}`;
  const inputEl = guidesListEl.querySelector(`input[data-guide-input="${guide.id}"]`);
  if (inputEl) inputEl.value = String(pos);
  updateGuideVisualInPlace(guide);
}

function onGuideWindowUp(event) {
  if (!state.drag || state.drag.kind !== 'guide' || state.drag.pointerId !== event.pointerId) return;
  finishDrag(event);
}

overlayEl.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || state.mode === 'custom') return;

  // Direct handle hit check (vertex insert/edit or transform handles take priority over guides)
  const insertEdgeAttr = event.target?.getAttribute?.('data-insert-edge');
  if (insertEdgeAttr !== null && insertEdgeAttr !== undefined) {
    const selected = getSelectedShape();
    if (selected && selected.type === 'path' && (selected.points || []).length >= 2) {
      const edgeIdx = Number(insertEdgeAttr);
      const a = selected.points[edgeIdx];
      const b = selected.points[(edgeIdx + 1) % selected.points.length];
      const mx = roundNum((a[0] + b[0]) / 2, 0);
      const my = roundNum((a[1] + b[1]) / 2, 0);
      const nextPts = selected.points.map((p) => [...p]);
      nextPts.splice(edgeIdx + 1, 0, [mx, my]);
      const inserted = { ...selected, points: nextPts };
      pushHistory();
      const shapes = getActiveShapes();
      const idx = shapes.findIndex((s) => s.id === selected.id);
      if (idx !== -1) shapes[idx] = inserted;
      overlayEl.setPointerCapture(event.pointerId);
      state.drag = {
        kind: 'vertex',
        pointerId: event.pointerId,
        index: edgeIdx + 1,
        origShape: inserted,
        previewShape: inserted,
        moved: true,
      };
      renderOverlay();
      return;
    }
  }

  const vertexAttr = event.target?.getAttribute?.('data-vertex-index');
  if (vertexAttr !== null && vertexAttr !== undefined) {
    const selected = getSelectedShape();
    if (selected && selected.type === 'path') {
      const vIdx = Number(vertexAttr);
      if (event.altKey && (selected.points || []).length > 1) {
        pushHistory();
        const nextPts = selected.points.filter((_, i) => i !== vIdx);
        const updated = { ...selected, points: nextPts, closed: nextPts.length >= 3 ? selected.closed : false };
        const shapes = getActiveShapes();
        const idx = shapes.findIndex((s) => s.id === selected.id);
        if (idx !== -1) shapes[idx] = updated;
        applyActiveChange({ previewShape: updated });
        return;
      }
      overlayEl.setPointerCapture(event.pointerId);
      state.drag = {
        kind: 'vertex',
        pointerId: event.pointerId,
        index: vIdx,
        origShape: selected,
        previewShape: selected,
        moved: false,
      };
      return;
    }
  }

  const handleAttr = event.target?.getAttribute?.('data-handle');
  if (handleAttr) {
    const selectedShapes = getSelectedShapes();
    const isGroup = selectedShapes.length > 1;
    if (selectedShapes.length > 0) {
      overlayEl.setPointerCapture(event.pointerId);
      const pt = getCanvasCoords(event, { applySnap: false });
      if (handleAttr === 'rotate') {
        const pivot = getTransformPivot(selectedShapes);
        const startAngle = (Math.atan2(pt.y - pivot.y, pt.x - pivot.x) * 180) / Math.PI;
        const baseRot = getSelectionRotation(selectedShapes) ?? 0;
        overlayEl.style.cursor = 'grabbing';
        state.drag = {
          kind: 'rotate',
          pointerId: event.pointerId,
          origShapes: selectedShapes.map(cloneShape),
          previewShapes: selectedShapes.map(cloneShape),
          pivot,
          startAngle,
          baseRot,
          displayAngle: baseRot,
          moved: false,
        };
        return;
      }
      if (isGroup) {
        const origBounds = getCombinedBounds(selectedShapes);
        state.drag = {
          kind: 'groupResize',
          pointerId: event.pointerId,
          handle: handleAttr,
          origShapes: selectedShapes.map(cloneShape),
          previewShapes: selectedShapes.map(cloneShape),
          origBounds,
          moved: false,
        };
        return;
      }
      const selected = selectedShapes[0];
      state.drag = {
        kind: 'resize',
        pointerId: event.pointerId,
        handle: handleAttr,
        origShape: selected,
        previewShape: selected,
        moved: false,
      };
      return;
    }
  }

  // If closing an active Pen path by clicking its start anchor, let Pen win
  const closingPenDraft = (() => {
    if (state.tool !== 'pen' || !state.penDraft || state.penDraft.points.length < 3) return false;
    const pt = getCanvasCoords(event, { applySnap: true });
    const first = state.penDraft.points[0];
    return Math.hypot(pt.x - first[0], pt.y - first[1]) <= 14;
  })();

  // User guide hit check (coordinate-based so it works reliably from any tool)
  if (!closingPenDraft) {
    const attrId = event.target?.getAttribute?.('data-guide-id');
    const hitGuide =
      findUserGuideAt(event.clientX, event.clientY, 10) ||
      (attrId ? state.userGuides.find((g) => g.id === attrId) : null);
    if (hitGuide) {
      const prevHovered = state.hoveredGuideId;
      state.drag = {
        kind: 'guide',
        pointerId: event.pointerId,
        guideId: hitGuide.id,
        axis: hitGuide.axis,
        origPos: hitGuide.pos,
        moved: false,
      };
      state.hoveredGuideId = hitGuide.id;
      overlayEl.style.cursor = hitGuide.axis === 'x' ? 'ew-resize' : 'ns-resize';
      try {
        overlayEl.setPointerCapture(event.pointerId);
      } catch (_) {}
      window.addEventListener('pointermove', onGuideWindowMove);
      window.addEventListener('pointerup', onGuideWindowUp);
      window.addEventListener('pointercancel', onGuideWindowUp);
      if (prevHovered !== hitGuide.id) renderOverlay();
      return;
    }
  }

  // Pen tool click-to-place anchor points (click start point to close polygon; Shift snaps 45°)
  if (state.tool === 'pen') {
    const rawPt = getCanvasCoords(event, { applySnap: true });
    if (!state.penDraft) {
      clearSelection();
      state.penDraft = { points: [[rawPt.x, rawPt.y]], hover: rawPt, closingHover: false };
      updateMeta();
      renderOverlay();
      return;
    }
    const first = state.penDraft.points[0];
    if (state.penDraft.points.length >= 3 && Math.hypot(rawPt.x - first[0], rawPt.y - first[1]) <= 16) {
      finishPenDraft({ closed: true });
      return;
    }
    const last = state.penDraft.points[state.penDraft.points.length - 1];
    const pt = snapPenPoint(last, rawPt, event.shiftKey);
    if (!last || Math.hypot(pt.x - last[0], pt.y - last[1]) >= 2) {
      state.penDraft.points.push([pt.x, pt.y]);
    }
    state.penDraft.hover = pt;
    state.penDraft.closingHover = false;
    updateMeta();
    renderOverlay();
    return;
  }

  overlayEl.setPointerCapture(event.pointerId);
  const pt = getCanvasCoords(event, {
    applySnap: state.tool !== 'select' && state.tool !== 'pencil' && state.tool !== 'brush',
  });

  if (state.tool === 'select') {
    const hit = hitTestShapes(getActiveShapes(), pt.x, pt.y);
    if (!hit) {
      // Begin marquee box selection on empty canvas
      state.vertexEditMode = false;
      const baseIds = event.shiftKey ? [...state.selectedIds] : [];
      if (!event.shiftKey) state.selectedIds = [];
      state.drag = {
        kind: 'marquee',
        pointerId: event.pointerId,
        start: pt,
        curr: pt,
        baseIds,
        moved: false,
      };
      syncStyleControlsFromSelection();
      updateMeta();
      renderOverlay();
      return;
    }

    if (event.altKey && !event.shiftKey && state.selectedIds.length >= 2 && isSelected(hit.id)) {
      state.keyObjectId = hit.id;
      state.alignTo = 'key';
      state.drag = null;
      syncStyleControlsFromSelection();
      updateMeta();
      renderOverlay();
      return;
    }

    if (event.shiftKey) {
      toggleSelection(hit.id);
    } else if (!isSelected(hit.id)) {
      setSelection([hit.id]);
    }
    syncStyleControlsFromSelection();
    updateMeta();

    const movingShapes = getSelectedShapes();
    if (movingShapes.length > 0 && isSelected(hit.id)) {
      state.drag = {
        kind: 'move',
        pointerId: event.pointerId,
        start: pt,
        origShapes: movingShapes.map(cloneShape),
        previewShapes: movingShapes.map(cloneShape),
        moved: false,
      };
    } else {
      state.drag = null;
    }
    updateOverlayClass();
    renderOverlay();
    return;
  }

  const style = currentStyleForTool(state.tool);
  const now = performance.now();
  const points =
    state.tool === 'pencil'
      ? [[pt.x, pt.y]]
      : state.tool === 'brush'
      ? [{ x: pt.x, y: pt.y, t: now }]
      : [];
  clearSelection();
  updateMeta();
  const initialPreview =
    state.tool === 'brush' ? buildDraftShape('brush', pt, pt, points, style, event.shiftKey) : null;
  state.drag = {
    kind: 'draw',
    pointerId: event.pointerId,
    tool: state.tool,
    start: pt,
    curr: pt,
    shiftKey: event.shiftKey,
    points,
    style,
    preview: initialPreview,
  };
  if (initialPreview) renderOverlay();
});

overlayEl.addEventListener('dblclick', (event) => {
  if (state.tool === 'pen' && state.penDraft) {
    finishPenDraft({ closed: false });
    return;
  }
  const attrId = event.target?.getAttribute?.('data-guide-id');
  const hitGuide =
    findUserGuideAt(event.clientX, event.clientY, 10) ||
    (attrId ? state.userGuides.find((g) => g.id === attrId) : null);
  if (hitGuide) {
    state.userGuides = state.userGuides.filter((g) => g.id !== hitGuide.id);
    if (state.hoveredGuideId === hitGuide.id) state.hoveredGuideId = null;
    overlayEl.style.cursor = '';
    persistState();
    renderGuidesList();
    renderOverlay();
    return;
  }
  if (state.tool === 'select') {
    const pt = getCanvasCoords(event);
    const hit = hitTestShapes(getActiveShapes(), pt.x, pt.y);
    if (hit && hit.type === 'path') {
      setSelection([hit.id]);
      state.vertexEditMode = !state.vertexEditMode;
      syncStyleControlsFromSelection();
      updateMeta();
      renderOverlay();
    }
  }
});

overlayEl.addEventListener('contextmenu', (event) => {
  if (state.tool === 'pen' && state.penDraft) {
    event.preventDefault();
    undoPenPoint();
  }
});

overlayEl.addEventListener('pointermove', (event) => {
  const rawPt = getCanvasCoords(event, { applySnap: false });
  cursorCoordsEl.textContent = `x: ${rawPt.x}, y: ${rawPt.y}`;

  if (state.penDraft) {
    const snapPt = getCanvasCoords(event, { applySnap: true });
    const first = state.penDraft.points[0];
    const last = state.penDraft.points[state.penDraft.points.length - 1];
    const nearClose =
      state.penDraft.points.length >= 3 && Math.hypot(snapPt.x - first[0], snapPt.y - first[1]) <= 16;
    state.penDraft.closingHover = nearClose;
    state.penDraft.hover = nearClose ? { x: first[0], y: first[1] } : snapPenPoint(last, snapPt, event.shiftKey);
    renderOverlay();
    return;
  }

  if (!state.drag) {
    const onHandle =
      Boolean(event.target?.hasAttribute?.('data-handle')) ||
      Boolean(event.target?.hasAttribute?.('data-vertex-index'));
    const hoveredGuide = onHandle ? null : findUserGuideAt(event.clientX, event.clientY, 10);
    const nextHoverId = hoveredGuide ? hoveredGuide.id : null;
    if (hoveredGuide) {
      overlayEl.style.cursor = hoveredGuide.axis === 'x' ? 'ew-resize' : 'ns-resize';
      overlayEl.classList.remove('mode-grab');
    } else {
      overlayEl.style.cursor = '';
      if (state.tool === 'select' && !onHandle) {
        const hit = hitTestShapes(getActiveShapes(), rawPt.x, rawPt.y);
        overlayEl.classList.toggle('mode-grab', Boolean(hit));
      }
    }
    if (nextHoverId !== state.hoveredGuideId) {
      state.hoveredGuideId = nextHoverId;
      renderOverlay();
      return;
    }
    if (state.tool === 'brush') {
      state.brushCursor = rawPt;
      renderOverlay();
    }
    return;
  }

  if (state.drag.pointerId !== event.pointerId) return;

  if (state.drag.kind === 'guide') {
    // Handled by window-level pointermove listener for smooth tracking outside the frame
    return;
  }

  if (state.drag.kind === 'vertex') {
    const pt = getCanvasCoords(event, { applySnap: true });
    const pts = state.drag.origShape.points.map((p, idx) => (idx === state.drag.index ? [pt.x, pt.y] : [...p]));
    state.drag.moved = true;
    state.drag.previewShape = { ...state.drag.origShape, points: pts };
    renderOverlay();
    return;
  }

  if (state.drag.kind === 'rotate') {
    const currAngle = (Math.atan2(rawPt.y - state.drag.pivot.y, rawPt.x - state.drag.pivot.x) * 180) / Math.PI;
    let delta = currAngle - state.drag.startAngle;
    if (event.shiftKey) {
      delta = Math.round(delta / 15) * 15;
    }
    state.drag.moved = Math.abs(delta) >= 0.1 || state.drag.moved;
    state.drag.displayAngle = normalizeAngle(state.drag.baseRot + delta);
    state.drag.previewShapes = state.drag.origShapes.map((s) =>
      rotateShape(s, delta, state.drag.pivot.x, state.drag.pivot.y)
    );
    renderOverlay();
    return;
  }

  if (state.drag.kind === 'groupResize') {
    const pt = getCanvasCoords(event, { applySnap: true });
    const b = state.drag.origBounds;
    const h = state.drag.handle;
    const hasW = h.includes('w');
    const hasE = h.includes('e');
    const hasN = h.includes('n');
    const hasS = h.includes('s');
    const cx = b.x + b.w / 2;
    const cy = b.y + b.h / 2;
    const anchorX = event.altKey ? cx : hasW ? b.x + b.w : hasE ? b.x : cx;
    const anchorY = event.altKey ? cy : hasN ? b.y + b.h : hasS ? b.y : cy;
    const origW = Math.max(1, b.w);
    const origH = Math.max(1, b.h);
    let sx = hasE || hasW ? Math.max(0.08, Math.abs(pt.x - anchorX) / (event.altKey ? origW / 2 : origW)) : 1;
    let sy = hasN || hasS ? Math.max(0.08, Math.abs(pt.y - anchorY) / (event.altKey ? origH / 2 : origH)) : 1;
    if ((event.shiftKey || state.lockAspect) && (hasE || hasW) && (hasN || hasS)) {
      const uni = Math.max(sx, sy);
      sx = uni;
      sy = uni;
    }
    const signX = !event.altKey && (hasE || hasW) ? ((pt.x < anchorX ? -1 : 1) * (hasW ? -1 : 1)) : 1;
    const signY = !event.altKey && (hasN || hasS) ? ((pt.y < anchorY ? -1 : 1) * (hasN ? -1 : 1)) : 1;
    state.drag.moved = true;
    state.drag.previewShapes = state.drag.origShapes.map((s) =>
      scaleShape(s, sx * signX, sy * signY, anchorX, anchorY)
    );
    renderOverlay();
    return;
  }

  if (state.drag.kind === 'resize') {
    let pt = getCanvasCoords(event, { applySnap: true });
    const unrotated = !(Number(state.drag.origShape.rotation) || 0);
    if (unrotated && state.showGuides && !state.snapToGrid && !event.altKey) {
      const snapped = snapPointToGuides(pt, [state.drag.origShape.id]);
      pt = { x: snapped.x, y: snapped.y };
      state.smartGuides = snapped.guides;
    } else {
      state.smartGuides = [];
    }
    state.drag.moved = true;
    const orig = state.drag.origShape;
    const cornerHandle = (state.drag.handle.includes('e') || state.drag.handle.includes('w')) &&
      (state.drag.handle.includes('n') || state.drag.handle.includes('s'));
    if (orig.type === 'ellipse' && state.lockAspect && !event.shiftKey && cornerHandle) {
      const rot = Number(orig.rotation) || 0;
      const [lx, ly] = rot ? rotatePoint(pt.x, pt.y, orig.x, orig.y, -rot) : [pt.x, pt.y];
      const sx = Math.abs(lx - orig.x) / Math.max(1, orig.w / 2);
      const sy = Math.abs(ly - orig.y) / Math.max(1, orig.h / 2);
      const factor = Math.max(0.08, Math.max(sx, sy));
      state.drag.previewShape = {
        ...orig,
        w: Math.max(8, roundNum(orig.w * factor, 0)),
        h: Math.max(8, roundNum(orig.h * factor, 0)),
      };
    } else {
      state.drag.previewShape = resizeShapeByHandle(orig, state.drag.handle, pt, {
        shiftKey: event.shiftKey || state.lockAspect,
        altKey: event.altKey,
      });
    }
    renderOverlay();
    return;
  }

  if (state.drag.kind === 'marquee') {
    state.drag.curr = rawPt;
    const box = {
      x: Math.min(state.drag.start.x, rawPt.x),
      y: Math.min(state.drag.start.y, rawPt.y),
      w: Math.abs(rawPt.x - state.drag.start.x),
      h: Math.abs(rawPt.y - state.drag.start.y),
    };
    if (box.w > 2 || box.h > 2) {
      state.drag.moved = true;
      const hitIds = getActiveShapes()
        .filter((s) => boundsIntersect(getShapeBounds(s), box))
        .map((s) => s.id);
      setSelection([...state.drag.baseIds, ...hitIds]);
      syncStyleControlsFromSelection();
      updateMeta();
    }
    renderOverlay();
    return;
  }

  if (state.drag.kind === 'move') {
    let dx = rawPt.x - state.drag.start.x;
    let dy = rawPt.y - state.drag.start.y;
    if (state.snapToGrid) {
      const step = Math.max(5, Number(state.gridStep) || 20);
      dx = Math.round(dx / step) * step;
      dy = Math.round(dy / step) * step;
    }
    if (Math.hypot(dx, dy) > 1) state.drag.moved = true;
    let movedShapes = state.drag.origShapes.map((s) => translateShape(s, dx, dy));
    if (state.showGuides && !state.snapToGrid && !event.altKey) {
      const cb = getCombinedBounds(movedShapes);
      const excludeIds = state.drag.origShapes.map((s) => s.id);
      const snap = computeSmartSnap(cb, excludeIds);
      state.smartGuides = snap.guides;
      if (snap.dx !== 0 || snap.dy !== 0) {
        movedShapes = movedShapes.map((s) => translateShape(s, snap.dx, snap.dy));
      }
    } else {
      state.smartGuides = [];
    }
    state.drag.previewShapes = movedShapes;
    renderOverlay();
    return;
  }

  if (state.drag.kind === 'draw') {
    const isFreehand = state.drag.tool === 'pencil' || state.drag.tool === 'brush';
    const pt = getCanvasCoords(event, { applySnap: !isFreehand });
    if (state.drag.tool === 'pencil') {
      const last = state.drag.points[state.drag.points.length - 1];
      if (!last || Math.hypot(pt.x - last[0], pt.y - last[1]) >= 2) {
        state.drag.points.push([pt.x, pt.y]);
      }
    } else if (state.drag.tool === 'brush') {
      const last = state.drag.points[state.drag.points.length - 1];
      if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) >= 3) {
        state.drag.points.push({ x: pt.x, y: pt.y, t: performance.now() });
      }
    }
    state.drag.curr = pt;
    state.drag.shiftKey = event.shiftKey;
    state.drag.preview = buildDraftShape(
      state.drag.tool,
      state.drag.start,
      pt,
      state.drag.points,
      state.drag.style,
      event.shiftKey
    );
    renderOverlay();
  }
});

function finishDrag(event) {
  if (!state.drag || (event && state.drag.pointerId !== event.pointerId)) return;
  const drag = state.drag;
  state.drag = null;
  state.smartGuides = [];
  state.guides = { x: null, y: null };
  updateOverlayClass();

  if (drag.kind === 'guide') {
    detachGuideWindowListeners();
    if (!drag.moved) return;
    overlayEl.style.cursor = '';
    const { width: w, height: h } = getDisplaySize();
    const guide = state.userGuides.find((g) => g.id === drag.guideId);
    if (guide) {
      const limit = guide.axis === 'x' ? w : h;
      if (guide.pos <= 0 || guide.pos >= limit) {
        state.userGuides = state.userGuides.filter((g) => g.id !== guide.id);
        if (state.hoveredGuideId === guide.id) state.hoveredGuideId = null;
      }
    }
    persistState();
    renderGuidesList();
    renderOverlay();
    return;
  }

  if (drag.kind === 'marquee') {
    syncStyleControlsFromSelection();
    updateMeta();
    renderOverlay();
    return;
  }

  if (drag.kind === 'move' || drag.kind === 'rotate' || drag.kind === 'groupResize') {
    overlayEl.style.cursor = '';
    if (drag.moved && drag.previewShapes?.length) {
      pushHistory();
      const shapes = getActiveShapes();
      const map = new Map(drag.previewShapes.map((s) => [s.id, s]));
      for (let i = 0; i < shapes.length; i++) {
        if (map.has(shapes[i].id)) shapes[i] = map.get(shapes[i].id);
      }
      applyActiveChange({
        previewShape: drag.previewShapes.length === 1 ? drag.previewShapes[0] : null,
      });
    } else {
      renderOverlay();
    }
    return;
  }

  if (drag.kind === 'resize' || drag.kind === 'vertex') {
    if (drag.moved && drag.previewShape) {
      pushHistory();
      const shapes = getActiveShapes();
      const idx = shapes.findIndex((s) => s.id === drag.origShape.id);
      if (idx !== -1) shapes[idx] = drag.previewShape;
      applyActiveChange({ previewShape: drag.previewShape });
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
    } else if (finalShape.type === 'ellipse') {
      valid = finalShape.w >= 6 && finalShape.h >= 6;
    } else if (finalShape.type === 'rect') {
      valid = finalShape.w >= 4 && finalShape.h >= 4;
    } else if (finalShape.type === 'line') {
      valid = Math.hypot(finalShape.x2 - finalShape.x1, finalShape.y2 - finalShape.y1) >= 4;
    } else if (finalShape.type === 'path') {
      if (drag.tool === 'polygon') {
        const r = drag.curr ? Math.hypot(drag.curr.x - drag.start.x, drag.curr.y - drag.start.y) : 0;
        valid = r >= 6 && finalShape.points.length >= 3;
      } else if (drag.tool === 'star') {
        const r = drag.curr ? Math.hypot(drag.curr.x - drag.start.x, drag.curr.y - drag.start.y) : 0;
        valid = r >= 6 && finalShape.points.length >= 6;
      } else if (drag.tool === 'brush') {
        finalShape = { ...finalShape, points: simplifyPoints(finalShape.points, 0.9) };
        valid = finalShape.points.length >= 3;
      } else {
        finalShape = { ...finalShape, points: simplifyPoints(finalShape.points, 2.4) };
        valid = finalShape.points.length >= 2;
      }
    }

    if (valid) {
      pushHistory();
      getActiveShapes().push(finalShape);
      applyActiveChange({ previewShape: finalShape });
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
    overlayEl.style.cursor = '';
    let needsRender = false;
    if (state.hoveredGuideId !== null) {
      state.hoveredGuideId = null;
      needsRender = true;
    }
    if (state.brushCursor !== null) {
      state.brushCursor = null;
      needsRender = true;
    }
    if (needsRender) renderOverlay();
  }
});

// ── Toolbar, Menus & Controls ────────────────────────────────────
function closeAllMenus() {
  menuExport.hidden = true;
  btnExport.setAttribute('aria-expanded', 'false');
  menuOpen.hidden = true;
  btnOpenFile.setAttribute('aria-expanded', 'false');
}

function toggleMenu(btn, menu) {
  const willOpen = menu.hidden;
  closeAllMenus();
  menu.hidden = !willOpen;
  btn.setAttribute('aria-expanded', String(willOpen));
}

btnOpenFile.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMenu(btnOpenFile, menuOpen);
});

btnExport.addEventListener('click', (e) => {
  e.stopPropagation();
  toggleMenu(btnExport, menuExport);
});

document.addEventListener('click', (e) => {
  if (!e.target.closest?.('.dropdown-wrap')) {
    closeAllMenus();
  }
});

function setTool(tool) {
  if (tool !== 'pen' && state.penDraft && state.penDraft.points.length >= 1) {
    finishPenDraft({ closed: false });
  }
  state.tool = tool;
  if (tool !== 'brush') state.brushCursor = null;
  for (const btn of toolButtons) {
    btn.classList.toggle('active', btn.dataset.tool === tool);
  }
  if (tool !== 'select') {
    clearSelection();
  }
  syncStyleControlsFromSelection();
  updateOverlayClass();
  updateMeta();
  renderOverlay();
}

for (const btn of toolButtons) {
  btn.addEventListener('click', () => setTool(btn.dataset.tool));
}

function handleManualRun() {
  const code = jsEditor.getValue();
  if (state.mode === 'model') {
    const parsed = tryParseP5ToModel(code, {
      width: state.model.width,
      height: state.model.height,
    });
    if (parsed.ok) {
      state.model = parsed.model;
      pruneSelection();
      svgEditor.setValue(modelToSVG(state.model), { silent: true });
      setBadge(svgBadgeEl, 'Live', 'synced');
      updateFrameDimensions();
      syncStyleControlsFromSelection();
      updateMeta();
      setSyncStatus();
      persistState();
      renderLiveModel();
      return;
    }
  }
  runSketch(code);
}

btnRun.addEventListener('click', handleManualRun);

toggleAutoRun.addEventListener('change', () => {
  state.autoRun = toggleAutoRun.checked;
});

btnToggleSvg.addEventListener('click', () => {
  if (state.mode === 'custom') return;
  state.svgOpen = !state.svgOpen;
  svgPaneEl.hidden = !state.svgOpen;
  btnToggleSvg.setAttribute('aria-pressed', String(state.svgOpen));
  if (state.svgOpen && state.mode === 'model') {
    svgEditor.setValue(modelToSVG(state.model), { silent: true });
    setBadge(svgBadgeEl, 'Live', 'synced');
  }
});

btnGrid.addEventListener('click', () => {
  state.showGrid = !state.showGrid;
  btnGrid.setAttribute('aria-pressed', String(state.showGrid));
  renderOverlay();
});

btnSnap.addEventListener('click', () => {
  state.snapToGrid = !state.snapToGrid;
  btnSnap.setAttribute('aria-pressed', String(state.snapToGrid));
});

function syncGuidesButton() {
  btnGuides.setAttribute('aria-pressed', String(state.showGuides));
  btnGuides.title = state.showGuides
    ? 'Hide guides (hold Alt while dragging to bypass)'
    : 'Show guides (hold Alt while dragging to bypass)';
}

btnGuides.addEventListener('click', () => {
  state.showGuides = !state.showGuides;
  syncGuidesButton();
  persistState();
  renderOverlay();
});

function addUserGuide(axis) {
  const { width: w, height: h } = getDisplaySize();
  const limit = axis === 'x' ? w : h;
  let pos = roundNum(limit / 2, 0);
  const existing = state.userGuides.filter((g) => g.axis === axis).map((g) => g.pos);
  // Avoid stacking new guides directly on top of an existing guide at the same position
  const step = Math.max(20, Math.round(limit * 0.08));
  let tries = 0;
  while (existing.some((p) => Math.abs(p - pos) < 12) && tries < 12) {
    tries++;
    const delta = Math.ceil(tries / 2) * step * (tries % 2 === 1 ? -1 : 1);
    const candidate = roundNum(limit / 2 + delta, 0);
    if (candidate > 20 && candidate < limit - 20) pos = candidate;
  }
  state.showGuides = true;
  syncGuidesButton();
  state.userGuides.push({ id: createUniqueGuideId(state.userGuides), axis, pos });
  persistState();
  renderGuidesList();
  renderOverlay();
}

btnAddVGuide.addEventListener('click', () => addUserGuide('x'));
btnAddHGuide.addEventListener('click', () => addUserGuide('y'));
btnClearGuides.addEventListener('click', () => {
  state.userGuides = [];
  persistState();
  renderGuidesList();
  renderOverlay();
});

gridStepEl.addEventListener('change', () => {
  state.gridStep = Number(gridStepEl.value) || 20;
  renderOverlay();
});

function resizeCanvas(w, h) {
  const width = Math.max(50, Math.min(4000, Math.round(Number(w) || 800)));
  const height = Math.max(50, Math.min(4000, Math.round(Number(h) || 600)));
  pushHistory();
  state.model.width = width;
  state.model.height = height;
  applyModelChange({ run: true });
}

canvasWInput.addEventListener('change', () => resizeCanvas(canvasWInput.value, state.model.height));
canvasHInput.addEventListener('change', () => resizeCanvas(state.model.width, canvasHInput.value));

function switchMode(targetMode) {
  if (targetMode === 'draw' && state.mode === 'model') return;
  if (targetMode === 'generative' && state.mode === 'custom') return;

  clearSelection();
  state.penDraft = null;

  if (targetMode === 'draw') {
    // Save current generative code before switching back to Draw mode
    if (state.mode === 'custom') {
      state.generativeCode = jsEditor.getValue();
    }
    state.customCanvasSize = null;
    applyModelChange({ run: true, clearOverlay: false });
  } else {
    state.mode = 'custom';
    state.customCanvasSize = null;
    state.overlayShapes = [];
    const code = state.generativeCode || DEFAULT_GENERATIVE_CODE;
    jsEditor.setValue(code, { silent: true });
    setBadge(svgBadgeEl, 'Paused', 'custom');
    updateFrameDimensions();
    syncStyleControlsFromSelection();
    updateMeta();
    setSyncStatus();
    persistState();
    runSketch(code);
  }
}

btnModeDraw.addEventListener('click', () => switchMode('draw'));
btnModeGen.addEventListener('click', () => switchMode('generative'));

btnClear.addEventListener('click', () => {
  pushHistory();
  if (state.mode === 'custom') {
    state.overlayShapes = [];
    clearSelection();
    state.penDraft = null;
    applyActiveChange({ run: true });
    return;
  }
  state.model = createEmptyModel(state.model.width, state.model.height);
  clearSelection();
  state.penDraft = null;
  applyModelChange({ run: true });
});

// Generative mode hides the banner buttons — no listeners needed.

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

function copyTextSync(text) {
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch (_) {
    return false;
  }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch (_) {
    return copyTextSync(text);
  }
}

async function copyWithFeedback(button, text, doneLabel = 'Copied') {
  const orig = button.textContent;
  const ok = await copyText(text);
  button.textContent = ok ? doneLabel : 'Failed';
  setTimeout(() => {
    button.textContent = orig;
  }, ok && doneLabel !== 'Copied' ? 2400 : 1200);
  return ok;
}

function closeP5Modal() {
  p5ModalEl.hidden = true;
}

p5ModalCloseBtn.addEventListener('click', closeP5Modal);
p5ModalCancelBtn.addEventListener('click', closeP5Modal);
p5ModalOpenLink.addEventListener('click', () => {
  setTimeout(closeP5Modal, 0);
});
p5ModalEl.addEventListener('click', (event) => {
  if (event.target === p5ModalEl) closeP5Modal();
});

// ── Convert Drawing to Generative Art Modal ──────────────────────
let selectedGenStyle = GENERATIVE_STYLES[0].id;

function renderGenStyleButtons() {
  genStyleGridEl.innerHTML = '';
  for (const style of GENERATIVE_STYLES) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = style.id === selectedGenStyle ? 'gen-style-btn active' : 'gen-style-btn';
    btn.setAttribute('role', 'radio');
    btn.setAttribute('aria-checked', String(style.id === selectedGenStyle));
    btn.textContent = style.label;
    btn.addEventListener('click', () => {
      selectedGenStyle = style.id;
      renderGenStyleButtons();
    });
    genStyleGridEl.appendChild(btn);
  }
  const activeMeta = GENERATIVE_STYLES.find((s) => s.id === selectedGenStyle) || GENERATIVE_STYLES[0];
  genStyleDescEl.textContent = activeMeta.desc;
}

function openGenModal() {
  if (state.mode !== 'model' || state.model.shapes.length === 0) return;
  if (window.innerWidth <= 960 && state.inspectorOpen) {
    setInspectorOpen(false);
  }
  renderGenStyleButtons();
  genIntensityValEl.textContent = `${genIntensityEl.value}%`;
  genPaletteShiftValEl.textContent = `${genPaletteShiftEl.value}%`;
  genModalEl.hidden = false;
  genModalConfirmBtn.focus();
}

function closeGenModal() {
  genModalEl.hidden = true;
}

btnConvertGen.addEventListener('click', openGenModal);
genModalCloseBtn.addEventListener('click', closeGenModal);
genModalCancelBtn.addEventListener('click', closeGenModal);
genModalEl.addEventListener('click', (event) => {
  if (event.target === genModalEl) closeGenModal();
});

genIntensityEl.addEventListener('input', () => {
  genIntensityValEl.textContent = `${genIntensityEl.value}%`;
});
genPaletteShiftEl.addEventListener('input', () => {
  genPaletteShiftValEl.textContent = `${genPaletteShiftEl.value}%`;
});

genModalConfirmBtn.addEventListener('click', () => {
  if (state.model.shapes.length === 0) return;
  const code = convertModelToGenerative(state.model, {
    style: selectedGenStyle,
    intensity: Number(genIntensityEl.value),
    paletteShift: Number(genPaletteShiftEl.value),
    preserveBg: genPreserveBgEl.checked,
    animate: genAnimateEl.checked,
  });
  closeGenModal();
  state.generativeCode = code;
  state.mode = 'custom';
  state.customCanvasSize = null;
  state.overlayShapes = [];
  clearSelection();
  state.penDraft = null;
  jsEditor.setValue(code, { silent: true });
  setBadge(svgBadgeEl, 'Paused', 'custom');
  updateFrameDimensions();
  syncStyleControlsFromSelection();
  updateMeta();
  setSyncStatus();
  persistState();
  runSketch(code);
});

function getCurrentSvgMarkup() {
  return state.mode === 'custom'
    ? modelToSVG(getOverlaySvgModel())
    : state.svgOpen
    ? svgEditor.getValue()
    : modelToSVG(state.model);
}

function openHandoffModal({ title, bodyHtml, href, ctaLabel }) {
  p5ModalTitleEl.textContent = title;
  p5ModalBodyEl.innerHTML = bodyHtml;
  p5ModalOpenLink.href = href;
  p5ModalOpenLink.textContent = ctaLabel;
  p5ModalEl.hidden = false;
  p5ModalOpenLink.focus();
}

btnCopyJs.addEventListener('click', () => copyWithFeedback(btnCopyJs, jsEditor.getValue()));
btnOpenP5.addEventListener('click', async () => {
  const ok = await copyText(jsEditor.getValue());
  openHandoffModal({
    title: ok ? 'Code copied' : 'Opening p5.js Editor',
    bodyHtml: ok
      ? "<code>sketch.js</code> is copied to your clipboard. Click below and we'll open <code>editor.p5js.org</code>. Just paste it in to run or save."
      : "Clipboard access was blocked. Copy <code>sketch.js</code> using the Copy button, then click below and we'll open <code>editor.p5js.org</code>.",
    href: 'https://editor.p5js.org/',
    ctaLabel: 'Continue to p5.js ↗',
  });
});
btnCopySvg.addEventListener('click', () => copyWithFeedback(btnCopySvg, getCurrentSvgMarkup()));
btnOpenSvgViewer.addEventListener('click', async () => {
  const ok = await copyText(getCurrentSvgMarkup());
  openHandoffModal({
    title: ok ? 'SVG copied' : 'Opening SVG Viewer',
    bodyHtml: ok
      ? "<code>sketch.svg</code> is copied to your clipboard. Click below and we'll open <code>svgviewer.dev</code>. Just paste it in to preview, optimize, or export."
      : "Clipboard access was blocked. Copy <code>sketch.svg</code> using the Copy button, then click below and we'll open <code>svgviewer.dev</code>.",
    href: 'https://www.svgviewer.dev/',
    ctaLabel: 'Continue to SVG Viewer ↗',
  });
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
  closeAllMenus();
  downloadFile('sketch.js', jsEditor.getValue(), 'application/javascript;charset=utf-8');
});

btnExportSvg.addEventListener('click', () => {
  if (state.mode === 'custom') return;
  closeAllMenus();
  const svgContent = state.svgOpen ? svgEditor.getValue() : modelToSVG(state.model);
  downloadFile('sketch.svg', svgContent, 'image/svg+xml;charset=utf-8');
});

btnExportPng.addEventListener('click', async () => {
  closeAllMenus();
  try {
    const dataUrl = await runner.exportPng();
    const a = document.createElement('a');
    a.href = dataUrl;
    a.download = 'sketch.png';
    document.body.appendChild(a);
    a.click();
    a.remove();
  } catch (err) {
    appendConsole('error', err?.message || 'Could not export PNG.');
  }
});

// ── File Open, Import & Drag-and-Drop (.svg / .js) ───────────────
let toastTimer = null;
let pendingFileMerge = false;
let dragDepth = 0;

function showToast(message, variant = 'synced', durationMs = 3600) {
  if (!appToastEl || !appToastTextEl) return;
  appToastTextEl.textContent = message;
  appToastEl.classList.remove('is-custom', 'is-error');
  if (variant === 'custom') appToastEl.classList.add('is-custom');
  else if (variant === 'error') appToastEl.classList.add('is-error');
  appToastEl.hidden = false;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    appToastEl.hidden = true;
    toastTimer = null;
  }, durationMs);
}

function supportsSavePicker() {
  return typeof window.showSaveFilePicker === 'function';
}

function supportsOpenPicker() {
  return typeof window.showOpenFilePicker === 'function';
}

function inferFileKind(name) {
  const lower = String(name || '').toLowerCase();
  if (lower.endsWith('.js') || lower.endsWith('.mjs') || lower.endsWith('.p5')) return 'js';
  return 'svg';
}

function getFileContentForKind(kind) {
  if (kind === 'js') {
    return typeof jsEditor !== 'undefined' ? jsEditor.getValue() : '';
  }
  if (state.svgOpen && typeof svgEditor !== 'undefined') {
    return svgEditor.getValue();
  }
  return modelToSVG(state.model);
}

function emptyFileLink() {
  return { handle: null, name: null, kind: null, savedContent: null };
}

function activeFileLink() {
  return state.fileLinks[state.mode === 'custom' ? 'custom' : 'model'];
}

function deriveGenFilename(drawName) {
  if (!drawName) return 'sketch.js';
  const base = String(drawName).replace(/\.(svg|js|mjs|p5)$/i, '').trim() || 'sketch';
  return base.endsWith('-gen') ? `${base}.js` : `${base}-gen.js`;
}

function isFileDirty() {
  const fl = activeFileLink();
  if (!fl || !fl.handle || fl.savedContent === null) return false;
  return getFileContentForKind(fl.kind) !== fl.savedContent;
}

function syncSaveUI() {
  if (!btnSave || !saveDirtyDotEl) return;
  const fl = activeFileLink();
  const drawLink = state.fileLinks.model;
  const dirty = isFileDirty();
  saveDirtyDotEl.hidden = !dirty;
  btnSave.classList.toggle('is-dirty', dirty);
  if (fl && fl.handle && fl.name) {
    if (dirty) {
      btnSave.title = `Save changes to ${fl.name} (Ctrl/Cmd+S)`;
    } else {
      btnSave.title = `Saved to ${fl.name} (Ctrl/Cmd+S)`;
    }
  } else if (state.mode === 'custom' && drawLink?.name) {
    btnSave.title = `Save generative sketch as ${deriveGenFilename(drawLink.name)} (${drawLink.name} stays safe in Draw mode)`;
  } else {
    btnSave.title = supportsSavePicker()
      ? 'Save to PC and update on future saves (Ctrl/Cmd+S)'
      : 'Download file (Ctrl/Cmd+S)';
  }
}

async function ensureWritePermission(handle) {
  if (!handle || typeof handle.queryPermission !== 'function') return true;
  const opts = { mode: 'readwrite' };
  if ((await handle.queryPermission(opts)) === 'granted') return true;
  if (typeof handle.requestPermission === 'function') {
    return (await handle.requestPermission(opts)) === 'granted';
  }
  return false;
}

async function writeHandleContent(handle, content) {
  const writable = await handle.createWritable();
  await writable.write(content);
  await writable.close();
}

function clearFileLink(modeKey = state.mode === 'custom' ? 'custom' : 'model') {
  state.fileLinks[modeKey] = emptyFileLink();
}

async function saveToPc({ saveAs = false } = {}) {
  const modeKey = state.mode === 'custom' ? 'custom' : 'model';
  const fl = state.fileLinks[modeKey];
  const drawLink = state.fileLinks.model;
  const canOverwrite = !saveAs && Boolean(fl.handle);

  if (canOverwrite) {
    try {
      const allowed = await ensureWritePermission(fl.handle);
      if (!allowed) {
        showToast(`Permission denied to update ${fl.name}. Use Save as... to pick a file.`, 'error', 5000);
        return;
      }
      const content = getFileContentForKind(fl.kind);
      await writeHandleContent(fl.handle, content);
      fl.savedContent = content;
      updateMeta();
      showToast(`Saved ${fl.name}`);
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
      showToast(`Could not update ${fl.name}. Use Save as... to choose a new location.`, 'error', 5000);
      return;
    }
  }

  const defaultKind = modeKey === 'custom' ? 'js' : 'svg';
  const suggestedName = fl.name
    ? fl.name
    : modeKey === 'custom' && drawLink?.name
    ? deriveGenFilename(drawLink.name)
    : defaultKind === 'js'
    ? 'sketch.js'
    : 'sketch.svg';

  if (modeKey === 'custom' && !fl.handle && drawLink?.name) {
    showToast(
      `${drawLink.name} stays safe in Draw mode. Saving generative code as ${suggestedName}.`,
      'custom',
      4800
    );
  }

  if (supportsSavePicker()) {
    const svgType = {
      description: 'SVG Vector Image',
      accept: { 'image/svg+xml': ['.svg'] },
    };
    const jsType = {
      description: 'p5.js Sketch',
      accept: { 'text/javascript': ['.js'] },
    };
    const types = defaultKind === 'js' ? [jsType] : [svgType, jsType];

    try {
      const handle = await window.showSaveFilePicker({ suggestedName, types });
      const kind = modeKey === 'custom' ? 'js' : inferFileKind(handle.name);
      const content = getFileContentForKind(kind);
      await writeHandleContent(handle, content);
      state.fileLinks[modeKey] = {
        handle,
        name: handle.name,
        kind,
        savedContent: content,
      };
      updateMeta();
      const extra =
        modeKey === 'custom' && drawLink?.name
          ? ` ${drawLink.name} stays linked in Draw mode.`
          : ' Future saves update this file.';
      showToast(`Saved ${handle.name}.${extra}`);
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
      showToast(`Could not save file: ${err?.message || 'Save failed.'}`, 'error', 5000);
      return;
    }
  }

  const mime =
    defaultKind === 'js' ? 'application/javascript;charset=utf-8' : 'image/svg+xml;charset=utf-8';
  downloadFile(suggestedName, getFileContentForKind(defaultKind), mime);
  const msg =
    modeKey === 'custom' && drawLink?.name
      ? `Downloaded ${suggestedName} (${drawLink.name} stays safe in Draw mode).`
      : `Downloaded ${suggestedName} (direct overwrite requires Chrome, Edge, or Brave).`;
  showToast(msg, modeKey === 'custom' && drawLink?.name ? 'custom' : 'synced', 4500);
}

async function openFilePicker({ merge = false } = {}) {
  closeAllMenus();
  if (!merge && supportsOpenPicker()) {
    try {
      const [handle] = await window.showOpenFilePicker({
        multiple: false,
        types: [
          {
            description: 'SVG or p5.js files',
            accept: {
              'image/svg+xml': ['.svg'],
              'text/javascript': ['.js', '.mjs', '.p5'],
            },
          },
        ],
      });
      if (!handle) return;
      const file = await handle.getFile();
      await handleUploadedFile(file, { merge: false, fileHandle: handle });
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
    }
  }
  pendingFileMerge = Boolean(merge);
  fileOpenInput.value = '';
  fileOpenInput.click();
}

function openGenerativeCode(code, label) {
  state.generativeCode = code;
  state.mode = 'custom';
  state.customCanvasSize = null;
  state.overlayShapes = [];
  clearSelection();
  state.penDraft = null;
  jsEditor.setValue(code, { silent: true });
  setBadge(svgBadgeEl, 'Paused', 'custom');
  updateFrameDimensions();
  syncStyleControlsFromSelection();
  updateMeta();
  setSyncStatus();
  persistState();
  runSketch(code);
  showToast(`Generative JS detected (${label}). Opened in Generative mode.`, 'custom', 5000);
}

function applyImportedModel(imported, filename, sourceKind, merge) {
  const incomingShapes = imported.shapes || [];
  if (merge) {
    if (incomingShapes.length === 0) {
      showToast(`No shapes found in ${filename}.`, 'error');
      return;
    }
    ensureUniqueShapeIds(state.model.shapes, incomingShapes);
    pushHistory();
    state.model.shapes.push(...incomingShapes);
    state.vertexEditMode = false;
    state.penDraft = null;
    setSelection(incomingShapes.map((s) => s.id));
    applyModelChange({ run: true });
    showToast(`Added ${incomingShapes.length} ${incomingShapes.length === 1 ? 'shape' : 'shapes'} from ${filename}.`);
    return;
  }

  ensureUniqueShapeIds(incomingShapes);
  pushHistory();
  state.model = imported;
  state.vertexEditMode = false;
  state.penDraft = null;
  clearSelection();
  applyModelChange({ run: true });
  const converted = sourceKind === 'svg' ? 'sketch.js' : 'sketch.svg';
  showToast(`Opened ${filename} and synced ${converted}.`);
}

async function handleUploadedFile(file, { merge = false, fileHandle = null } = {}) {
  if (!file) return;
  const name = file.name || 'file';
  const lower = name.toLowerCase();
  const isSvgExt = lower.endsWith('.svg') || file.type === 'image/svg+xml';
  const isJsExt =
    lower.endsWith('.js') ||
    lower.endsWith('.mjs') ||
    lower.endsWith('.p5') ||
    file.type.includes('javascript');

  let text = '';
  try {
    text = await file.text();
  } catch (_) {
    showToast(`Could not read ${name}.`, 'error');
    return;
  }

  const trimmed = text.trimStart();
  const looksSvg = isSvgExt || (!isJsExt && (trimmed.startsWith('<svg') || trimmed.startsWith('<?xml')));
  const looksJs = isJsExt || (!looksSvg && /(^|\s)(function\s+(setup|draw)|createCanvas|const\s|let\s)/.test(text));

  if (!looksSvg && !looksJs) {
    showToast(`Unsupported file type (${name}). Upload an .svg or .js file.`, 'error', 4200);
    return;
  }

  if (looksSvg) {
    const parsed = svgToModel(text, {
      width: state.model.width,
      height: state.model.height,
    });
    if (!parsed.ok) {
      showToast(`Could not open ${name}: ${parsed.error || 'Invalid SVG.'}`, 'error', 5000);
      return;
    }
    applyImportedModel(parsed.model, name, 'svg', merge);
    if (!merge) {
      if (fileHandle) {
        state.fileLinks.model = {
          handle: fileHandle,
          name,
          kind: 'svg',
          savedContent: getFileContentForKind('svg'),
        };
      } else {
        clearFileLink('model');
      }
      updateMeta();
    }
    return;
  }

  // .js file: auto-detect declarative Draw5 shapes vs generative p5.js code
  const parsed = tryParseP5ToModel(text, {
    width: state.model.width,
    height: state.model.height,
  });
  if (parsed.ok) {
    applyImportedModel(parsed.model, name, 'js', merge);
    if (!merge) {
      if (fileHandle) {
        state.fileLinks.model = {
          handle: fileHandle,
          name,
          kind: 'js',
          savedContent: getFileContentForKind('js'),
        };
      } else {
        clearFileLink('model');
      }
      updateMeta();
    }
    return;
  }

  if (merge) {
    showToast(`Generative JS detected (${name}). Use Open file to run it in Generative mode.`, 'custom', 5000);
    return;
  }
  openGenerativeCode(text, name);
  if (fileHandle) {
    state.fileLinks.custom = {
      handle: fileHandle,
      name,
      kind: 'js',
      savedContent: text,
    };
  } else {
    clearFileLink('custom');
  }
  updateMeta();
}

btnSave.addEventListener('click', () => saveToPc({ saveAs: false }));
btnSaveAs.addEventListener('click', () => {
  closeAllMenus();
  saveToPc({ saveAs: true });
});

btnOpenReplace.addEventListener('click', () => openFilePicker({ merge: false }));
btnOpenMerge.addEventListener('click', () => openFilePicker({ merge: true }));

fileOpenInput.addEventListener('change', () => {
  const file = fileOpenInput.files?.[0];
  const merge = pendingFileMerge;
  pendingFileMerge = false;
  if (file) handleUploadedFile(file, { merge });
});

function eventHasFiles(event) {
  const types = event.dataTransfer?.types;
  return Boolean(types && Array.from(types).includes('Files'));
}

window.addEventListener('dragenter', (event) => {
  if (!eventHasFiles(event)) return;
  event.preventDefault();
  dragDepth += 1;
  dropOverlayEl.hidden = false;
});

window.addEventListener('dragover', (event) => {
  if (!eventHasFiles(event)) return;
  event.preventDefault();
  event.dataTransfer.dropEffect = 'copy';
});

window.addEventListener('dragleave', (event) => {
  if (!eventHasFiles(event)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropOverlayEl.hidden = true;
});

window.addEventListener('drop', async (event) => {
  if (!eventHasFiles(event)) return;
  event.preventDefault();
  dragDepth = 0;
  dropOverlayEl.hidden = true;
  const item = event.dataTransfer?.items?.[0];
  const file = event.dataTransfer?.files?.[0];
  let fileHandle = null;
  if (item && typeof item.getAsFileSystemHandle === 'function') {
    try {
      const h = await item.getAsFileSystemHandle();
      if (h && h.kind === 'file') fileHandle = h;
    } catch (_) {}
  }
  if (file) handleUploadedFile(file, { merge: false, fileHandle });
});

btnClearConsole.addEventListener('click', clearConsole);

// Quick style bar & Inspector mutations
function mutateSelectedStyle(updater, recordUndo = true) {
  const selected = getSelectedShapes();
  if (selected.length === 0) return;
  if (recordUndo) pushHistory();
  for (const s of selected) updater(s);
  applyActiveChange({ run: true, previewShape: selected.length === 1 ? selected[0] : null });
}

fillEnabledEl.addEventListener('change', () => {
  state.style.fillEnabled = fillEnabledEl.checked;
  fillColorEl.disabled = !fillEnabledEl.checked;
  fillHexEl.disabled = !fillEnabledEl.checked;
  mutateSelectedStyle((s) => {
    if (s.type !== 'line') s.fill = fillEnabledEl.checked ? hexToRgb(fillColorEl.value) : null;
  });
});

fillColorEl.addEventListener('input', () => {
  state.style.fillHex = fillColorEl.value;
  if (document.activeElement !== fillHexEl) fillHexEl.value = fillColorEl.value;
  if (!fillEnabledEl.checked) return;
  mutateSelectedStyle((s) => {
    if (s.type !== 'line') {
      const alpha = s.fill ? getColorAlphaPercent(s.fill) : 100;
      s.fill = withColorAlphaPercent(hexToRgb(fillColorEl.value), alpha);
    }
  }, false);
});

strokeEnabledEl.addEventListener('change', () => {
  state.style.strokeEnabled = strokeEnabledEl.checked;
  strokeColorEl.disabled = !strokeEnabledEl.checked;
  strokeHexEl.disabled = !strokeEnabledEl.checked;
  mutateSelectedStyle((s) => {
    s.stroke = strokeEnabledEl.checked ? hexToRgb(strokeColorEl.value) : null;
  });
});

strokeColorEl.addEventListener('input', () => {
  state.style.strokeHex = strokeColorEl.value;
  if (document.activeElement !== strokeHexEl) strokeHexEl.value = strokeColorEl.value;
  if (!strokeEnabledEl.checked) return;
  mutateSelectedStyle((s) => {
    const alpha = s.stroke ? getColorAlphaPercent(s.stroke) : 100;
    s.stroke = withColorAlphaPercent(hexToRgb(strokeColorEl.value), alpha);
  }, false);
});

function openShortcutsModal() {
  closeAllMenus();
  shortcutsModalEl.hidden = false;
  shortcutsModalDoneBtn.focus();
}

function closeShortcutsModal() {
  shortcutsModalEl.hidden = true;
}

btnShortcuts.addEventListener('click', openShortcutsModal);
shortcutsModalCloseBtn.addEventListener('click', closeShortcutsModal);
shortcutsModalDoneBtn.addEventListener('click', closeShortcutsModal);
shortcutsModalEl.addEventListener('click', (event) => {
  if (event.target === shortcutsModalEl) closeShortcutsModal();
});

// ── Color Range Palette Generator ────────────────────────────────
const PALETTE_KEY = 'draw5:palette';

function clampByte(n, fallback = 0) {
  const num = Math.round(Number(n));
  if (!Number.isFinite(num)) return fallback;
  return Math.max(0, Math.min(255, num));
}

function loadPaletteSettings() {
  const defaults = {
    mode: 'shared', // 'shared' | 'rgb'
    count: 8,
    min: 155,
    max: 255,
    rMin: 155,
    rMax: 255,
    gMin: 155,
    gMax: 255,
    bMin: 155,
    bMax: 255,
  };
  try {
    const raw = localStorage.getItem(PALETTE_KEY);
    if (!raw) return defaults;
    const p = JSON.parse(raw);
    return {
      mode: p?.mode === 'rgb' ? 'rgb' : 'shared',
      count: Math.max(1, Math.min(32, Math.round(Number(p?.count) || 8))),
      min: clampByte(p?.min, 155),
      max: clampByte(p?.max, 255),
      rMin: clampByte(p?.rMin, 155),
      rMax: clampByte(p?.rMax, 255),
      gMin: clampByte(p?.gMin, 155),
      gMax: clampByte(p?.gMax, 255),
      bMin: clampByte(p?.bMin, 155),
      bMax: clampByte(p?.bMax, 255),
    };
  } catch (_) {
    return defaults;
  }
}

const paletteState = {
  ...loadPaletteSettings(),
  swatches: [],
};

function persistPaletteSettings() {
  try {
    localStorage.setItem(
      PALETTE_KEY,
      JSON.stringify({
        mode: paletteState.mode,
        count: paletteState.count,
        min: paletteState.min,
        max: paletteState.max,
        rMin: paletteState.rMin,
        rMax: paletteState.rMax,
        gMin: paletteState.gMin,
        gMax: paletteState.gMax,
        bMin: paletteState.bMin,
        bMax: paletteState.bMax,
      })
    );
  } catch (_) {}
}

function getEffectivePaletteRanges() {
  if (paletteState.mode === 'rgb') {
    return {
      r: [Math.min(paletteState.rMin, paletteState.rMax), Math.max(paletteState.rMin, paletteState.rMax)],
      g: [Math.min(paletteState.gMin, paletteState.gMax), Math.max(paletteState.gMin, paletteState.gMax)],
      b: [Math.min(paletteState.bMin, paletteState.bMax), Math.max(paletteState.bMin, paletteState.bMax)],
    };
  }
  const lo = Math.min(paletteState.min, paletteState.max);
  const hi = Math.max(paletteState.min, paletteState.max);
  return { r: [lo, hi], g: [lo, hi], b: [lo, hi] };
}

function randomIntInclusive(lo, hi) {
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

function getPaletteExpression() {
  const ranges = getEffectivePaletteRanges();
  return `color(random(${ranges.r[0]}, ${ranges.r[1]}), random(${ranges.g[0]}, ${ranges.g[1]}), random(${ranges.b[0]}, ${ranges.b[1]}));`;
}

function getPaletteP5Snippet() {
  const ranges = getEffectivePaletteRanges();
  const hexes = paletteState.swatches.map((rgb) => `"${rgbToHex(rgb)}"`).join(', ');
  if (paletteState.mode === 'shared') {
    return [
      `const MIN_COLOR = ${ranges.r[0]};`,
      `const MAX_COLOR = ${ranges.r[1]};`,
      `const palette = [${hexes}];`,
      ``,
      `function pickColor() {`,
      `  return color(`,
      `    random(MIN_COLOR, MAX_COLOR),`,
      `    random(MIN_COLOR, MAX_COLOR),`,
      `    random(MIN_COLOR, MAX_COLOR)`,
      `  );`,
      `}`,
    ].join('\n');
  }
  return [
    `const R_MIN = ${ranges.r[0]}, R_MAX = ${ranges.r[1]};`,
    `const G_MIN = ${ranges.g[0]}, G_MAX = ${ranges.g[1]};`,
    `const B_MIN = ${ranges.b[0]}, B_MAX = ${ranges.b[1]};`,
    `const palette = [${hexes}];`,
    ``,
    `function pickColor() {`,
    `  return color(`,
    `    random(R_MIN, R_MAX),`,
    `    random(G_MIN, G_MAX),`,
    `    random(B_MIN, B_MAX)`,
    `  );`,
    `}`,
  ].join('\n');
}

function syncPaletteInputs() {
  const isShared = paletteState.mode === 'shared';
  palModeSharedBtn.classList.toggle('active', isShared);
  palModeSharedBtn.setAttribute('aria-pressed', String(isShared));
  palModeRgbBtn.classList.toggle('active', !isShared);
  palModeRgbBtn.setAttribute('aria-pressed', String(!isShared));
  palSharedInputsEl.hidden = !isShared;
  palRgbInputsEl.hidden = isShared;
  palCountInput.value = String(paletteState.count);
  palMinInput.value = String(paletteState.min);
  palMaxInput.value = String(paletteState.max);
  palRMinInput.value = String(paletteState.rMin);
  palRMaxInput.value = String(paletteState.rMax);
  palGMinInput.value = String(paletteState.gMin);
  palGMaxInput.value = String(paletteState.gMax);
  palBMinInput.value = String(paletteState.bMin);
  palBMaxInput.value = String(paletteState.bMax);
  palExprEl.textContent = getPaletteExpression();
  palCopyHexBtn.textContent = paletteState.count === 1 ? 'Copy hex' : 'Copy hexes';
}

function renderPaletteSwatches() {
  palSwatchesEl.innerHTML = '';
  const canFill = state.mode === 'model';
  for (const rgb of paletteState.swatches) {
    const hex = rgbToHex(rgb);
    const card = document.createElement('div');
    card.className = 'palette-swatch-card';
    card.setAttribute('role', 'listitem');

    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'palette-swatch-chip';
    chip.style.background = hex;
    chip.title = `Copy ${hex}`;
    chip.setAttribute('aria-label', `Copy color ${hex}`);

    const meta = document.createElement('div');
    meta.className = 'palette-swatch-meta';

    const top = document.createElement('div');
    top.className = 'palette-swatch-top';

    const hexBtn = document.createElement('button');
    hexBtn.type = 'button';
    hexBtn.className = 'palette-hex-btn';
    hexBtn.textContent = hex;
    hexBtn.title = `Copy ${hex}`;

    const copyOne = async () => {
      const ok = await copyText(hex);
      showToast(ok ? `Copied ${hex}` : `Could not copy ${hex}`, ok ? 'synced' : 'error', 2400);
    };
    chip.addEventListener('click', copyOne);
    hexBtn.addEventListener('click', copyOne);

    top.appendChild(hexBtn);

    const sub = document.createElement('span');
    sub.className = 'palette-rgb-sub';
    sub.textContent = `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;

    meta.append(top, sub);
    if (canFill) {
      const actions = document.createElement('div');
      actions.className = 'palette-swatch-actions';

      const fillBtn = document.createElement('button');
      fillBtn.type = 'button';
      fillBtn.className = 'palette-fill-btn';
      fillBtn.textContent = 'Fill';
      fillBtn.title = `Set active Fill color to ${hex}`;
      fillBtn.addEventListener('click', () => {
        state.style.fillEnabled = true;
        state.style.fillHex = hex;
        fillEnabledEl.checked = true;
        fillColorEl.value = hex;
        fillColorEl.disabled = false;
        fillHexEl.value = hex;
        fillHexEl.disabled = false;
        mutateSelectedStyle((s) => {
          if (s.type !== 'line') {
            const alpha = s.fill ? getColorAlphaPercent(s.fill) : 100;
            s.fill = withColorAlphaPercent(hexToRgb(hex), alpha);
          }
        });
        showToast(`Fill set to ${hex}`, 'synced', 2200);
      });

      const strokeBtn = document.createElement('button');
      strokeBtn.type = 'button';
      strokeBtn.className = 'palette-fill-btn';
      strokeBtn.textContent = 'Stroke';
      strokeBtn.title = `Set active Stroke color to ${hex}`;
      strokeBtn.addEventListener('click', () => {
        state.style.strokeEnabled = true;
        state.style.strokeHex = hex;
        strokeEnabledEl.checked = true;
        strokeColorEl.value = hex;
        strokeColorEl.disabled = false;
        strokeHexEl.value = hex;
        strokeHexEl.disabled = false;
        mutateSelectedStyle((s) => {
          const alpha = s.stroke ? getColorAlphaPercent(s.stroke) : 100;
          s.stroke = withColorAlphaPercent(hexToRgb(hex), alpha);
        });
        showToast(`Stroke set to ${hex}`, 'synced', 2200);
      });

      actions.append(fillBtn, strokeBtn);
      meta.appendChild(actions);
    }
    card.append(chip, meta);
    palSwatchesEl.appendChild(card);
  }
}

function rollPalette() {
  const ranges = getEffectivePaletteRanges();
  const next = [];
  for (let i = 0; i < paletteState.count; i++) {
    next.push([
      randomIntInclusive(ranges.r[0], ranges.r[1]),
      randomIntInclusive(ranges.g[0], ranges.g[1]),
      randomIntInclusive(ranges.b[0], ranges.b[1]),
    ]);
  }
  paletteState.swatches = next;
  palExprEl.textContent = getPaletteExpression();
  renderPaletteSwatches();
}

function openPaletteModal() {
  closeAllMenus();
  syncPaletteInputs();
  if (paletteState.swatches.length !== paletteState.count) {
    rollPalette();
  } else {
    renderPaletteSwatches();
  }
  paletteModalEl.hidden = false;
  palRollBtn.focus();
}

function closePaletteModal() {
  paletteModalEl.hidden = true;
}

if (btnPalette) {
  btnPalette.addEventListener('click', openPaletteModal);
  paletteModalCloseBtn.addEventListener('click', closePaletteModal);
  paletteModalDoneBtn.addEventListener('click', closePaletteModal);
  paletteModalEl.addEventListener('click', (event) => {
    if (event.target === paletteModalEl) closePaletteModal();
  });

  palModeSharedBtn.addEventListener('click', () => {
    if (paletteState.mode === 'shared') return;
    paletteState.mode = 'shared';
    persistPaletteSettings();
    syncPaletteInputs();
    rollPalette();
  });

  palModeRgbBtn.addEventListener('click', () => {
    if (paletteState.mode === 'rgb') return;
    paletteState.rMin = paletteState.min;
    paletteState.rMax = paletteState.max;
    paletteState.gMin = paletteState.min;
    paletteState.gMax = paletteState.max;
    paletteState.bMin = paletteState.min;
    paletteState.bMax = paletteState.max;
    paletteState.mode = 'rgb';
    persistPaletteSettings();
    syncPaletteInputs();
    rollPalette();
  });

  const bindRangeInput = (el, key) => {
    const apply = (commit) => {
      const val = clampByte(el.value, paletteState[key]);
      paletteState[key] = val;
      if (commit) el.value = String(val);
      persistPaletteSettings();
      palExprEl.textContent = getPaletteExpression();
      rollPalette();
    };
    el.addEventListener('input', () => apply(false));
    el.addEventListener('change', () => apply(true));
  };

  bindRangeInput(palMinInput, 'min');
  bindRangeInput(palMaxInput, 'max');
  bindRangeInput(palRMinInput, 'rMin');
  bindRangeInput(palRMaxInput, 'rMax');
  bindRangeInput(palGMinInput, 'gMin');
  bindRangeInput(palGMaxInput, 'gMax');
  bindRangeInput(palBMinInput, 'bMin');
  bindRangeInput(palBMaxInput, 'bMax');

  const applyCount = (commit) => {
    const raw = Math.round(Number(palCountInput.value));
    if (!Number.isFinite(raw)) return;
    paletteState.count = Math.max(1, Math.min(32, raw));
    if (commit) palCountInput.value = String(paletteState.count);
    palCopyHexBtn.textContent = paletteState.count === 1 ? 'Copy hex' : 'Copy hexes';
    persistPaletteSettings();
    rollPalette();
  };
  palCountInput.addEventListener('input', () => applyCount(false));
  palCountInput.addEventListener('change', () => applyCount(true));

  for (const presetBtn of palPresetBtns) {
    presetBtn.addEventListener('click', () => {
      paletteState.mode = 'shared';
      paletteState.min = clampByte(presetBtn.dataset.min, 155);
      paletteState.max = clampByte(presetBtn.dataset.max, 255);
      persistPaletteSettings();
      syncPaletteInputs();
      rollPalette();
    });
  }

  palRollBtn.addEventListener('click', rollPalette);
  palCopyExprBtn.addEventListener('click', () => copyWithFeedback(palCopyExprBtn, getPaletteExpression()));
  palCopyHexBtn.addEventListener('click', async () => {
    const text = paletteState.swatches.map((rgb) => rgbToHex(rgb)).join(', ');
    const ok = await copyText(text);
    const label = paletteState.swatches.length === 1 ? `Copied ${text}` : `Copied ${paletteState.swatches.length} hex codes`;
    showToast(ok ? label : 'Clipboard access blocked', ok ? 'synced' : 'error', 2600);
  });
  palCopyP5Btn.addEventListener('click', async () => {
    const ok = await copyText(getPaletteP5Snippet());
    showToast(ok ? 'Copied p5.js palette snippet' : 'Clipboard access blocked', ok ? 'synced' : 'error', 2600);
  });
}

strokeWeightEl.addEventListener('input', () => {
  const weight = Number(strokeWeightEl.value) || 1;
  if (state.tool === 'brush' && state.selectedIds.length === 0) {
    state.style.brushSize = Math.max(4, Math.min(64, weight));
    strokeWeightValEl.textContent = String(state.style.brushSize);
    renderOverlay();
    return;
  }
  state.style.strokeWeight = weight;
  strokeWeightValEl.textContent = String(weight);
  mutateSelectedStyle((s) => {
    s.strokeWeight = weight;
  }, false);
});

if (polygonSidesInput) {
  const syncSides = () => {
    const num = Number(polygonSidesInput.value);
    if (!Number.isFinite(num)) return;
    state.polygonSides = Math.max(3, Math.min(12, Math.round(num)));
    polygonSidesInput.value = String(state.polygonSides);
  };
  polygonSidesInput.addEventListener('input', syncSides);
  polygonSidesInput.addEventListener('change', syncSides);
}

if (starPointsInput) {
  const syncStarPoints = () => {
    const num = Number(starPointsInput.value);
    if (!Number.isFinite(num)) return;
    state.starPoints = Math.max(3, Math.min(20, Math.round(num)));
    starPointsInput.value = String(state.starPoints);
  };
  starPointsInput.addEventListener('input', syncStarPoints);
  starPointsInput.addEventListener('change', syncStarPoints);
}

if (starInnerInput) {
  const syncStarInner = () => {
    const num = Number(starInnerInput.value);
    if (!Number.isFinite(num)) return;
    state.starInner = Math.max(10, Math.min(90, Math.round(num)));
    starInnerInput.value = String(state.starInner);
  };
  starInnerInput.addEventListener('input', syncStarInner);
  starInnerInput.addEventListener('change', syncStarInner);
}

function parseStrictHex(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^#/, '');
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(cleaned)) return null;
  return hexToRgb(cleaned);
}

function bindHexInput(hexEl, colorEl, onApplyRgb) {
  let pushedUndo = false;
  hexEl.addEventListener('focus', () => {
    pushedUndo = false;
    hexEl.select();
  });
  hexEl.addEventListener('input', () => {
    const rgb = parseStrictHex(hexEl.value);
    if (!rgb) return;
    colorEl.value = rgbToHex(rgb);
    onApplyRgb(rgb, !pushedUndo);
    pushedUndo = true;
  });
  hexEl.addEventListener('change', () => {
    const rgb = parseStrictHex(hexEl.value);
    if (!rgb) {
      hexEl.value = colorEl.value;
      return;
    }
    const norm = rgbToHex(rgb);
    colorEl.value = norm;
    hexEl.value = norm;
    if (!pushedUndo) {
      onApplyRgb(rgb, true);
      pushedUndo = true;
    }
  });
  hexEl.addEventListener('blur', () => {
    if (!parseStrictHex(hexEl.value)) {
      hexEl.value = colorEl.value;
    }
  });
}

bgColorEl.addEventListener('input', () => {
  if (state.mode !== 'model') return;
  const rgb = hexToRgb(bgColorEl.value);
  if (!rgb) return;
  state.model.background = rgb;
  applyModelChange({ run: true });
});

bindHexInput(bgHexEl, bgColorEl, (rgb, recordUndo) => {
  if (state.mode !== 'model') return;
  if (recordUndo) pushHistory();
  state.model.background = rgb;
  applyModelChange({ run: true });
});

bindHexInput(fillHexEl, fillColorEl, (rgb, recordUndo) => {
  const hex = rgbToHex(rgb);
  state.style.fillHex = hex;
  if (!fillEnabledEl.checked) return;
  mutateSelectedStyle((s) => {
    if (s.type !== 'line') {
      const alpha = s.fill ? getColorAlphaPercent(s.fill) : 100;
      s.fill = withColorAlphaPercent(rgb, alpha);
    }
  }, recordUndo);
});

bindHexInput(strokeHexEl, strokeColorEl, (rgb, recordUndo) => {
  const hex = rgbToHex(rgb);
  state.style.strokeHex = hex;
  if (!strokeEnabledEl.checked) return;
  mutateSelectedStyle((s) => {
    const alpha = s.stroke ? getColorAlphaPercent(s.stroke) : 100;
    s.stroke = withColorAlphaPercent(rgb, alpha);
  }, recordUndo);
});

// Inspector controls
btnDeselect.addEventListener('click', () => {
  clearSelection();
  syncStyleControlsFromSelection();
  updateMeta();
  renderOverlay();
});

shapeClosedEl.addEventListener('change', () => {
  mutateSelectedStyle((s) => {
    if (s.type === 'path') s.closed = shapeClosedEl.checked;
  });
});

btnEditVertices.addEventListener('click', () => {
  const shape = getSelectedShape();
  if (!shape || shape.type !== 'path') return;
  state.vertexEditMode = !state.vertexEditMode;
  syncInspector();
  updateMeta();
  renderOverlay();
});

function transformSelected(fn) {
  const selected = getSelectedShapes();
  if (selected.length === 0) return;
  const pivot = getTransformPivot(selected);
  pushHistory();
  const shapes = getActiveShapes();
  const idSet = new Set(state.selectedIds);
  let lastUpdated = null;
  for (let i = 0; i < shapes.length; i++) {
    if (idSet.has(shapes[i].id)) {
      shapes[i] = fn(shapes[i], pivot);
      lastUpdated = shapes[i];
    }
  }
  applyActiveChange({ run: true, previewShape: selected.length === 1 ? lastUpdated : null });
}

for (const dot of refAnchorDots) {
  dot.addEventListener('click', () => {
    const ax = Number(dot.dataset.ax);
    const ay = Number(dot.dataset.ay);
    if (!Number.isFinite(ax) || !Number.isFinite(ay)) return;
    state.refAnchor = { x: ax, y: ay };
    syncRefAnchorUI();
    renderOverlay();
  });
}

if (btnLockAspect) {
  btnLockAspect.addEventListener('click', () => {
    state.lockAspect = !state.lockAspect;
    syncRefAnchorUI();
  });
}

inspRotationInput.addEventListener('change', () => {
  const val = Number(inspRotationInput.value);
  if (!Number.isFinite(val)) return;
  const selected = getSelectedShapes();
  const curRot = getSelectionRotation(selected);
  if (curRot !== null) {
    transformSelected((s, pivot) => rotateShape(s, val - curRot, pivot.x, pivot.y));
  } else {
    transformSelected((s, pivot) => rotateShape(s, val, pivot.x, pivot.y));
  }
});

inspScaleInput.addEventListener('change', () => {
  const pct = Number(inspScaleInput.value);
  if (!Number.isFinite(pct) || pct <= 0) {
    inspScaleInput.value = '100';
    return;
  }
  const factor = Math.max(0.05, Math.min(10, pct / 100));
  transformSelected((s, pivot) => scaleShape(s, factor, factor, pivot.x, pivot.y));
  inspScaleInput.value = '100';
});

inspRotCcw.addEventListener('click', () => transformSelected((s, p) => rotateShape(s, -90, p.x, p.y)));
inspRotCw.addEventListener('click', () => transformSelected((s, p) => rotateShape(s, 90, p.x, p.y)));
inspFlipH.addEventListener('click', () => transformSelected((s, p) => scaleShape(s, -1, 1, p.x, p.y)));
inspFlipV.addEventListener('click', () => transformSelected((s, p) => scaleShape(s, 1, -1, p.x, p.y)));

btnPenUndo.addEventListener('click', undoPenPoint);
btnPenClose.addEventListener('click', () => finishPenDraft({ closed: true }));
btnPenFinish.addEventListener('click', () => finishPenDraft({ closed: false }));
btnPenCancel.addEventListener('click', () => {
  state.penDraft = null;
  updateMeta();
  renderOverlay();
});

inspFillEnabled.addEventListener('change', () => {
  mutateSelectedStyle((s) => {
    if (s.type !== 'line') s.fill = inspFillEnabled.checked ? hexToRgb(inspFillColor.value) : null;
  });
});

inspFillColor.addEventListener('input', () => {
  mutateSelectedStyle((s) => {
    if (s.type !== 'line' && s.fill) {
      s.fill = withColorAlphaPercent(hexToRgb(inspFillColor.value), getColorAlphaPercent(s.fill));
    }
  }, false);
});

bindHexInput(inspFillHex, inspFillColor, (rgb, recordUndo) => {
  mutateSelectedStyle((s) => {
    if (s.type !== 'line' && s.fill) {
      s.fill = withColorAlphaPercent(rgb, getColorAlphaPercent(s.fill));
    }
  }, recordUndo);
});

inspFillAlpha.addEventListener('input', () => {
  const pct = Number(inspFillAlpha.value);
  inspFillAlphaVal.textContent = `${pct}%`;
  mutateSelectedStyle((s) => {
    if (s.type !== 'line' && s.fill) s.fill = withColorAlphaPercent(s.fill, pct);
  }, false);
});

inspStrokeEnabled.addEventListener('change', () => {
  mutateSelectedStyle((s) => {
    s.stroke = inspStrokeEnabled.checked ? hexToRgb(inspStrokeColor.value) : null;
  });
});

inspStrokeColor.addEventListener('input', () => {
  mutateSelectedStyle((s) => {
    if (s.stroke) {
      s.stroke = withColorAlphaPercent(hexToRgb(inspStrokeColor.value), getColorAlphaPercent(s.stroke));
    }
  }, false);
});

bindHexInput(inspStrokeHex, inspStrokeColor, (rgb, recordUndo) => {
  mutateSelectedStyle((s) => {
    if (s.stroke) {
      s.stroke = withColorAlphaPercent(rgb, getColorAlphaPercent(s.stroke));
    }
  }, recordUndo);
});

inspStrokeWeight.addEventListener('input', () => {
  const w = Number(inspStrokeWeight.value);
  inspStrokeWeightVal.textContent = String(w);
  mutateSelectedStyle((s) => {
    s.strokeWeight = w;
  }, false);
});

inspStrokeAlpha.addEventListener('input', () => {
  const pct = Number(inspStrokeAlpha.value);
  inspStrokeAlphaVal.textContent = `${pct}%`;
  mutateSelectedStyle((s) => {
    if (s.stroke) s.stroke = withColorAlphaPercent(s.stroke, pct);
  }, false);
});

if (alignToModeEl) {
  alignToModeEl.addEventListener('change', () => {
    const next = alignToModeEl.value;
    if (next === 'canvas' || next === 'selection' || next === 'key') {
      state.alignTo = next;
      const selected = getSelectedShapes();
      if (next === 'key' && selected.length >= 2) {
        const keyShape = resolveKeyObject(selected);
        state.keyObjectId = keyShape ? keyShape.id : null;
      }
      syncAlignUI(selected);
      renderOverlay();
    }
  });
}

if (distributeGapInput) {
  const onGapInput = () => syncDistributeButtons(getSelectedShapes());
  distributeGapInput.addEventListener('input', onGapInput);
  distributeGapInput.addEventListener('change', onGapInput);
}

for (const btn of alignButtons) {
  btn.addEventListener('click', () => {
    const selected = getSelectedShapes();
    if (selected.length === 0) return;
    const mode = effectiveAlignMode(selected);
    const alignKey = btn.dataset.align;
    pushHistory();
    const shapes = getActiveShapes();
    if (selected.length === 1) {
      const aligned = alignShapeToCanvas(selected[0], alignKey, state.model.width, state.model.height);
      const idx = shapes.findIndex((s) => s.id === selected[0].id);
      if (idx !== -1) shapes[idx] = aligned;
      applyActiveChange({ run: true, previewShape: aligned });
      return;
    }
    if (mode === 'key') {
      const keyShape = resolveKeyObject(selected);
      if (!keyShape) return;
      const kb = getShapeBounds(keyShape);
      const idSet = new Set(state.selectedIds);
      for (let i = 0; i < shapes.length; i++) {
        if (idSet.has(shapes[i].id) && shapes[i].id !== keyShape.id) {
          shapes[i] = alignShapeToBounds(shapes[i], alignKey, kb);
        }
      }
      applyActiveChange({ run: true });
      return;
    }
    if (mode === 'selection') {
      const cb = getCombinedBounds(selected);
      const idSet = new Set(state.selectedIds);
      for (let i = 0; i < shapes.length; i++) {
        if (idSet.has(shapes[i].id)) {
          shapes[i] = alignShapeToBounds(shapes[i], alignKey, cb);
        }
      }
      applyActiveChange({ run: true });
      return;
    }
    const cb = getCombinedBounds(selected);
    let dx = 0;
    let dy = 0;
    const w = state.model.width;
    const h = state.model.height;
    switch (alignKey) {
      case 'left': dx = -cb.x; break;
      case 'centerX': dx = w / 2 - (cb.x + cb.w / 2); break;
      case 'right': dx = w - (cb.x + cb.w); break;
      case 'top': dy = -cb.y; break;
      case 'centerY': dy = h / 2 - (cb.y + cb.h / 2); break;
      case 'bottom': dy = h - (cb.y + cb.h); break;
    }
    const idSet = new Set(state.selectedIds);
    for (let i = 0; i < shapes.length; i++) {
      if (idSet.has(shapes[i].id)) shapes[i] = translateShape(shapes[i], dx, dy);
    }
    applyActiveChange({ run: true });
  });
}

for (const btn of distributeButtons) {
  btn.addEventListener('click', () => {
    const selected = getSelectedShapes();
    const kind = btn.dataset.distribute;
    const isHoriz = kind === 'centerX' || kind === 'spaceX';
    const isSpace = kind === 'spaceX' || kind === 'spaceY';
    const explicitGap = isSpace ? getDistributeGapValue() : null;
    const minCount = explicitGap !== null ? 2 : 3;
    if (selected.length < minCount) return;

    const items = selected.map((shape) => ({ shape, b: getShapeBounds(shape) }));
    const updates = new Map();

    if (!isSpace) {
      items.sort((a, b) =>
        isHoriz ? a.b.x + a.b.w / 2 - (b.b.x + b.b.w / 2) : a.b.y + a.b.h / 2 - (b.b.y + b.b.h / 2)
      );
      const firstC = isHoriz ? items[0].b.x + items[0].b.w / 2 : items[0].b.y + items[0].b.h / 2;
      const last = items[items.length - 1];
      const lastC = isHoriz ? last.b.x + last.b.w / 2 : last.b.y + last.b.h / 2;
      const step = (lastC - firstC) / (items.length - 1);
      for (let i = 1; i < items.length - 1; i++) {
        const targetC = firstC + step * i;
        const currC = isHoriz ? items[i].b.x + items[i].b.w / 2 : items[i].b.y + items[i].b.h / 2;
        const delta = targetC - currC;
        if (Math.abs(delta) > 0.05) {
          updates.set(
            items[i].shape.id,
            isHoriz ? translateShape(items[i].shape, delta, 0) : translateShape(items[i].shape, 0, delta)
          );
        }
      }
    } else if (explicitGap !== null) {
      items.sort((a, b) => (isHoriz ? a.b.x - b.b.x : a.b.y - b.b.y));
      const keyShape = state.alignTo === 'key' && selected.length >= 2 ? resolveKeyObject(selected) : null;
      const keyIdx = keyShape ? items.findIndex((it) => it.shape.id === keyShape.id) : 0;
      const anchorIdx = keyIdx >= 0 ? keyIdx : 0;
      const anchorB = items[anchorIdx].b;
      let cursor = isHoriz ? anchorB.x + anchorB.w + explicitGap : anchorB.y + anchorB.h + explicitGap;
      for (let i = anchorIdx + 1; i < items.length; i++) {
        const start = isHoriz ? items[i].b.x : items[i].b.y;
        const size = isHoriz ? items[i].b.w : items[i].b.h;
        const delta = cursor - start;
        if (Math.abs(delta) > 0.05) {
          updates.set(
            items[i].shape.id,
            isHoriz ? translateShape(items[i].shape, delta, 0) : translateShape(items[i].shape, 0, delta)
          );
        }
        cursor += size + explicitGap;
      }
      let revCursor = (isHoriz ? anchorB.x : anchorB.y) - explicitGap;
      for (let i = anchorIdx - 1; i >= 0; i--) {
        const start = isHoriz ? items[i].b.x : items[i].b.y;
        const size = isHoriz ? items[i].b.w : items[i].b.h;
        const targetStart = revCursor - size;
        const delta = targetStart - start;
        if (Math.abs(delta) > 0.05) {
          updates.set(
            items[i].shape.id,
            isHoriz ? translateShape(items[i].shape, delta, 0) : translateShape(items[i].shape, 0, delta)
          );
        }
        revCursor = targetStart - explicitGap;
      }
    } else {
      items.sort((a, b) => (isHoriz ? a.b.x - b.b.x : a.b.y - b.b.y));
      const firstStart = isHoriz ? items[0].b.x : items[0].b.y;
      const firstSize = isHoriz ? items[0].b.w : items[0].b.h;
      const last = items[items.length - 1];
      const lastEnd = isHoriz ? last.b.x + last.b.w : last.b.y + last.b.h;
      const totalSize = items.reduce((sum, it) => sum + (isHoriz ? it.b.w : it.b.h), 0);
      const gap = (lastEnd - firstStart - totalSize) / (items.length - 1);
      let cursor = firstStart + firstSize + gap;
      for (let i = 1; i < items.length - 1; i++) {
        const start = isHoriz ? items[i].b.x : items[i].b.y;
        const size = isHoriz ? items[i].b.w : items[i].b.h;
        const delta = cursor - start;
        if (Math.abs(delta) > 0.05) {
          updates.set(
            items[i].shape.id,
            isHoriz ? translateShape(items[i].shape, delta, 0) : translateShape(items[i].shape, 0, delta)
          );
        }
        cursor += size + gap;
      }
    }

    if (updates.size === 0) return;
    pushHistory();
    const shapes = getActiveShapes();
    for (let i = 0; i < shapes.length; i++) {
      if (updates.has(shapes[i].id)) shapes[i] = updates.get(shapes[i].id);
    }
    applyActiveChange({ run: true });
  });
}

function reorderShape(id, delta) {
  const shapes = getActiveShapes();
  const idx = shapes.findIndex((s) => s.id === id);
  if (idx === -1) return;
  const next = idx + delta;
  if (next < 0 || next >= shapes.length) return;
  pushHistory();
  const [item] = shapes.splice(idx, 1);
  shapes.splice(next, 0, item);
  applyActiveChange({ run: true });
}

function reorderSelected(delta) {
  const selected = getSelectedShapes();
  if (selected.length === 0) return;
  const shapes = getActiveShapes();
  const idSet = new Set(state.selectedIds);
  pushHistory();
  if (delta > 0) {
    for (let i = shapes.length - 2; i >= 0; i--) {
      if (idSet.has(shapes[i].id) && !idSet.has(shapes[i + 1].id)) {
        [shapes[i], shapes[i + 1]] = [shapes[i + 1], shapes[i]];
      }
    }
  } else {
    for (let i = 1; i < shapes.length; i++) {
      if (idSet.has(shapes[i].id) && !idSet.has(shapes[i - 1].id)) {
        [shapes[i], shapes[i - 1]] = [shapes[i - 1], shapes[i]];
      }
    }
  }
  applyActiveChange({ run: true });
}

function applySnapshot(snap) {
  state.model = snap.model;
  state.overlayShapes = snap.overlayShapes || [];
  state.mode = snap.mode || 'model';
  clearSelection();
  if (state.mode === 'custom' && typeof snap.code === 'string' && snap.code) {
    jsEditor.setValue(snap.code, { silent: true });
  }
  updateHistoryButtons();
  applyActiveChange({ run: true });
}

function undo() {
  if (state.undoStack.length === 0) return;
  state.redoStack.push(snapshotState());
  applySnapshot(state.undoStack.pop());
}

function redo() {
  if (state.redoStack.length === 0) return;
  state.undoStack.push(snapshotState());
  applySnapshot(state.redoStack.pop());
}

function duplicateSelected() {
  const selected = getSelectedShapes();
  if (selected.length === 0) return;
  pushHistory();
  const shapes = getActiveShapes();
  const newIds = [];
  for (const shape of selected) {
    const copy = { ...translateShape(shape, 24, 24), id: nextShapeId() };
    if (copy.fill) copy.fill = [...copy.fill];
    if (copy.stroke) copy.stroke = [...copy.stroke];
    shapes.push(copy);
    newIds.push(copy.id);
  }
  setSelection(newIds);
  applyActiveChange({ run: true });
}

function deleteSelected() {
  if (state.selectedIds.length === 0) return;
  pushHistory();
  const idSet = new Set(state.selectedIds);
  setActiveShapes(getActiveShapes().filter((s) => !idSet.has(s.id)));
  clearSelection();
  applyActiveChange({ run: true });
}

btnUndo.addEventListener('click', undo);
btnRedo.addEventListener('click', redo);
btnDuplicate.addEventListener('click', duplicateSelected);
btnDelete.addEventListener('click', deleteSelected);
inspDup.addEventListener('click', duplicateSelected);
inspDel.addEventListener('click', deleteSelected);
inspForward.addEventListener('click', () => reorderSelected(1));
inspBackward.addEventListener('click', () => reorderSelected(-1));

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
    handleManualRun();
    return;
  }

  if (mod && event.key.toLowerCase() === 'o') {
    event.preventDefault();
    openFilePicker({ merge: false });
    return;
  }

  if (mod && event.key.toLowerCase() === 's') {
    event.preventDefault();
    saveToPc({ saveAs: event.shiftKey });
    return;
  }

  if (event.key === 'Escape') {
    closeAllMenus();
    if (!paletteModalEl.hidden) {
      closePaletteModal();
      return;
    }
    if (!shortcutsModalEl.hidden) {
      closeShortcutsModal();
      return;
    }
    if (!genModalEl.hidden) {
      closeGenModal();
      return;
    }
    if (!p5ModalEl.hidden) {
      closeP5Modal();
      return;
    }
    if (window.innerWidth <= 960 && state.inspectorOpen) {
      setInspectorOpen(false);
      return;
    }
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

  if (mod && event.key.toLowerCase() === 'a') {
    if (state.mode === 'model') {
      event.preventDefault();
      setTool('select');
      setSelection(getActiveShapes().map((s) => s.id));
      syncStyleControlsFromSelection();
      updateMeta();
      renderOverlay();
    }
    return;
  }

  if (mod && event.key.toLowerCase() === 'd') {
    if (state.selectedIds.length > 0 && state.mode === 'model') {
      event.preventDefault();
      duplicateSelected();
    }
    return;
  }

  if (event.key === 'Enter' && state.tool === 'pen' && state.penDraft) {
    event.preventDefault();
    finishPenDraft({ closed: event.shiftKey });
    return;
  }

  if (
    state.drag?.kind === 'draw' &&
    state.drag.tool === 'polygon' &&
    (event.key === 'ArrowUp' || event.key === 'ArrowDown')
  ) {
    event.preventDefault();
    const delta = event.key === 'ArrowUp' ? 1 : -1;
    state.polygonSides = Math.max(3, Math.min(12, state.polygonSides + delta));
    if (polygonSidesInput) polygonSidesInput.value = String(state.polygonSides);
    state.drag.preview = buildDraftShape(
      'polygon',
      state.drag.start,
      state.drag.curr || state.drag.start,
      [],
      state.drag.style,
      Boolean(state.drag.shiftKey)
    );
    renderOverlay();
    return;
  }

  if (
    state.drag?.kind === 'draw' &&
    state.drag.tool === 'star' &&
    ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)
  ) {
    event.preventDefault();
    if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
      const delta = event.key === 'ArrowUp' ? 1 : -1;
      state.starPoints = Math.max(3, Math.min(20, state.starPoints + delta));
      if (starPointsInput) starPointsInput.value = String(state.starPoints);
    } else {
      const delta = event.key === 'ArrowRight' ? 5 : -5;
      state.starInner = Math.max(10, Math.min(90, state.starInner + delta));
      if (starInnerInput) starInnerInput.value = String(state.starInner);
    }
    state.drag.preview = buildDraftShape(
      'star',
      state.drag.start,
      state.drag.curr || state.drag.start,
      [],
      state.drag.style,
      Boolean(state.drag.shiftKey)
    );
    renderOverlay();
    return;
  }

  if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
    const selected = state.mode === 'model' ? getSelectedShapes() : [];
    if (selected.length > 0) {
      event.preventDefault();
      const step = event.shiftKey ? 10 : 1;
      const dx = event.key === 'ArrowLeft' ? -step : event.key === 'ArrowRight' ? step : 0;
      const dy = event.key === 'ArrowUp' ? -step : event.key === 'ArrowDown' ? step : 0;
      pushHistory();
      const shapes = getActiveShapes();
      const idSet = new Set(state.selectedIds);
      for (let i = 0; i < shapes.length; i++) {
        if (idSet.has(shapes[i].id)) shapes[i] = translateShape(shapes[i], dx, dy);
      }
      applyActiveChange({
        run: true,
        previewShape: selected.length === 1 ? shapes.find((s) => s.id === selected[0].id) : null,
      });
    }
    return;
  }

  if (event.key === '?') {
    event.preventDefault();
    if (shortcutsModalEl.hidden) openShortcutsModal();
    else closeShortcutsModal();
    return;
  }

  if (state.mode === 'custom') return;

  switch (event.key.toLowerCase()) {
    case 'v':
      setTool('select');
      break;
    case 'n':
      setTool('pencil');
      break;
    case 'b':
      setTool('brush');
      break;
    case 'p':
      setTool('pen');
      break;
    case 'c':
      setTool('circle');
      break;
    case 'e':
      setTool('ellipse');
      break;
    case 'r':
      setTool('rect');
      break;
    case 'g':
      setTool('polygon');
      break;
    case 's':
      setTool('star');
      break;
    case 'l':
      setTool('line');
      break;
    case '[':
      if (state.tool === 'brush' && state.selectedIds.length === 0) {
        state.style.brushSize = Math.max(4, state.style.brushSize - 4);
        syncStyleControlsFromSelection();
        renderOverlay();
      } else if (state.selectedIds.length > 0) {
        reorderSelected(-1);
      }
      break;
    case ']':
      if (state.tool === 'brush' && state.selectedIds.length === 0) {
        state.style.brushSize = Math.min(64, state.style.brushSize + 4);
        syncStyleControlsFromSelection();
        renderOverlay();
      } else if (state.selectedIds.length > 0) {
        reorderSelected(1);
      }
      break;
    case 'escape':
      if (state.penDraft) {
        state.penDraft = null;
        updateMeta();
        renderOverlay();
      } else if (state.drag) {
        if (state.drag.kind === 'guide') {
          detachGuideWindowListeners();
          const guide = state.userGuides.find((g) => g.id === state.drag.guideId);
          if (guide && Number.isFinite(state.drag.origPos)) {
            guide.pos = state.drag.origPos;
          }
          overlayEl.style.cursor = '';
          renderGuidesList();
        }
        state.drag = null;
        state.guides = { x: null, y: null };
        renderOverlay();
      } else if (state.vertexEditMode) {
        state.vertexEditMode = false;
        syncInspector();
        updateMeta();
        renderOverlay();
      } else if (state.selectedIds.length > 0) {
        clearSelection();
        syncStyleControlsFromSelection();
        updateMeta();
        renderOverlay();
      }
      break;
    case 'delete':
    case 'backspace':
      if (state.tool === 'pen' && state.penDraft) {
        event.preventDefault();
        undoPenPoint();
      } else if (state.selectedIds.length > 0) {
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
    const ratio = Math.max(0.32, Math.min(0.78, (event.clientX - rect.left) / Math.max(1, rect.width)));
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
let lastNarrowState = window.innerWidth <= 960;
window.addEventListener('resize', () => {
  const isNarrow = window.innerWidth <= 960;
  if (isNarrow !== lastNarrowState) {
    state.inspectorOpen = !isNarrow;
  }
  syncInspectorVisibility();
  lastNarrowState = isNarrow;
  if (window.innerWidth <= 860) {
    workspaceEl.style.gridTemplateColumns = '';
  } else {
    workspaceEl.style.gridTemplateRows = '';
  }
  fitSketchFrame();
});

// ── Boot ─────────────────────────────────────────────────────────
svgPaneEl.hidden = !state.svgOpen;
btnToggleSvg.setAttribute('aria-pressed', String(state.svgOpen));
syncGuidesButton();
applyTheme(state.theme);
syncInspectorVisibility();
updateHistoryButtons();
updateFrameDimensions();
syncStyleControlsFromSelection();
updateMeta();
setSyncStatus();
if (initial.mode === 'custom') {
  runSketch(initial.code);
} else {
  renderLiveModel();
}
