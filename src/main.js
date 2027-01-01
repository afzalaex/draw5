import {
  alignShapeToCanvas,
  boundsIntersect,
  cleanContourHandles,
  cleanHandlesList,
  cloneHandleList,
  cloneModel,
  cloneShape,
  cornerPathShape,
  createEmptyModel,
  createStarterModel,
  ellipseOrCircleToBezierPath,
  ensureUniqueShapeIds,
  expandIdsWithGroups,
  formatCssColor,
  formatCssGradient,
  getAdaptiveGridPresets,
  getColorAlphaPercent,
  getCombinedBounds,
  getGradientStops,
  getRotatedRectCorners,
  getSelectableShapes,
  getShapeBounds,
  getShapeCenter,
  getShapeLabel,
  getTextLocalBox,
  hasBezierHandles,
  hexToRgb,
  hitTestShapes,
  nextGroupId,
  nextShapeId,
  normalizeAngle,
  resizeShapeByHandle,
  resolveGridSpacing,
  rgbToHex,
  rotatePoint,
  rotateShape,
  roundNum,
  scaleShape,
  simplifyPoints,
  smoothPathShape,
  splitCubicBezier,
  translateShape,
  withColorAlphaPercent,
} from './model.js';
import { bakeShapesIntoP5, emitOverlayDrawBody, modelToP5, tryParseP5ToModel } from './codegen.js';
import { GENERATIVE_STYLES, convertModelToGenerative } from './generative.js';
import { modelToSVG, svgToModel } from './svg.js';
import { createSketchRunner } from './runner.js';
import { createCodeEditor } from './editor.js';
import {
  alignShapeToBounds,
  buildDraftShape as buildDraftShapeRaw,
  computeDistributeUpdates,
  currentStyleForTool as currentStyleForToolRaw,
  effectiveAlignMode as effectiveAlignModeRaw,
  findNearestGuidePos,
  getSelectionRotation,
  getTransformPivot as getTransformPivotRaw,
  resolveKeyObject as resolveKeyObjectRaw,
  snapPenPoint,
} from './tools.js';
import { createOverlayRenderer } from './overlay.js';
import { createRulersController } from './rulers.js';
import { runPathfinder } from './pathfinder.js';
import {
  CURATED_FONTS,
  loadFontFaces,
  previewGoogleFontInHost,
} from './fonts.js';
import {
  convertTextShapeToPaths,
  loadCustomOutlineFont,
} from './text-outline.js';
import { bindHexInput, createInspectorController } from './inspector.js';
import { createPaletteController } from './palette.js';
import { createFileIOController, downloadFile } from './file-io.js';

const STORAGE_KEY = 'draw5:v3';
const THEME_KEY = 'draw5:theme';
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
  text: 'Click canvas to place editable type · convert to shapes for type art',
};

// ── DOM References ───────────────────────────────────────────────
const appShellEl = document.getElementById('app');
const workspaceEl = document.getElementById('workspace');
const splitDividerEl = document.getElementById('split-divider');
const inspectorDividerEl = document.getElementById('inspector-divider');
const canvasStageEl = document.getElementById('canvas-stage');
const rulerCornerEl = document.getElementById('ruler-corner');
const rulerTopEl = document.getElementById('ruler-top');
const rulerLeftEl = document.getElementById('ruler-left');
const sketchFrameEl = document.getElementById('sketch-frame');
const runnerHostEl = document.getElementById('runner-host');
const overlayEl = document.getElementById('draw-overlay');
const stageMarqueeEl = document.getElementById('stage-marquee');

const toolButtons = Array.from(document.querySelectorAll('.tool-btn'));
const btnRun = document.getElementById('btn-run');
const toggleAutoRun = document.getElementById('toggle-autorun');
const btnModeDraw = document.getElementById('btn-mode-draw');
const btnModeGen = document.getElementById('btn-mode-gen');
const btnToggleSvg = document.getElementById('btn-toggle-svg');
const btnOpenFile = document.getElementById('btn-open-file');
const menuOpen = document.getElementById('menu-open');
const appToastEl = document.getElementById('app-toast');
const appToastTextEl = document.getElementById('app-toast-text');
const btnExport = document.getElementById('btn-export');
const menuExport = document.getElementById('menu-export');
const btnExportJs = document.getElementById('btn-export-js');
const btnExportSvg = document.getElementById('btn-export-svg');
const btnExportPng = document.getElementById('btn-export-png');
const btnClear = document.getElementById('btn-clear');
const btnGenClear = document.getElementById('btn-gen-clear');
const btnShortcuts = document.getElementById('btn-shortcuts');
const btnTheme = document.getElementById('btn-theme');
const shortcutsModalEl = document.getElementById('shortcuts-modal');
const shortcutsModalCloseBtn = document.getElementById('shortcuts-modal-close');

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
const btnSmartGuides = document.getElementById('btn-smart-guides');
const btnGuides = document.getElementById('btn-guides');
const btnRulers = document.getElementById('btn-rulers');
const btnToggleGuidesPanel = document.getElementById('btn-toggle-guides-panel');
const inspectorGuidesBody = document.getElementById('inspector-guides-body');
const btnClearGuides = document.getElementById('btn-clear-guides');
// guidesListEl owned by src/inspector.js

const btnUndo = document.getElementById('btn-undo');
const btnRedo = document.getElementById('btn-redo');
const btnDuplicate = document.getElementById('btn-duplicate');
const btnDelete = document.getElementById('btn-delete');

// Inspector
const canvasWInput = document.getElementById('canvas-w');
const canvasHInput = document.getElementById('canvas-h');
const bgColorEl = document.getElementById('bg-color');
const bgHexEl = document.getElementById('bg-hex');
const gridStepEl = document.getElementById('grid-step');
const gridStepWrapEl = document.getElementById('grid-step-wrap');
const gridWarningEl = document.getElementById('grid-warning');
const guidesGridComboEl = document.getElementById('guides-grid-combo');
const btnGridPresetsEl = document.getElementById('btn-grid-presets');
const gridStepMenuEl = document.getElementById('grid-step-menu');

const btnDeselect = document.getElementById('btn-deselect');
const shapeClosedEl = document.getElementById('shape-closed');
const btnEditVertices = document.getElementById('btn-edit-vertices');
const btnSmoothPts = document.getElementById('btn-smooth-pts');
const btnCornerPts = document.getElementById('btn-corner-pts');
const btnEditCurve = document.getElementById('btn-edit-curve');
const inspOpacity = document.getElementById('insp-opacity');
const inspOpacityVal = document.getElementById('insp-opacity-val');
const btnGroup = document.getElementById('btn-group');
const btnUngroup = document.getElementById('btn-ungroup');
const pathfinderBtns = Array.from(document.querySelectorAll('[data-pathfinder]'));
const btnShowAll = document.getElementById('btn-show-all');
const btnUnlockAll = document.getElementById('btn-unlock-all');
const fillModeStrip = document.getElementById('fill-mode-strip');
const fillModeBtns = fillModeStrip ? Array.from(fillModeStrip.querySelectorAll('[data-fill-mode]')) : [];
const gradBarWrap = document.querySelector('.grad-bar-wrap');
const gradStopsLayer = document.getElementById('grad-stops-layer');
const inspGradStopColor = document.getElementById('insp-grad-stop-color');
const inspGradStopHex = document.getElementById('insp-grad-stop-hex');
const inspGradStopPos = document.getElementById('insp-grad-stop-pos');
const btnGradRemoveStop = document.getElementById('btn-grad-remove-stop');
const inspGradAngle = document.getElementById('insp-grad-angle');
const inspGradAngleVal = document.getElementById('insp-grad-angle-val');
const gradAnglePills = Array.from(document.querySelectorAll('[data-grad-angle]'));
const btnGradSwap = document.getElementById('btn-grad-swap');
const gradPresetsGrid = document.getElementById('grad-presets-grid');
const inspTextContent = document.getElementById('insp-text-content');
const canvasTextEditor = document.getElementById('canvas-text-editor');
const btnFontPicker = document.getElementById('btn-font-picker');
const fontPickerPanel = document.getElementById('font-picker-panel');
const fontSearchInput = document.getElementById('font-search-input');
const btnLoadGoogleFont = document.getElementById('btn-load-google-font');
const fontCatBtns = Array.from(document.querySelectorAll('[data-font-cat]'));
const fontListEl = document.getElementById('font-list');
const inspTextWeight = document.getElementById('insp-text-weight');
const inspTextSize = document.getElementById('insp-text-size');
const inspTextSpacing = document.getElementById('insp-text-spacing');
const inspTextLeading = document.getElementById('insp-text-leading');
const textAlignBtns = Array.from(document.querySelectorAll('[data-text-align]'));
const btnTextToShapes = document.getElementById('btn-text-to-shapes');
const btnOutlineFont = document.getElementById('btn-outline-font');
const outlineFontInput = document.getElementById('outline-font-input');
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

// layerCountEl / layersListEl owned by src/inspector.js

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
          showRulers: parsed.showRulers !== false,
          smartGuidesEnabled: parsed.smartGuidesEnabled !== false,
          gridStep: Number.isFinite(Number(parsed.gridStep)) && Number(parsed.gridStep) > 0
            ? Math.round(Number(parsed.gridStep))
            : 20,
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
    showRulers: true,
    smartGuidesEnabled: true,
    gridStep: 20,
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
  selectedVertex: null, // { contourIndex: -1 | 0.., index }
  autoRun: true,
  inspectorOpen: window.innerWidth > 960,
  svgOpen: initial.mode !== 'custom',
  showGrid: false,
  snapToGrid: false,
  showGuides: initial.showGuides,
  showRulers: initial.showRulers,
  smartGuidesEnabled: initial.smartGuidesEnabled,
  userGuides: initial.userGuides,
  selectedGuideIds: [],
  guideAlignTo: 'canvas', // 'canvas' | 'objects' | 'key'
  keyGuideId: null,
  hoveredGuideId: null,
  smartGuides: [],
  spacingGuides: [],
  smartHover: null,
  smartReadout: null,
  clipboard: [],
  pasteCount: 0,
  gridStep: initial.gridStep,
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
  altPressed: false,
  customOutlineFontName: '',
  selectedGradStopIdx: 0,
  fontFilterCat: 'all',
  editingTextId: null,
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
let toastTimer = null;
let lastFrameW = 0;
let lastFrameH = 0;
let repaintRaf = 0;

let overlayCtrl = null;
let inspectorCtrl = null;
let fileIOCtrl = null;
let paletteCtrl = null;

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

const getTransformPivot = (selected) => getTransformPivotRaw(selected, state.refAnchor);
const resolveKeyObject = (selected) => resolveKeyObjectRaw(selected, state.keyObjectId);
const effectiveAlignMode = (selected) => effectiveAlignModeRaw(selected, state.alignTo, state.userGuides.length);
const currentStyleForTool = (tool) => currentStyleForToolRaw(tool, state.style);
const buildDraftShape = (tool, start, curr, points, style, shiftKey = false) =>
  buildDraftShapeRaw(tool, start, curr, points, style, {
    shiftKey,
    polygonSides: state.polygonSides,
    starPoints: state.starPoints,
    starInner: state.starInner,
    brushSize: state.style.brushSize,
  });

const renderOverlay = () => overlayCtrl?.renderOverlay();
const findUserGuideAt = (cx, cy, tol) => overlayCtrl?.findUserGuideAt(cx, cy, tol) || null;
const updateGuideVisualInPlace = (guide) => overlayCtrl?.updateGuideVisualInPlace(guide);
const computeSmartSnap = (bounds, excludeIds, opts) =>
  overlayCtrl?.computeSmartSnap(bounds, excludeIds, opts) || { dx: 0, dy: 0, guides: [], spacingGuides: [] };
const snapPointToGuides = (pt, excludeIds, opts) =>
  overlayCtrl?.snapPointToGuides(pt, excludeIds, opts) || {
    x: pt.x,
    y: pt.y,
    guides: [],
    snappedX: false,
    snappedY: false,
    hover: null,
  };
const findHoverSmartTarget = (pt, excludeIds, opts) =>
  overlayCtrl?.findHoverSmartTarget(pt, excludeIds, opts) || {
    x: pt.x,
    y: pt.y,
    hover: null,
    guides: [],
  };
const clearSmartGuides = () => {
  state.smartGuides = [];
  state.spacingGuides = [];
  state.smartHover = null;
  state.smartReadout = null;
};
const canSmartSnap = (event) =>
  Boolean(state.smartGuidesEnabled && !state.snapToGrid && !(event?.ctrlKey || event?.metaKey));

const syncInspectorVisibility = () => inspectorCtrl?.syncInspectorVisibility();
const setInspectorOpen = (open) => inspectorCtrl?.setInspectorOpen(open);
const syncInspector = () => inspectorCtrl?.syncInspector();
const syncAlignUI = (selected) => inspectorCtrl?.syncAlignUI(selected);
const syncDistributeButtons = (selected) => inspectorCtrl?.syncDistributeButtons(selected);
const syncRefAnchorUI = () => inspectorCtrl?.syncRefAnchorUI();
const renderGuidesList = () => inspectorCtrl?.renderGuidesList();
const getDistributeGapValue = () => (inspectorCtrl ? inspectorCtrl.getDistributeGapValue() : null);

const activeFileLink = () => (fileIOCtrl ? fileIOCtrl.activeFileLink() : state.fileLinks.model);
const isFileDirty = () => (fileIOCtrl ? fileIOCtrl.isFileDirty() : false);
const syncSaveUI = () => fileIOCtrl?.syncSaveUI();
const saveToPc = (opts) => fileIOCtrl?.saveToPc(opts);
const openFilePicker = (opts) => fileIOCtrl?.openFilePicker(opts);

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
        showRulers: state.showRulers,
        smartGuidesEnabled: state.smartGuidesEnabled,
        gridStep: state.gridStep,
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

let lastOverlayHover = { over: false, onHandle: false, onShape: false, guideId: null };

function syncCanvasCursor() {
  if (state.mode === 'custom') {
    overlayEl.classList.remove('mode-duplicate', 'mode-grab', 'mode-grabbing');
    overlayEl.style.cursor = '';
    return;
  }

  const hoveredGuide =
    !state.drag && lastOverlayHover.guideId
      ? state.userGuides.find((item) => item.id === lastOverlayHover.guideId) || null
      : null;

  let showDuplicate = false;
  if (state.drag?.kind === 'move' || state.drag?.kind === 'guide') {
    showDuplicate = Boolean(state.drag.altDuplicate);
  } else if (!state.drag && !state.penDraft && lastOverlayHover.over && !lastOverlayHover.onHandle && state.altPressed) {
    showDuplicate = Boolean(hoveredGuide || (state.tool === 'select' && lastOverlayHover.onShape));
  }

  if (showDuplicate) {
    overlayEl.classList.add('mode-duplicate');
    overlayEl.classList.remove('mode-grab', 'mode-grabbing');
    overlayEl.style.cursor = '';
    return;
  }

  overlayEl.classList.remove('mode-duplicate');
  if (state.drag?.kind === 'guide') {
    overlayEl.classList.remove('mode-grab', 'mode-grabbing');
    overlayEl.style.cursor = state.drag.axis === 'x' ? 'ew-resize' : 'ns-resize';
  } else if (state.drag?.kind === 'move') {
    overlayEl.classList.add('mode-grabbing');
    overlayEl.classList.remove('mode-grab');
    overlayEl.style.cursor = '';
  } else if (state.drag?.kind === 'rotate') {
    overlayEl.classList.remove('mode-grab', 'mode-grabbing');
    overlayEl.style.cursor = 'grabbing';
  } else if (!state.drag && lastOverlayHover.over && !lastOverlayHover.onHandle) {
    if (hoveredGuide) {
      overlayEl.style.cursor = hoveredGuide.axis === 'x' ? 'ew-resize' : 'ns-resize';
      overlayEl.classList.remove('mode-grab');
    } else {
      overlayEl.style.cursor = '';
      overlayEl.classList.toggle('mode-grab', state.tool === 'select' && lastOverlayHover.onShape);
    }
  } else if (!state.drag) {
    overlayEl.style.cursor = '';
    overlayEl.classList.remove('mode-grab', 'mode-grabbing');
  }
}

function updateOverlayClass() {
  overlayEl.classList.remove('mode-select', 'mode-grab', 'mode-grabbing', 'mode-duplicate', 'mode-interact', 'mode-locked');
  if (state.mode === 'custom') {
    overlayEl.classList.add('mode-interact');
    overlayEl.style.cursor = '';
    return;
  }
  if (state.tool === 'select') {
    overlayEl.classList.add('mode-select');
  }
  syncCanvasCursor();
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
  const prevId = state.selectedIds.length === 1 ? state.selectedIds[0] : null;
  state.selectedIds = Array.from(new Set(ids));
  const nextId = state.selectedIds.length === 1 ? state.selectedIds[0] : null;
  if (state.selectedIds.length !== 1 || nextId !== prevId) {
    state.vertexEditMode = false;
    state.selectedVertex = null;
  }
  if (!state.selectedIds.includes(state.keyObjectId)) state.keyObjectId = null;
}

function toggleSelection(id) {
  if (isSelected(id)) {
    state.selectedIds = state.selectedIds.filter((x) => x !== id);
  } else {
    state.selectedIds = [...state.selectedIds, id];
  }
  if (state.selectedIds.length !== 1) {
    state.vertexEditMode = false;
    state.selectedVertex = null;
  }
  if (!state.selectedIds.includes(state.keyObjectId)) state.keyObjectId = null;
}

function clearSelection() {
  state.selectedIds = [];
  state.keyObjectId = null;
  state.vertexEditMode = false;
  state.selectedVertex = null;
}

function pruneSelection() {
  const validIds = new Set(getActiveShapes().map((s) => s.id));
  state.selectedIds = state.selectedIds.filter((id) => validIds.has(id));
  if (state.selectedIds.length !== 1) {
    state.vertexEditMode = false;
    state.selectedVertex = null;
  }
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
    toolHintEl.textContent = 'Click/drag vertex (Del removes, Arrows nudge) · midpoint + adds · Alt+click deletes · Esc done';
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

const rulersCtrl = createRulersController({
  stageEl: canvasStageEl,
  frameEl: sketchFrameEl,
  topCanvas: rulerTopEl,
  leftCanvas: rulerLeftEl,
  cornerEl: rulerCornerEl,
  state,
  getDisplaySize,
});

function fitSketchFrame() {
  const { width: w, height: h } = getDisplaySize();
  const rect = canvasStageEl.getBoundingClientRect();
  const cs = window.getComputedStyle(canvasStageEl);
  const padX = (parseFloat(cs.paddingLeft) || 0) + (parseFloat(cs.paddingRight) || 0);
  const padY = (parseFloat(cs.paddingTop) || 0) + (parseFloat(cs.paddingBottom) || 0);
  const availW = Math.max(80, rect.width - padX);
  const availH = Math.max(80, rect.height - padY);
  const scale = Math.min(availW / w, availH / h);
  const nextW = Math.floor(w * scale);
  const nextH = Math.floor(h * scale);
  const sizeChanged = nextW !== lastFrameW || nextH !== lastFrameH;
  if (sizeChanged) {
    lastFrameW = nextW;
    lastFrameH = nextH;
    sketchFrameEl.style.width = `${nextW}px`;
    sketchFrameEl.style.height = `${nextH}px`;
    if (state.mode === 'model' && typeof runner !== 'undefined') {
      if (repaintRaf) cancelAnimationFrame(repaintRaf);
      repaintRaf = requestAnimationFrame(() => {
        repaintRaf = 0;
        runner.repaint();
      });
    }
    if (state.editingTextId) {
      const editingShape = getActiveShapes().find((s) => s.id === state.editingTextId);
      if (editingShape) positionCanvasTextEditor(editingShape);
    }
  }
  rulersCtrl.render();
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
      const hasFillOrGrad = Boolean(shape.fill || shape.gradient);
      fillEnabledEl.checked = hasFillOrGrad;
      if (shape.fill) {
        const fh = rgbToHex(shape.fill);
        fillColorEl.value = fh;
        if (document.activeElement !== fillHexEl) fillHexEl.value = fh;
      }
      fillColorEl.disabled = !hasFillOrGrad;
      fillHexEl.disabled = !hasFillOrGrad;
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

// Inspector (src/inspector.js) & Overlay (src/overlay.js) initialized below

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
  const payload = state.editingTextId
    ? { ...state.model, editingTextId: state.editingTextId }
    : state.model;
  runner.renderModel(payload);
  renderOverlay();
}

function positionCanvasTextEditor(shape) {
  if (!canvasTextEditor || !shape || shape.type !== 'text' || !overlayCtrl) return;
  const map = overlayCtrl.getOverlayViewportMapping();
  const frameRect = sketchFrameEl.getBoundingClientRect();
  const scale = map.scale;
  const offX = map.offsetX - frameRect.left;
  const offY = map.offsetY - frameRect.top;
  const lb = getTextLocalBox(shape);
  const fSizePx = Math.max(8, (Number(shape.fontSize) || 64) * scale);
  const lHeight = Math.max(0.7, Number(shape.lineHeight) || 1.15);
  const lSpacePx = (Number(shape.letterSpacing) || 0) * scale;
  const fWeight = Number(shape.fontWeight) >= 600 || shape.fontWeight === 'bold' ? 700 : 400;
  const fam = shape.fontFamily || 'Inter';
  const rot = Number(shape.rotation) || 0;
  const color = shape.gradient?.from
    ? shape.gradient.from
    : shape.fill
    ? formatCssColor(shape.fill)
    : '#ffffff';

  const padW = Math.max(12, 16 * scale);
  const widthPx = Math.max(36, lb.w * scale + padW);
  const heightPx = Math.max(fSizePx * lHeight, lb.lines.length * fSizePx * lHeight + 4);
  const leftPx =
    shape.align === 'center'
      ? offX + shape.x * scale - widthPx / 2
      : shape.align === 'right'
      ? offX + shape.x * scale - widthPx
      : offX + shape.x * scale;
  const topPx = offY + shape.y * scale;

  canvasTextEditor.style.left = `${roundNum(leftPx, 1)}px`;
  canvasTextEditor.style.top = `${roundNum(topPx, 1)}px`;
  canvasTextEditor.style.width = `${roundNum(widthPx, 1)}px`;
  canvasTextEditor.style.height = `${roundNum(heightPx, 1)}px`;
  canvasTextEditor.style.fontFamily = `"${fam}", sans-serif`;
  canvasTextEditor.style.fontSize = `${roundNum(fSizePx, 2)}px`;
  canvasTextEditor.style.fontWeight = String(fWeight);
  canvasTextEditor.style.lineHeight = String(lHeight);
  canvasTextEditor.style.letterSpacing = `${roundNum(lSpacePx, 2)}px`;
  canvasTextEditor.style.textAlign = shape.align || 'left';
  canvasTextEditor.style.color = color;
  canvasTextEditor.style.opacity =
    shape.opacity != null && Number(shape.opacity) < 100
      ? String(roundNum(Math.max(0.15, shape.opacity / 100), 2))
      : '1';
  if (Math.abs(rot) >= 0.05) {
    const ox = offX + lb.cx * scale - leftPx;
    const oy = offY + lb.cy * scale - topPx;
    canvasTextEditor.style.transformOrigin = `${roundNum(ox, 1)}px ${roundNum(oy, 1)}px`;
    canvasTextEditor.style.transform = `rotate(${rot}deg)`;
  } else {
    canvasTextEditor.style.transform = '';
  }
}

let textEditClosing = false;
function openCanvasTextEditor(shape, { selectAll = false, recordUndo = true } = {}) {
  if (!canvasTextEditor || !shape || shape.type !== 'text') return;
  if (state.editingTextId && state.editingTextId !== shape.id) {
    closeCanvasTextEditor();
  }
  state.editingTextId = shape.id;
  setSelection([shape.id]);
  if (recordUndo) pushHistory();
  canvasTextEditor.value = String(shape.text ?? '');
  canvasTextEditor.hidden = false;
  positionCanvasTextEditor(shape);
  syncStyleControlsFromSelection();
  updateMeta();
  renderLiveModel();
  requestAnimationFrame(() => {
    if (!canvasTextEditor || canvasTextEditor.hidden) return;
    canvasTextEditor.focus();
    if (selectAll) canvasTextEditor.select();
    else {
      const len = canvasTextEditor.value.length;
      canvasTextEditor.setSelectionRange(len, len);
    }
  });
}

function closeCanvasTextEditor() {
  if (textEditClosing || !state.editingTextId) return;
  textEditClosing = true;
  const editId = state.editingTextId;
  state.editingTextId = null;
  if (canvasTextEditor) {
    canvasTextEditor.hidden = true;
  }
  const shapes = getActiveShapes();
  const idx = shapes.findIndex((s) => s.id === editId);
  if (idx !== -1 && shapes[idx].type === 'text') {
    const raw = shapes[idx].text ?? '';
    if (String(raw).trim() === '') {
      shapes.splice(idx, 1);
      clearSelection();
    }
  }
  textEditClosing = false;
  applyActiveChange({ run: true });
}

if (canvasTextEditor) {
  canvasTextEditor.addEventListener('input', () => {
    if (!state.editingTextId) return;
    const shape = getActiveShapes().find((s) => s.id === state.editingTextId);
    if (!shape || shape.type !== 'text') return;
    shape.text = canvasTextEditor.value;
    if (inspTextContent && document.activeElement !== inspTextContent) {
      inspTextContent.value = shape.text;
    }
    positionCanvasTextEditor(shape);
    if (state.mode === 'model') {
      jsEditor.setValue(modelToP5(state.model), { silent: true });
      svgEditor.setValue(modelToSVG(state.model), { silent: true });
    }
    persistState();
    inspectorCtrl?.renderLayersList();
  });
  canvasTextEditor.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' || ((e.metaKey || e.ctrlKey) && e.key === 'Enter')) {
      e.preventDefault();
      canvasTextEditor.blur();
    }
  });
  canvasTextEditor.addEventListener('blur', () => {
    closeCanvasTextEditor();
  });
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
function getCanvasCoords(event, { applySnap = false, clamp = true } = {}) {
  const rect = overlayEl.getBoundingClientRect();
  const w = Number(state.model.width) || 800;
  const h = Number(state.model.height) || 600;
  let x = ((event.clientX - rect.left) / Math.max(1, rect.width)) * w;
  let y = ((event.clientY - rect.top) / Math.max(1, rect.height)) * h;
  if (clamp) {
    x = Math.max(0, Math.min(w, x));
    y = Math.max(0, Math.min(h, y));
  }
  if (applySnap && state.snapToGrid) {
    const grid = resolveGridSpacing(state.gridStep, w, h);
    x = Math.round(x / grid.stepX) * grid.stepX;
    y = Math.round(y / grid.stepY) * grid.stepY;
    return {
      x: Number.isInteger(grid.stepX) ? roundNum(x, 0) : roundNum(x, 1),
      y: Number.isInteger(grid.stepY) ? roundNum(y, 0) : roundNum(y, 1),
    };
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

// Tool geometry helpers moved to src/tools.js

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
  clearSmartGuides();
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

function updateGuideCoordsText(axis, pos, isDup, limit) {
  const out = pos <= 0 || pos >= limit;
  const hint = out ? (isDup ? ' (release to cancel)' : ' (release to remove)') : '';
  const prefix = isDup ? 'copy guide' : 'guide';
  cursorCoordsEl.textContent =
    axis === 'x' ? `${prefix} x: ${pos}${hint}` : `${prefix} y: ${pos}${hint}`;
}

function setActiveDragAlt(altKey) {
  const nextAlt = Boolean(altKey);
  state.altPressed = nextAlt;

  if (state.drag?.kind === 'move') {
    if (state.drag.altDuplicate !== nextAlt) {
      state.drag.altDuplicate = nextAlt;
    }
    syncCanvasCursor();
    return;
  }

  if (state.drag?.kind === 'guide') {
    if (state.drag.altDuplicate !== nextAlt) {
      state.drag.altDuplicate = nextAlt;
      const guide = state.userGuides.find((g) => g.id === state.drag.guideId);
      if (guide) {
        const { width: w, height: h } = getDisplaySize();
        const limit = guide.axis === 'x' ? w : h;
        const previewPos = Number.isFinite(state.drag.previewPos) ? state.drag.previewPos : guide.pos;
        guide.pos = nextAlt ? state.drag.origPos : previewPos;
        if (state.drag.moved) {
          updateGuideCoordsText(guide.axis, previewPos, nextAlt, limit);
        }
        renderOverlay();
      }
    }
    syncCanvasCursor();
    return;
  }

  syncCanvasCursor();
}

function onGuideWindowMove(event) {
  if (!state.drag || state.drag.kind !== 'guide' || state.drag.pointerId !== event.pointerId) return;
  const guide = state.userGuides.find((g) => g.id === state.drag.guideId);
  if (!guide) return;
  const { width: w, height: h } = getDisplaySize();
  const isDup = Boolean(event.altKey);
  state.altPressed = isDup;
  const altChanged = isDup !== state.drag.altDuplicate;
  state.drag.altDuplicate = isDup;
  const bypassSnap = Boolean(event.ctrlKey || event.metaKey);
  const pt = getCanvasCoords(event, { applySnap: state.snapToGrid && !bypassSnap, clamp: false });
  let pos = guide.axis === 'x' ? pt.x : pt.y;
  const hadSmart = state.smartGuides.length > 0;
  if (canSmartSnap(event)) {
    const snapped = snapPointToGuides(
      guide.axis === 'x' ? { x: pos, y: 0 } : { x: 0, y: pos },
      [],
      {
        snapX: guide.axis === 'x',
        snapY: guide.axis === 'y',
        enableUserGuides: false,
        canvasQuarters: true,
      }
    );
    pos = roundNum(guide.axis === 'x' ? snapped.x : snapped.y, 0);
    state.smartGuides = snapped.guides;
    state.spacingGuides = [];
    state.smartHover = snapped.hover || null;
    state.smartReadout = null;
  } else {
    clearSmartGuides();
  }
  const smartChanged = hadSmart || state.smartGuides.length > 0;
  if (pos === state.drag.origPos && !state.drag.moved && !altChanged && !smartChanged) return;
  if (pos !== state.drag.origPos) state.drag.moved = true;
  state.drag.previewPos = pos;
  const limit = guide.axis === 'x' ? w : h;
  if (isDup) {
    guide.pos = state.drag.origPos;
  } else {
    guide.pos = pos;
  }
  if (state.drag.moved) updateGuideCoordsText(guide.axis, pos, isDup, limit);
  rulersCtrl.setCursor(event.clientX, event.clientY);
  syncCanvasCursor();
  if (isDup || altChanged || smartChanged) {
    renderOverlay();
  } else {
    updateGuideVisualInPlace(guide);
  }
}

function onGuideWindowUp(event) {
  if (!state.drag || state.drag.kind !== 'guide' || state.drag.pointerId !== event.pointerId) return;
  finishDrag(event);
}

function hideStageMarquee() {
  if (stageMarqueeEl) stageMarqueeEl.hidden = true;
}

function updateStageMarquee(drag) {
  if (!stageMarqueeEl || !drag || !drag.startClient || !drag.currClient) return;
  const dist = Math.hypot(drag.currClient.x - drag.startClient.x, drag.currClient.y - drag.startClient.y);
  if (dist <= 2) {
    stageMarqueeEl.hidden = true;
    return;
  }
  const sr = canvasStageEl.getBoundingClientRect();
  const x1 = Math.max(0, Math.min(sr.width, drag.startClient.x - sr.left));
  const y1 = Math.max(0, Math.min(sr.height, drag.startClient.y - sr.top));
  const x2 = Math.max(0, Math.min(sr.width, drag.currClient.x - sr.left));
  const y2 = Math.max(0, Math.min(sr.height, drag.currClient.y - sr.top));
  stageMarqueeEl.style.left = `${roundNum(Math.min(x1, x2), 1)}px`;
  stageMarqueeEl.style.top = `${roundNum(Math.min(y1, y2), 1)}px`;
  stageMarqueeEl.style.width = `${roundNum(Math.abs(x2 - x1), 1)}px`;
  stageMarqueeEl.style.height = `${roundNum(Math.abs(y2 - y1), 1)}px`;
  stageMarqueeEl.hidden = false;
}

function detachMarqueeWindowListeners() {
  window.removeEventListener('pointermove', onMarqueeWindowMove);
  window.removeEventListener('pointerup', onMarqueeWindowUp);
  window.removeEventListener('pointercancel', onMarqueeWindowUp);
}

function onMarqueeWindowMove(event) {
  if (!state.drag || state.drag.kind !== 'marquee' || state.drag.pointerId !== event.pointerId) return;
  const rawPt = getCanvasCoords(event, { applySnap: false, clamp: false });
  cursorCoordsEl.textContent = `x: ${rawPt.x}, y: ${rawPt.y}`;
  state.drag.curr = rawPt;
  state.drag.currClient = { x: event.clientX, y: event.clientY };
  updateStageMarquee(state.drag);
  const box = {
    x: Math.min(state.drag.start.x, rawPt.x),
    y: Math.min(state.drag.start.y, rawPt.y),
    w: Math.abs(rawPt.x - state.drag.start.x),
    h: Math.abs(rawPt.y - state.drag.start.y),
  };
  const screenDist = Math.hypot(
    state.drag.currClient.x - state.drag.startClient.x,
    state.drag.currClient.y - state.drag.startClient.y
  );
  if (screenDist > 2) {
    state.drag.moved = true;
    const hitIds = expandIdsWithGroups(
      getActiveShapes(),
      getActiveShapes()
        .filter((s) => !s.hidden && !s.locked && boundsIntersect(getShapeBounds(s), box))
        .map((s) => s.id)
    );
    setSelection([...state.drag.baseIds, ...hitIds]);
    syncStyleControlsFromSelection();
    updateMeta();
    renderOverlay();
  }
}

function onMarqueeWindowUp(event) {
  if (!state.drag || state.drag.kind !== 'marquee' || state.drag.pointerId !== event.pointerId) return;
  finishDrag(event);
}

function beginMarquee(event) {
  event.preventDefault();
  if (state.editingTextId) {
    closeCanvasTextEditor();
  }
  const start = getCanvasCoords(event, { applySnap: false, clamp: false });
  state.vertexEditMode = false;
  state.selectedVertex = null;
  const baseIds = event.shiftKey ? [...state.selectedIds] : [];
  if (!event.shiftKey) clearSelection();
  state.drag = {
    kind: 'marquee',
    pointerId: event.pointerId,
    start,
    curr: start,
    startClient: { x: event.clientX, y: event.clientY },
    currClient: { x: event.clientX, y: event.clientY },
    baseIds,
    moved: false,
  };
  hideStageMarquee();
  window.addEventListener('pointermove', onMarqueeWindowMove);
  window.addEventListener('pointerup', onMarqueeWindowUp);
  window.addEventListener('pointercancel', onMarqueeWindowUp);
  syncStyleControlsFromSelection();
  updateMeta();
  renderOverlay();
}

function beginRulerGuideDrag(event, axis) {
  if (event.button !== 0 || state.mode === 'custom') return;
  event.preventDefault();
  if (!state.showGuides) {
    state.showGuides = true;
    syncGuidesButton();
  }
  const pt = getCanvasCoords(event, { applySnap: false, clamp: false });
  const initPos = roundNum(axis === 'x' ? pt.x : pt.y, 0);
  const newGuide = { id: createUniqueGuideId(state.userGuides), axis, pos: initPos };
  state.userGuides.push(newGuide);
  state.drag = {
    kind: 'guide',
    isNew: true,
    pointerId: event.pointerId,
    guideId: newGuide.id,
    axis,
    origPos: initPos,
    previewPos: initPos,
    altDuplicate: false,
    moved: true,
  };
  state.hoveredGuideId = newGuide.id;
  rulersCtrl.setCursor(event.clientX, event.clientY);
  syncCanvasCursor();
  window.addEventListener('pointermove', onGuideWindowMove);
  window.addEventListener('pointerup', onGuideWindowUp);
  window.addEventListener('pointercancel', onGuideWindowUp);
  renderOverlay();
}

if (rulerTopEl) rulerTopEl.addEventListener('pointerdown', (e) => beginRulerGuideDrag(e, 'y'));
if (rulerLeftEl) rulerLeftEl.addEventListener('pointerdown', (e) => beginRulerGuideDrag(e, 'x'));

canvasStageEl.addEventListener('pointermove', (event) => {
  if (state.showRulers && state.mode !== 'custom') {
    rulersCtrl.setCursor(event.clientX, event.clientY);
  }
});
canvasStageEl.addEventListener('pointerleave', () => {
  rulersCtrl.setCursor(null, null);
});

canvasStageEl.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || state.mode === 'custom') return;
  // Only handle clicks that actually originated on the blank stage backdrop
  // (avoids detached SVG child targets from overlayEl.innerHTML = '' bubbling here).
  if (event.target !== canvasStageEl) return;
  if (state.editingTextId) {
    closeCanvasTextEditor();
  }
  if (state.tool === 'select') {
    beginMarquee(event);
    return;
  }
  if (state.tool !== 'pen' && state.selectedIds.length > 0) {
    clearSelection();
    syncStyleControlsFromSelection();
    updateMeta();
    renderOverlay();
  }
});

function findVertexAt(shape, clientX, clientY, tolerancePx = 11) {
  if (!shape || shape.type !== 'path' || !overlayCtrl) return null;
  const map = overlayCtrl.getOverlayViewportMapping();
  let best = null;
  let bestDist = tolerancePx;
  const checkList = (pts, contourIndex) => {
    if (!pts) return;
    for (let i = 0; i < pts.length; i++) {
      const sx = map.offsetX + pts[i][0] * map.scale;
      const sy = map.offsetY + pts[i][1] * map.scale;
      const d = Math.hypot(clientX - sx, clientY - sy);
      if (d <= bestDist) {
        bestDist = d;
        best = { contourIndex, index: i };
      }
    }
  };
  checkList(shape.points, -1);
  if (shape.contours?.length) {
    for (let ci = 0; ci < shape.contours.length; ci++) {
      checkList(shape.contours[ci], ci);
    }
  }
  return best;
}

function findBezierHandleAt(shape, clientX, clientY, tolerancePx = 11) {
  if (!shape || shape.type !== 'path' || !overlayCtrl) return null;
  const map = overlayCtrl.getOverlayViewportMapping();
  const selV = state.selectedVertex;
  let best = null;
  let bestDist = tolerancePx;

  const checkRing = (pts, hList, closedRing, contourIndex) => {
    if (!pts || !hasBezierHandles(hList)) return;
    const n = pts.length;
    const visible = new Set();
    if (n <= 12) {
      for (let i = 0; i < n; i++) visible.add(i);
    } else if (selV && selV.contourIndex === contourIndex && selV.index >= 0 && selV.index < n) {
      visible.add(selV.index);
      if (closedRing || selV.index > 0) visible.add((selV.index - 1 + n) % n);
      if (closedRing || selV.index < n - 1) visible.add((selV.index + 1) % n);
    }
    for (const i of visible) {
      const h = hList[i];
      if (!h) continue;
      const vp = pts[i];
      for (const kind of ['in', 'out']) {
        const hp = h[kind];
        if (!hp || Math.hypot(hp[0] - vp[0], hp[1] - vp[1]) < 0.5 / map.scale) continue;
        const sx = map.offsetX + hp[0] * map.scale;
        const sy = map.offsetY + hp[1] * map.scale;
        const d = Math.hypot(clientX - sx, clientY - sy);
        if (d <= bestDist) {
          bestDist = d;
          best = { contourIndex, index: i, handleKind: kind };
        }
      }
    }
  };

  checkRing(shape.points, shape.handles || null, Boolean(shape.closed), -1);
  if (shape.contours?.length) {
    for (let ci = 0; ci < shape.contours.length; ci++) {
      checkRing(shape.contours[ci], shape.contourHandles?.[ci] || null, true, ci);
    }
  }
  return best;
}

function findInsertEdgeAt(shape, clientX, clientY, tolerancePx = 10) {
  if (!shape || shape.type !== 'path' || (shape.points || []).length < 2 || shape.points.length > 24 || !overlayCtrl) {
    return null;
  }
  const map = overlayCtrl.getOverlayViewportMapping();
  const pts = shape.points;
  const segCount = shape.closed ? pts.length : pts.length - 1;
  let best = null;
  let bestDist = tolerancePx;
  for (let i = 0; i < segCount; i++) {
    const nextIdx = (i + 1) % pts.length;
    const a = pts[i];
    const b = pts[nextIdx];
    const hA = shape.handles?.[i];
    const hB = shape.handles?.[nextIdx];
    let mx;
    let my;
    if (hA?.out || hB?.in) {
      const sp = splitCubicBezier(a, hA?.out || a, hB?.in || b, b, 0.5);
      mx = sp.mid[0];
      my = sp.mid[1];
    } else {
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 24 / map.scale) continue;
      mx = (a[0] + b[0]) / 2;
      my = (a[1] + b[1]) / 2;
    }
    const sx = map.offsetX + mx * map.scale;
    const sy = map.offsetY + my * map.scale;
    const d = Math.hypot(clientX - sx, clientY - sy);
    if (d <= bestDist) {
      bestDist = d;
      best = i;
    }
  }
  return best;
}

function deletePathVertex(shape, contourIndex, vIdx) {
  if (!shape || shape.type !== 'path') return null;
  if (contourIndex >= 0 && shape.contours?.[contourIndex]) {
    const nextContour = shape.contours[contourIndex].filter((_, i) => i !== vIdx);
    const keepMask = shape.contours.map((c, idx) => (idx === contourIndex ? nextContour.length >= 3 : c.length >= 3));
    const cleaned = [];
    const cleanedH = shape.contourHandles ? [] : null;
    for (let idx = 0; idx < shape.contours.length; idx++) {
      if (!keepMask[idx]) continue;
      const ptsArr = idx === contourIndex ? nextContour : shape.contours[idx];
      cleaned.push(ptsArr);
      if (cleanedH) {
        const rawH = shape.contourHandles[idx];
        const nextH =
          idx === contourIndex && Array.isArray(rawH)
            ? rawH.filter((_, i) => i !== vIdx)
            : rawH;
        cleanedH.push(cleanHandlesList(nextH, ptsArr.length) || null);
      }
    }
    const out = { ...shape };
    if (cleaned.length > 0) {
      out.contours = cleaned;
      const ch = cleanedH ? cleanContourHandles(cleanedH, cleaned) : undefined;
      if (ch) out.contourHandles = ch;
      else delete out.contourHandles;
    } else {
      delete out.contours;
      delete out.contourHandles;
    }
    return out;
  }
  const pts = shape.points || [];
  if (pts.length <= 1) return null;
  const nextPts = pts.filter((_, i) => i !== vIdx);
  const out = { ...shape, points: nextPts, closed: nextPts.length >= 3 ? shape.closed : false };
  if (shape.handles) {
    const nextH = cleanHandlesList(shape.handles.filter((_, i) => i !== vIdx), nextPts.length);
    if (nextH) out.handles = nextH;
    else delete out.handles;
  }
  return out;
}

function updatePathVertex(origShape, contourIndex, vIdx, x, y) {
  if (contourIndex >= 0 && origShape.contours?.[contourIndex]) {
    const oldPt = origShape.contours[contourIndex][vIdx];
    const dx = oldPt ? x - oldPt[0] : 0;
    const dy = oldPt ? y - oldPt[1] : 0;
    const nextContours = origShape.contours.map((c, ci) =>
      ci === contourIndex ? c.map((p, idx) => (idx === vIdx ? [x, y] : [...p])) : c.map((p) => [...p])
    );
    const out = { ...origShape, contours: nextContours };
    if (origShape.contourHandles?.[contourIndex]?.[vIdx]) {
      out.contourHandles = origShape.contourHandles.map((ch, ci) => {
        if (ci !== contourIndex || !ch) return ch ? cloneHandleList(ch) : null;
        return ch.map((h, idx) => {
          if (idx !== vIdx || !h) return h ? { in: h.in ? [...h.in] : null, out: h.out ? [...h.out] : null } : null;
          return {
            in: h.in ? [roundNum(h.in[0] + dx, 1), roundNum(h.in[1] + dy, 1)] : null,
            out: h.out ? [roundNum(h.out[0] + dx, 1), roundNum(h.out[1] + dy, 1)] : null,
          };
        });
      });
    }
    return out;
  }
  const oldPt = origShape.points[vIdx];
  const dx = oldPt ? x - oldPt[0] : 0;
  const dy = oldPt ? y - oldPt[1] : 0;
  const pts = origShape.points.map((p, idx) => (idx === vIdx ? [x, y] : [...p]));
  const out = { ...origShape, points: pts };
  if (origShape.handles?.[vIdx]) {
    out.handles = origShape.handles.map((h, idx) => {
      if (idx !== vIdx || !h) return h ? { in: h.in ? [...h.in] : null, out: h.out ? [...h.out] : null } : null;
      return {
        in: h.in ? [roundNum(h.in[0] + dx, 1), roundNum(h.in[1] + dy, 1)] : null,
        out: h.out ? [roundNum(h.out[0] + dx, 1), roundNum(h.out[1] + dy, 1)] : null,
      };
    });
  }
  return out;
}

function updateBezierHandle(origShape, contourIndex, vIdx, handleKind, x, y, breakPair = false) {
  const ringPts = contourIndex >= 0 ? origShape.contours?.[contourIndex] : origShape.points;
  const anchor = ringPts?.[vIdx];
  if (!anchor) return origShape;
  const oppKind = handleKind === 'in' ? 'out' : 'in';

  const applyToList = (list) => {
    const next = ringPts.map((_, i) => {
      const h = list?.[i];
      return h ? { in: h.in ? [...h.in] : null, out: h.out ? [...h.out] : null } : null;
    });
    const origH = list?.[vIdx] || null;
    const updated = {
      in: origH?.in ? [...origH.in] : null,
      out: origH?.out ? [...origH.out] : null,
    };
    updated[handleKind] = [roundNum(x, 1), roundNum(y, 1)];
    if (!breakPair && origH?.[oppKind]) {
      const oppLen = Math.hypot(origH[oppKind][0] - anchor[0], origH[oppKind][1] - anchor[1]);
      const dx = x - anchor[0];
      const dy = y - anchor[1];
      const len = Math.hypot(dx, dy);
      if (oppLen > 0.5 && len > 0.5) {
        updated[oppKind] = [
          roundNum(anchor[0] - (dx / len) * oppLen, 1),
          roundNum(anchor[1] - (dy / len) * oppLen, 1),
        ];
      }
    }
    next[vIdx] = updated;
    return cleanHandlesList(next, ringPts.length);
  };

  const out = cloneShape(origShape);
  if (contourIndex >= 0 && out.contours?.[contourIndex]) {
    const ch = out.contourHandles ? out.contourHandles.slice() : out.contours.map(() => null);
    ch[contourIndex] = applyToList(ch[contourIndex]) || null;
    const cleaned = cleanContourHandles(ch, out.contours);
    if (cleaned) out.contourHandles = cleaned;
    else delete out.contourHandles;
  } else {
    const nextH = applyToList(out.handles);
    if (nextH) out.handles = nextH;
    else delete out.handles;
  }
  return out;
}

function convertShapeToEditableCurve(shape) {
  if (!shape || (shape.type !== 'circle' && shape.type !== 'ellipse')) return null;
  const converted = ellipseOrCircleToBezierPath(shape);
  pushHistory();
  const shapes = getActiveShapes();
  const idx = shapes.findIndex((s) => s.id === shape.id);
  if (idx !== -1) shapes[idx] = converted;
  setSelection([converted.id]);
  state.vertexEditMode = true;
  state.selectedVertex = null;
  applyActiveChange({ run: true, previewShape: converted });
  return converted;
}

overlayEl.addEventListener('pointerdown', (event) => {
  if (event.button !== 0 || state.mode === 'custom') return;

  // Vertex & Bezier handle hits (direct target + generous coordinate fallback) take priority in edit mode
  if (state.tool === 'select' && state.vertexEditMode) {
    const selected = getSelectedShape();
    if (selected && selected.type === 'path') {
      const targetHandleEl = event.target?.closest?.('[data-handle-kind]');
      const hHit = targetHandleEl
        ? {
            contourIndex: Number(targetHandleEl.getAttribute('data-contour-index') ?? -1),
            index: Number(targetHandleEl.getAttribute('data-vertex-index')),
            handleKind: targetHandleEl.getAttribute('data-handle-kind'),
          }
        : findBezierHandleAt(selected, event.clientX, event.clientY, 11);

      if (hHit && Number.isFinite(hHit.index) && (hHit.handleKind === 'in' || hHit.handleKind === 'out')) {
        state.selectedVertex = { contourIndex: hHit.contourIndex, index: hHit.index };
        try {
          overlayEl.setPointerCapture(event.pointerId);
        } catch (_) {}
        state.drag = {
          kind: 'bezierHandle',
          pointerId: event.pointerId,
          contourIndex: hHit.contourIndex,
          index: hHit.index,
          handleKind: hHit.handleKind,
          origShape: cloneShape(selected),
          previewShape: cloneShape(selected),
          moved: false,
        };
        renderOverlay();
        return;
      }

      const targetVertexEl = event.target?.closest?.('[data-vertex-index]');
      const vHit = targetVertexEl
        ? {
            contourIndex: Number(targetVertexEl.getAttribute('data-contour-index') ?? -1),
            index: Number(targetVertexEl.getAttribute('data-vertex-index')),
          }
        : findVertexAt(selected, event.clientX, event.clientY, 11);

      if (vHit && Number.isFinite(vHit.index)) {
        if (event.altKey) {
          const updated = deletePathVertex(selected, vHit.contourIndex, vHit.index);
          if (updated) {
            pushHistory();
            const shapes = getActiveShapes();
            const idx = shapes.findIndex((s) => s.id === selected.id);
            if (idx !== -1) shapes[idx] = updated;
            state.selectedVertex = null;
            applyActiveChange({ previewShape: updated });
          }
          return;
        }
        state.selectedVertex = { contourIndex: vHit.contourIndex, index: vHit.index };
        try {
          overlayEl.setPointerCapture(event.pointerId);
        } catch (_) {}
        state.drag = {
          kind: 'vertex',
          pointerId: event.pointerId,
          contourIndex: vHit.contourIndex,
          index: vHit.index,
          origShape: cloneShape(selected),
          previewShape: cloneShape(selected),
          moved: false,
        };
        renderOverlay();
        return;
      }

      const targetInsertEl = event.target?.closest?.('[data-insert-edge]');
      const edgeIdx = targetInsertEl
        ? Number(targetInsertEl.getAttribute('data-insert-edge'))
        : findInsertEdgeAt(selected, event.clientX, event.clientY, 10);
      if (edgeIdx !== null && Number.isFinite(edgeIdx) && (selected.points || []).length >= 2) {
        const nextIdx = (edgeIdx + 1) % selected.points.length;
        const a = selected.points[edgeIdx];
        const b = selected.points[nextIdx];
        const nextPts = selected.points.map((p) => [...p]);
        const inserted = cloneShape(selected);
        const hA = inserted.handles?.[edgeIdx];
        const hB = inserted.handles?.[nextIdx];
        if (hA?.out || hB?.in) {
          const c1 = hA?.out || a;
          const c2 = hB?.in || b;
          const sp = splitCubicBezier(a, c1, c2, b, 0.5);
          const nextH = selected.points.map((_, i) => {
            const h = inserted.handles?.[i];
            return h ? { in: h.in ? [...h.in] : null, out: h.out ? [...h.out] : null } : null;
          });
          nextH[edgeIdx] = { in: nextH[edgeIdx]?.in || null, out: sp.leftOut };
          nextH[nextIdx] = { in: sp.rightIn, out: nextH[nextIdx]?.out || null };
          nextH.splice(edgeIdx + 1, 0, { in: sp.midIn, out: sp.midOut });
          nextPts.splice(edgeIdx + 1, 0, sp.mid);
          inserted.points = nextPts;
          inserted.handles = cleanHandlesList(nextH, nextPts.length);
        } else {
          const mx = roundNum((a[0] + b[0]) / 2, 0);
          const my = roundNum((a[1] + b[1]) / 2, 0);
          nextPts.splice(edgeIdx + 1, 0, [mx, my]);
          inserted.points = nextPts;
          if (inserted.handles) {
            inserted.handles.splice(edgeIdx + 1, 0, null);
          }
        }
        pushHistory();
        const shapes = getActiveShapes();
        const idx = shapes.findIndex((s) => s.id === selected.id);
        if (idx !== -1) shapes[idx] = inserted;
        state.selectedVertex = { contourIndex: -1, index: edgeIdx + 1 };
        try {
          overlayEl.setPointerCapture(event.pointerId);
        } catch (_) {}
        state.drag = {
          kind: 'vertex',
          pointerId: event.pointerId,
          contourIndex: -1,
          index: edgeIdx + 1,
          origShape: cloneShape(inserted),
          previewShape: cloneShape(inserted),
          moved: true,
        };
        renderOverlay();
        return;
      }
    }
  }

  const handleEl = state.tool === 'select' ? event.target?.closest?.('[data-handle]') : null;
  const handleAttr = handleEl?.getAttribute?.('data-handle');
  if (handleAttr) {
    const selectedShapes = getSelectedShapes();
    const isGroup = selectedShapes.length > 1;
    if (selectedShapes.length > 0) {
      try {
        overlayEl.setPointerCapture(event.pointerId);
      } catch (_) {}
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
        origShape: cloneShape(selected),
        previewShape: cloneShape(selected),
        moved: false,
      };
      return;
    }
  }

  // Existing manual guides are only draggable in Select tool so shape/draw tools can start right on a guide
  if (state.tool === 'select') {
    const attrId = event.target?.getAttribute?.('data-guide-id');
    const hitGuide =
      findUserGuideAt(event.clientX, event.clientY, 10) ||
      (attrId ? state.userGuides.find((g) => g.id === attrId) : null);
    if (hitGuide) {
      const prevHovered = state.hoveredGuideId;
      const isDup = Boolean(event.altKey);
      state.altPressed = isDup;
      state.drag = {
        kind: 'guide',
        pointerId: event.pointerId,
        guideId: hitGuide.id,
        axis: hitGuide.axis,
        origPos: hitGuide.pos,
        previewPos: hitGuide.pos,
        altDuplicate: isDup,
        moved: false,
      };
      state.hoveredGuideId = hitGuide.id;
      lastOverlayHover = { over: true, onHandle: false, onShape: false, guideId: hitGuide.id };
      syncCanvasCursor();
      try {
        overlayEl.setPointerCapture(event.pointerId);
      } catch (_) {}
      window.addEventListener('pointermove', onGuideWindowMove);
      window.addEventListener('pointerup', onGuideWindowUp);
      window.addEventListener('pointercancel', onGuideWindowUp);
      if (prevHovered !== hitGuide.id || isDup) renderOverlay();
      return;
    }
  }

  // Pen tool click-to-place anchor points (click start point to close polygon; Shift snaps 45°)
  if (state.tool === 'pen') {
    const bypassSnap = Boolean(event.ctrlKey || event.metaKey);
    let rawPt = getCanvasCoords(event, { applySnap: !bypassSnap });
    if (canSmartSnap(event)) {
      const snapped = snapPointToGuides(rawPt, [], {
        extraPoints: state.penDraft ? state.penDraft.points : [],
      });
      rawPt = { x: roundNum(snapped.x, 0), y: roundNum(snapped.y, 0) };
      state.smartGuides = snapped.guides;
      state.spacingGuides = [];
      state.smartHover = snapped.hover || null;
      state.smartReadout = null;
    } else {
      clearSmartGuides();
    }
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

  const bypassDownSnap = Boolean(event.ctrlKey || event.metaKey);
  let pt = getCanvasCoords(event, {
    applySnap: !bypassDownSnap && state.tool !== 'select' && state.tool !== 'pencil' && state.tool !== 'brush',
  });

  if (state.tool === 'select') {
    const hit = hitTestShapes(getActiveShapes(), pt.x, pt.y);
    if (!hit) {
      // Begin marquee box selection (window-tracked so it works seamlessly across canvas bounds)
      beginMarquee(event);
      return;
    }
    try {
      overlayEl.setPointerCapture(event.pointerId);
    } catch (_) {}

    state.altPressed = Boolean(event.altKey);
    const keyCandidateId =
      event.altKey && !event.shiftKey && state.selectedIds.length >= 2 && isSelected(hit.id)
        ? hit.id
        : null;

    if (!keyCandidateId) {
      const groupedIds = expandIdsWithGroups(getActiveShapes(), [hit.id]);
      if (event.shiftKey) {
        const allIn = groupedIds.every((id) => isSelected(id));
        if (allIn) {
          state.selectedIds = state.selectedIds.filter((id) => !groupedIds.includes(id));
          if (state.selectedIds.length !== 1) {
    state.vertexEditMode = false;
    state.selectedVertex = null;
  }
          if (!state.selectedIds.includes(state.keyObjectId)) state.keyObjectId = null;
        } else {
          setSelection([...state.selectedIds, ...groupedIds]);
        }
      } else if (!isSelected(hit.id)) {
        setSelection(groupedIds);
      }
    }
    syncStyleControlsFromSelection();
    updateMeta();

    const movingShapes = getSelectedShapes();
    if (movingShapes.length > 0 && isSelected(hit.id)) {
      lastOverlayHover = { over: true, onHandle: false, onShape: true, guideId: null };
      state.drag = {
        kind: 'move',
        pointerId: event.pointerId,
        start: pt,
        origShapes: movingShapes.map(cloneShape),
        previewShapes: movingShapes.map(cloneShape),
        altDuplicate: Boolean(event.altKey),
        keyCandidateId,
        moved: false,
      };
    } else {
      state.drag = null;
    }
    updateOverlayClass();
    renderOverlay();
    return;
  }

  if (state.editingTextId) {
    closeCanvasTextEditor();
  }

  if (state.tool === 'text') {
    try {
      overlayEl.setPointerCapture(event.pointerId);
    } catch (_) {}
    event.preventDefault();
    const style = currentStyleForTool('text');
    const shape = {
      id: nextShapeId(),
      type: 'text',
      text: 'TYPE',
      x: pt.x,
      y: pt.y,
      fontFamily: 'Inter',
      fontSize: 72,
      fontWeight: 700,
      letterSpacing: 0,
      lineHeight: 1.15,
      align: 'left',
      fill: style.fill ? [...style.fill] : [255, 255, 255],
      stroke: null,
      strokeWeight: 0,
    };
    pushHistory();
    getActiveShapes().push(shape);
    setSelection([shape.id]);
    state.tool = 'select';
    for (const btn of toolButtons) {
      btn.classList.toggle('active', btn.dataset.tool === 'select');
    }
    updateOverlayClass();
    openCanvasTextEditor(shape, { selectAll: true, recordUndo: false });
    return;
  }

  const style = currentStyleForTool(state.tool);
  try {
    overlayEl.setPointerCapture(event.pointerId);
  } catch (_) {}
  const isFreehandStart = state.tool === 'pencil' || state.tool === 'brush';
  if (!isFreehandStart && canSmartSnap(event)) {
    const snapped = snapPointToGuides(pt, []);
    pt = { x: roundNum(snapped.x, 0), y: roundNum(snapped.y, 0) };
    state.smartGuides = snapped.guides;
    state.spacingGuides = [];
    state.smartHover = snapped.hover || null;
    state.smartReadout = null;
  } else {
    clearSmartGuides();
  }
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
  if (initialPreview || state.smartGuides.length > 0) renderOverlay();
});

overlayEl.addEventListener('dblclick', (event) => {
  if (state.tool === 'pen' && state.penDraft) {
    finishPenDraft({ closed: false });
    return;
  }
  if (state.tool !== 'select') return;
  const attrId = event.target?.getAttribute?.('data-guide-id');
  const hitGuide =
    findUserGuideAt(event.clientX, event.clientY, 10) ||
    (attrId ? state.userGuides.find((g) => g.id === attrId) : null);
  if (hitGuide && !state.vertexEditMode) {
    state.userGuides = state.userGuides.filter((g) => g.id !== hitGuide.id);
    if (state.hoveredGuideId === hitGuide.id) state.hoveredGuideId = null;
    overlayEl.style.cursor = '';
    persistState();
    renderGuidesList();
    rulersCtrl.render();
    renderOverlay();
    return;
  }
  const pt = getCanvasCoords(event);
  const hit = hitTestShapes(getActiveShapes(), pt.x, pt.y);
  if (hit && hit.type === 'text') {
    event.preventDefault();
    openCanvasTextEditor(hit, { selectAll: false, recordUndo: true });
    return;
  }
  if (hit && (hit.type === 'circle' || hit.type === 'ellipse')) {
    event.preventDefault();
    convertShapeToEditableCurve(hit);
    return;
  }
  if (hit && hit.type === 'path') {
    if (state.vertexEditMode && state.selectedIds.length === 1 && state.selectedIds[0] === hit.id) {
      const vHit = findVertexAt(hit, event.clientX, event.clientY, 11);
      if (vHit) {
        const hList = vHit.contourIndex >= 0 ? hit.contourHandles?.[vHit.contourIndex] : hit.handles;
        const currH = hList?.[vHit.index];
        const updated =
          currH && (currH.in || currH.out)
            ? cornerPathShape(hit, vHit.contourIndex, vHit.index)
            : smoothPathShape(hit, vHit.contourIndex, vHit.index);
        pushHistory();
        const shapes = getActiveShapes();
        const idx = shapes.findIndex((s) => s.id === hit.id);
        if (idx !== -1) shapes[idx] = updated;
        state.selectedVertex = { contourIndex: vHit.contourIndex, index: vHit.index };
        applyActiveChange({ run: true, previewShape: updated });
        return;
      }
      state.vertexEditMode = false;
      state.selectedVertex = null;
    } else {
      setSelection([hit.id]);
      state.vertexEditMode = true;
      state.selectedVertex = null;
    }
    syncStyleControlsFromSelection();
    updateMeta();
    renderOverlay();
  }
});

overlayEl.addEventListener('contextmenu', (event) => {
  if (state.tool === 'pen' && state.penDraft) {
    event.preventDefault();
    undoPenPoint();
  }
});

overlayEl.addEventListener('pointermove', (event) => {
  state.altPressed = Boolean(event.altKey);
  const rawPt = getCanvasCoords(event, { applySnap: false });
  cursorCoordsEl.textContent = `x: ${rawPt.x}, y: ${rawPt.y}`;

  if (state.penDraft) {
    lastOverlayHover = { over: true, onHandle: false, onShape: false, guideId: null };
    syncCanvasCursor();
    const bypassSnap = Boolean(event.ctrlKey || event.metaKey);
    let snapPt = getCanvasCoords(event, { applySnap: !bypassSnap });
    if (canSmartSnap(event)) {
      const snapped = snapPointToGuides(snapPt, [], { extraPoints: state.penDraft.points });
      snapPt = { x: roundNum(snapped.x, 0), y: roundNum(snapped.y, 0) };
      state.smartGuides = snapped.guides;
      state.spacingGuides = [];
      state.smartHover = snapped.hover || null;
    } else {
      clearSmartGuides();
    }
    const first = state.penDraft.points[0];
    const last = state.penDraft.points[state.penDraft.points.length - 1];
    const nearClose =
      state.penDraft.points.length >= 3 && Math.hypot(snapPt.x - first[0], snapPt.y - first[1]) <= 16;
    state.penDraft.closingHover = nearClose;
    if (nearClose) {
      clearSmartGuides();
      state.smartHover = { x: first[0], y: first[1], role: 'anchor', label: 'close', kind: 'shape' };
    }
    state.penDraft.hover = nearClose ? { x: first[0], y: first[1] } : snapPenPoint(last, snapPt, event.shiftKey);
    if (!nearClose && state.smartGuidesEnabled && last && state.penDraft.hover) {
      const dx = state.penDraft.hover.x - last[0];
      const dy = state.penDraft.hover.y - last[1];
      const len = roundNum(Math.hypot(dx, dy), 0);
      if (len >= 2) {
        const ang = roundNum((Math.atan2(dy, dx) * 180) / Math.PI, 0);
        state.smartReadout = { x: state.penDraft.hover.x, y: state.penDraft.hover.y, text: `${len} px · ${ang}°` };
      } else {
        state.smartReadout = null;
      }
    } else {
      state.smartReadout = null;
    }
    renderOverlay();
    return;
  }

  if (!state.drag) {
    const onHandle = Boolean(
      event.target?.closest?.('[data-handle], [data-handle-kind], [data-vertex-index], [data-insert-edge]')
    );
    const hoveredGuide =
      !onHandle && state.tool === 'select' ? findUserGuideAt(event.clientX, event.clientY, 10) : null;
    const nextHoverId = hoveredGuide ? hoveredGuide.id : null;
    const hitShape =
      !hoveredGuide && !onHandle && state.tool === 'select'
        ? Boolean(hitTestShapes(getActiveShapes(), rawPt.x, rawPt.y))
        : false;
    lastOverlayHover = { over: true, onHandle, onShape: hitShape, guideId: nextHoverId };
    syncCanvasCursor();
    const isHoverSmartTool =
      !state.editingTextId &&
      !state.vertexEditMode &&
      (state.tool === 'pen' ||
        state.tool === 'rect' ||
        state.tool === 'ellipse' ||
        state.tool === 'circle' ||
        state.tool === 'line' ||
        state.tool === 'polygon' ||
        state.tool === 'star' ||
        state.tool === 'select');
    if (isHoverSmartTool && !hoveredGuide && !onHandle) {
      const prevKey = `${state.smartGuides.length}|${state.smartHover?.label || ''}|${state.smartHover?.x || ''}|${state.smartHover?.y || ''}`;
      if (canSmartSnap(event)) {
        const res = findHoverSmartTarget(rawPt, [], {
          includeAlignmentLines: state.tool !== 'select',
        });
        state.smartGuides = res.guides;
        state.spacingGuides = [];
        state.smartHover = res.hover;
        state.smartReadout = null;
      } else {
        clearSmartGuides();
      }
      const nextKey = `${state.smartGuides.length}|${state.smartHover?.label || ''}|${state.smartHover?.x || ''}|${state.smartHover?.y || ''}`;
      if (prevKey !== nextKey || nextHoverId !== state.hoveredGuideId) {
        state.hoveredGuideId = nextHoverId;
        renderOverlay();
        return;
      }
    } else if (state.smartGuides.length > 0 || state.spacingGuides.length > 0 || state.smartHover || state.smartReadout) {
      clearSmartGuides();
      renderOverlay();
      return;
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

  if (state.drag.kind === 'bezierHandle') {
    const bypassSnap = Boolean(event.ctrlKey || event.metaKey);
    let pt = getCanvasCoords(event, { applySnap: !bypassSnap });
    const ci = state.drag.contourIndex ?? -1;
    if (canSmartSnap(event)) {
      const snapped = snapPointToGuides(pt, [state.drag.origShape.id]);
      pt = { x: roundNum(snapped.x, 1), y: roundNum(snapped.y, 1) };
      state.smartGuides = snapped.guides;
      state.spacingGuides = [];
      state.smartHover = snapped.hover || null;
      state.smartReadout = {
        x: pt.x,
        y: pt.y,
        text: event.altKey ? `corner · ${roundNum(pt.x, 0)}, ${roundNum(pt.y, 0)}` : `x: ${roundNum(pt.x, 0)}  y: ${roundNum(pt.y, 0)}`,
      };
    } else {
      clearSmartGuides();
    }
    const origHList = ci >= 0 ? state.drag.origShape.contourHandles?.[ci] : state.drag.origShape.handles;
    const origHPt = origHList?.[state.drag.index]?.[state.drag.handleKind];
    if (!origHPt || Math.hypot(pt.x - origHPt[0], pt.y - origHPt[1]) >= 0.5) {
      state.drag.moved = true;
    }
    state.drag.previewShape = updateBezierHandle(
      state.drag.origShape,
      ci,
      state.drag.index,
      state.drag.handleKind,
      pt.x,
      pt.y,
      Boolean(event.altKey)
    );
    renderOverlay();
    return;
  }

  if (state.drag.kind === 'vertex') {
    const bypassSnap = Boolean(event.ctrlKey || event.metaKey);
    let pt = getCanvasCoords(event, { applySnap: !bypassSnap });
    const ci = state.drag.contourIndex ?? -1;
    if (canSmartSnap(event)) {
      const siblingPts = [];
      if (ci >= 0 && state.drag.origShape.contours?.[ci]) {
        state.drag.origShape.contours[ci].forEach((p, idx) => {
          if (idx !== state.drag.index) siblingPts.push(p);
        });
        (state.drag.origShape.points || []).forEach((p) => siblingPts.push(p));
      } else {
        state.drag.origShape.points.forEach((p, idx) => {
          if (idx !== state.drag.index) siblingPts.push(p);
        });
      }
      const snapped = snapPointToGuides(pt, [state.drag.origShape.id], { extraPoints: siblingPts });
      pt = { x: roundNum(snapped.x, 0), y: roundNum(snapped.y, 0) };
      state.smartGuides = snapped.guides;
      state.spacingGuides = [];
      state.smartHover = snapped.hover || null;
      state.smartReadout = { x: pt.x, y: pt.y, text: `x: ${pt.x}  y: ${pt.y}` };
    } else {
      clearSmartGuides();
    }
    const origArr = ci >= 0 ? state.drag.origShape.contours?.[ci] : state.drag.origShape.points;
    const origPt = origArr?.[state.drag.index];
    if (!origPt || Math.hypot(pt.x - origPt[0], pt.y - origPt[1]) >= 1) {
      state.drag.moved = true;
    }
    state.drag.previewShape = updatePathVertex(state.drag.origShape, ci, state.drag.index, pt.x, pt.y);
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
    const bypassSnap = Boolean(event.ctrlKey || event.metaKey);
    let pt = getCanvasCoords(event, { applySnap: !bypassSnap });
    const b = state.drag.origBounds;
    const h = state.drag.handle;
    const hasW = h.includes('w');
    const hasE = h.includes('e');
    const hasN = h.includes('n');
    const hasS = h.includes('s');
    if (canSmartSnap(event)) {
      const excludeIds = state.drag.origShapes.map((s) => s.id);
      const snapped = snapPointToGuides(pt, excludeIds, {
        snapX: hasE || hasW,
        snapY: hasN || hasS,
      });
      pt = { x: snapped.x, y: snapped.y };
      state.smartGuides = snapped.guides;
      state.spacingGuides = [];
      state.smartHover = snapped.hover || null;
      state.smartReadout = null;
    } else {
      clearSmartGuides();
    }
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
    const bypassSnap = Boolean(event.ctrlKey || event.metaKey);
    let pt = getCanvasCoords(event, { applySnap: !bypassSnap });
    const unrotated = !(Number(state.drag.origShape.rotation) || 0);
    const h = state.drag.handle;
    const isLineHandle = h === 'p1' || h === 'p2';
    if (unrotated && canSmartSnap(event)) {
      const snapped = snapPointToGuides(pt, [state.drag.origShape.id], {
        snapX: isLineHandle || h.includes('e') || h.includes('w'),
        snapY: isLineHandle || h.includes('n') || h.includes('s'),
      });
      pt = { x: snapped.x, y: snapped.y };
      state.smartGuides = snapped.guides;
      state.spacingGuides = [];
      state.smartHover = snapped.hover || null;
      state.smartReadout = null;
    } else {
      clearSmartGuides();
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
    // Handled by window-level pointermove listener for smooth tracking outside the canvas frame
    return;
  }

  if (state.drag.kind === 'move') {
    state.drag.altDuplicate = Boolean(event.altKey);
    syncCanvasCursor();
    const bypassSnap = Boolean(event.ctrlKey || event.metaKey);
    let dx = rawPt.x - state.drag.start.x;
    let dy = rawPt.y - state.drag.start.y;
    if (state.snapToGrid && !bypassSnap) {
      const grid = resolveGridSpacing(state.gridStep, state.model.width, state.model.height);
      dx = Math.round(dx / grid.stepX) * grid.stepX;
      dy = Math.round(dy / grid.stepY) * grid.stepY;
    }
    const moveDeadZone = 3 / Math.max(0.2, overlayCtrl?.getOverlayStrokeScale?.() || 1);
    if (Math.hypot(dx, dy) > moveDeadZone) state.drag.moved = true;
    let movedShapes = state.drag.origShapes.map((s) => translateShape(s, dx, dy));
    if (canSmartSnap(event)) {
      const cb = getCombinedBounds(movedShapes);
      const excludeIds = state.drag.origShapes.map((s) => s.id);
      const snap = computeSmartSnap(cb, excludeIds);
      state.smartGuides = snap.guides;
      state.spacingGuides = snap.spacingGuides || [];
      state.smartHover = snap.hover || null;
      if (snap.dx !== 0 || snap.dy !== 0) {
        movedShapes = movedShapes.map((s) => translateShape(s, snap.dx, snap.dy));
        dx += snap.dx;
        dy += snap.dy;
      }
    } else {
      clearSmartGuides();
    }
    if (state.smartGuidesEnabled && state.drag.moved) {
      const sx = roundNum(dx, 0);
      const sy = roundNum(dy, 0);
      state.smartReadout = {
        x: rawPt.x,
        y: rawPt.y,
        text: `dX: ${sx >= 0 ? '+' : ''}${sx}  dY: ${sy >= 0 ? '+' : ''}${sy}`,
      };
    } else {
      state.smartReadout = null;
    }
    state.drag.previewShapes = movedShapes;
    renderOverlay();
    return;
  }

  if (state.drag.kind === 'draw') {
    const isFreehand = state.drag.tool === 'pencil' || state.drag.tool === 'brush';
    const bypassSnap = Boolean(event.ctrlKey || event.metaKey);
    let pt = getCanvasCoords(event, { applySnap: !isFreehand && !bypassSnap });
    if (!isFreehand && canSmartSnap(event)) {
      const snapped = snapPointToGuides(pt, []);
      pt = { x: roundNum(snapped.x, 0), y: roundNum(snapped.y, 0) };
      state.smartGuides = snapped.guides;
      state.spacingGuides = [];
      state.smartHover = snapped.hover || null;
    } else {
      clearSmartGuides();
    }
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
    if (!isFreehand && state.smartGuidesEnabled && state.drag.preview) {
      const p = state.drag.preview;
      if (p.type === 'rect' || p.type === 'ellipse') {
        state.smartReadout = { x: pt.x, y: pt.y, text: `W: ${roundNum(p.w, 0)}  H: ${roundNum(p.h, 0)}` };
      } else if (p.type === 'circle') {
        state.smartReadout = { x: pt.x, y: pt.y, text: `Ø: ${roundNum(p.d, 0)}` };
      } else if (p.type === 'line') {
        const ldx = p.x2 - p.x1;
        const ldy = p.y2 - p.y1;
        const len = roundNum(Math.hypot(ldx, ldy), 0);
        const ang = roundNum((Math.atan2(ldy, ldx) * 180) / Math.PI, 0);
        state.smartReadout = { x: pt.x, y: pt.y, text: `${len} px · ${ang}°` };
      } else {
        state.smartReadout = null;
      }
    } else {
      state.smartReadout = null;
    }
    renderOverlay();
  }
});

function finishDrag(event) {
  if (!state.drag || (event && state.drag.pointerId !== event.pointerId)) return;
  const drag = state.drag;
  state.drag = null;
  clearSmartGuides();
  state.guides = { x: null, y: null };
  updateOverlayClass();

  if (drag.kind === 'guide') {
    detachGuideWindowListeners();
    const cancelled = event?.type === 'pointercancel';
    const isDup = cancelled || drag.isNew ? false : event ? Boolean(event.altKey) : Boolean(drag.altDuplicate);
    const guide = state.userGuides.find((g) => g.id === drag.guideId);
    if (cancelled) {
      if (drag.isNew && guide) {
        state.userGuides = state.userGuides.filter((g) => g.id !== guide.id);
      } else if (guide && Number.isFinite(drag.origPos)) {
        guide.pos = drag.origPos;
      }
      syncCanvasCursor();
      renderGuidesList();
      rulersCtrl.render();
      renderOverlay();
      return;
    }
    if (!drag.moved) {
      syncCanvasCursor();
      rulersCtrl.render();
      renderOverlay();
      return;
    }
    const { width: w, height: h } = getDisplaySize();
    if (guide) {
      const limit = guide.axis === 'x' ? w : h;
      const finalPos = Number.isFinite(drag.previewPos) ? drag.previewPos : guide.pos;
      if (isDup) {
        guide.pos = drag.origPos;
        if (finalPos > 0 && finalPos < limit && Math.abs(finalPos - drag.origPos) >= 1) {
          const newGuide = { id: createUniqueGuideId(state.userGuides), axis: guide.axis, pos: finalPos };
          state.userGuides.push(newGuide);
          state.selectedGuideIds = [newGuide.id];
          state.hoveredGuideId = newGuide.id;
          lastOverlayHover = { ...lastOverlayHover, guideId: newGuide.id };
        }
      } else {
        guide.pos = finalPos;
        if (finalPos <= 0 || finalPos >= limit) {
          state.userGuides = state.userGuides.filter((g) => g.id !== guide.id);
          if (state.hoveredGuideId === guide.id) state.hoveredGuideId = null;
          if (lastOverlayHover.guideId === guide.id) lastOverlayHover.guideId = null;
        }
      }
    }
    syncCanvasCursor();
    persistState();
    renderGuidesList();
    rulersCtrl.render();
    renderOverlay();
    return;
  }

  if (drag.kind === 'marquee') {
    detachMarqueeWindowListeners();
    hideStageMarquee();
    if (event?.type === 'pointercancel') {
      setSelection(drag.baseIds || []);
    }
    syncStyleControlsFromSelection();
    updateMeta();
    renderOverlay();
    return;
  }

  if (drag.kind === 'move' || drag.kind === 'rotate' || drag.kind === 'groupResize') {
    const isDupMove =
      drag.kind === 'move' &&
      event?.type !== 'pointercancel' &&
      (event ? Boolean(event.altKey) : Boolean(drag.altDuplicate));
    syncCanvasCursor();
    if (drag.kind === 'move' && !drag.moved && drag.keyCandidateId) {
      state.keyObjectId = drag.keyCandidateId;
      state.alignTo = 'key';
      syncStyleControlsFromSelection();
      updateMeta();
      renderOverlay();
      return;
    }
    if (isDupMove && drag.moved && drag.previewShapes?.length) {
      pushHistory();
      const shapes = getActiveShapes();
      const newCopies = cloneShapesWithNewIds(drag.previewShapes, shapes);
      for (const copy of newCopies) shapes.push(copy);
      setSelection(newCopies.map((c) => c.id));
      applyActiveChange({ previewShape: newCopies.length === 1 ? newCopies[0] : null });
      return;
    }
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

  if (drag.kind === 'resize' || drag.kind === 'vertex' || drag.kind === 'bezierHandle') {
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
overlayEl.addEventListener('pointerenter', (event) => {
  state.altPressed = Boolean(event.altKey);
  lastOverlayHover = { ...lastOverlayHover, over: true };
  syncCanvasCursor();
});
overlayEl.addEventListener('pointerleave', () => {
  lastOverlayHover = { over: false, onHandle: false, onShape: false, guideId: null };
  if (!state.drag) {
    cursorCoordsEl.textContent = 'x: —, y: —';
    syncCanvasCursor();
    let needsRender = false;
    if (state.hoveredGuideId !== null) {
      state.hoveredGuideId = null;
      needsRender = true;
    }
    if (state.brushCursor !== null) {
      state.brushCursor = null;
      needsRender = true;
    }
    if (state.smartGuides.length > 0 || state.spacingGuides.length > 0 || state.smartHover || state.smartReadout) {
      clearSmartGuides();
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
  clearSmartGuides();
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
  btnGrid.title = state.showGrid ? 'Hide grid overlay' : 'Show grid overlay';
  renderOverlay();
});

if (btnToggleGuidesPanel && inspectorGuidesBody) {
  btnToggleGuidesPanel.addEventListener('click', () => {
    const isOpen = btnToggleGuidesPanel.getAttribute('aria-expanded') !== 'false';
    btnToggleGuidesPanel.setAttribute('aria-expanded', String(!isOpen));
    inspectorGuidesBody.hidden = isOpen;
  });
}

btnSnap.addEventListener('click', () => {
  state.snapToGrid = !state.snapToGrid;
  btnSnap.setAttribute('aria-pressed', String(state.snapToGrid));
});

function syncSmartGuidesButton() {
  if (!btnSmartGuides) return;
  btnSmartGuides.setAttribute('aria-pressed', String(state.smartGuidesEnabled));
  btnSmartGuides.title = state.smartGuidesEnabled
    ? 'Turn off Smart guides (anchor, center, path, intersect, spacing; hold Ctrl/Cmd while dragging to bypass)'
    : 'Turn on Smart guides (anchor, center, path, intersect, spacing; hold Ctrl/Cmd while dragging to bypass)';
}

if (btnSmartGuides) {
  btnSmartGuides.addEventListener('click', () => {
    state.smartGuidesEnabled = !state.smartGuidesEnabled;
    if (!state.smartGuidesEnabled) clearSmartGuides();
    syncSmartGuidesButton();
    persistState();
    renderOverlay();
  });
}

function syncGuidesButton() {
  btnGuides.setAttribute('aria-pressed', String(state.showGuides));
  btnGuides.title = state.showGuides
    ? 'Hide manual guides (Alt+drag a guide to duplicate)'
    : 'Show manual guides (Alt+drag a guide to duplicate)';
}

function syncRulersButton() {
  if (!btnRulers) return;
  btnRulers.setAttribute('aria-pressed', String(state.showRulers));
  btnRulers.title = state.showRulers
    ? 'Hide top and left pixel rulers'
    : 'Show top and left pixel rulers';
}

if (btnRulers) {
  btnRulers.addEventListener('click', () => {
    state.showRulers = !state.showRulers;
    syncRulersButton();
    persistState();
    rulersCtrl.render();
    fitSketchFrame();
  });
}

btnGuides.addEventListener('click', () => {
  state.showGuides = !state.showGuides;
  syncGuidesButton();
  persistState();
  rulersCtrl.render();
  renderOverlay();
});

btnClearGuides.addEventListener('click', () => {
  state.userGuides = [];
  state.selectedGuideIds = [];
  state.keyGuideId = null;
  if (state.alignTo === 'guides') state.alignTo = 'canvas';
  persistState();
  renderGuidesList();
  syncStyleControlsFromSelection();
  rulersCtrl.render();
  renderOverlay();
});

function syncGridWarning(rawOverride = null) {
  const stepVal = rawOverride !== null ? rawOverride : state.gridStep;
  const grid = resolveGridSpacing(stepVal, state.model.width, state.model.height);
  if (gridStepWrapEl) {
    gridStepWrapEl.classList.toggle('is-adjusted', grid.adjusted);
  }
  if (gridWarningEl) {
    gridWarningEl.hidden = !grid.adjusted;
    gridWarningEl.textContent = grid.adjusted ? grid.warning : '';
  }
}

function closeGridStepMenu() {
  if (!gridStepMenuEl || gridStepMenuEl.hidden) return;
  gridStepMenuEl.hidden = true;
  if (btnGridPresetsEl) btnGridPresetsEl.setAttribute('aria-expanded', 'false');
}

function renderGridStepMenu() {
  if (!gridStepMenuEl) return;
  const w = Math.round(Number(state.model.width) || 800);
  const h = Math.round(Number(state.model.height) || 600);
  const presets = getAdaptiveGridPresets(w, h, 8);
  gridStepMenuEl.innerHTML = '';
  const head = document.createElement('div');
  head.className = 'grid-step-menu-head';
  head.textContent = `Adaptive · ${w}×${h}`;
  gridStepMenuEl.appendChild(head);
  for (const preset of presets) {
    const opt = document.createElement('button');
    opt.type = 'button';
    opt.className = 'grid-step-option';
    opt.setAttribute('role', 'option');
    const isActive = Number(state.gridStep) === preset.step;
    opt.classList.toggle('active', isActive);
    opt.setAttribute('aria-selected', String(isActive));

    const valSpan = document.createElement('span');
    valSpan.textContent = `${preset.step} px`;
    const cellsSpan = document.createElement('span');
    cellsSpan.className = 'grid-preset-cells';
    cellsSpan.textContent = `${preset.cols}×${preset.rows}`;

    opt.append(valSpan, cellsSpan);
    opt.addEventListener('click', () => {
      state.gridStep = preset.step;
      gridStepEl.value = String(preset.step);
      persistState();
      syncGridWarning();
      closeGridStepMenu();
      renderOverlay();
    });
    gridStepMenuEl.appendChild(opt);
  }
}

if (btnGridPresetsEl && gridStepMenuEl) {
  btnGridPresetsEl.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = !gridStepMenuEl.hidden;
    if (open) {
      closeGridStepMenu();
    } else {
      renderGridStepMenu();
      gridStepMenuEl.hidden = false;
      btnGridPresetsEl.setAttribute('aria-expanded', 'true');
    }
  });
}

document.addEventListener('pointerdown', (event) => {
  if (gridStepMenuEl && !gridStepMenuEl.hidden && guidesGridComboEl && !guidesGridComboEl.contains(event.target)) {
    closeGridStepMenu();
  }
});

gridStepEl.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && gridStepMenuEl && !gridStepMenuEl.hidden) {
    event.preventDefault();
    event.stopPropagation();
    closeGridStepMenu();
  } else if (event.key === 'Enter') {
    closeGridStepMenu();
  }
});

gridStepEl.addEventListener('input', () => {
  const raw = Number(gridStepEl.value);
  if (!Number.isFinite(raw) || raw <= 0) return;
  const rounded = Math.min(4000, Math.round(raw));
  state.gridStep = rounded;
  syncGridWarning(rounded);
  if (gridStepMenuEl && !gridStepMenuEl.hidden) renderGridStepMenu();
  renderOverlay();
});

gridStepEl.addEventListener('change', () => {
  const raw = Number(gridStepEl.value);
  if (!Number.isFinite(raw) || raw <= 0) {
    gridStepEl.value = String(state.gridStep);
    syncGridWarning();
    return;
  }
  state.gridStep = Math.min(4000, Math.round(raw));
  gridStepEl.value = String(state.gridStep);
  persistState();
  syncGridWarning();
  if (gridStepMenuEl && !gridStepMenuEl.hidden) renderGridStepMenu();
  renderOverlay();
});

function resizeCanvas(w, h) {
  const width = Math.max(50, Math.min(4000, Math.round(Number(w) || 800)));
  const height = Math.max(50, Math.min(4000, Math.round(Number(h) || 600)));
  pushHistory();
  state.model.width = width;
  state.model.height = height;
  if (gridStepMenuEl && !gridStepMenuEl.hidden) renderGridStepMenu();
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

if (btnGenClear) {
  btnGenClear.addEventListener('click', () => {
    if (state.mode !== 'custom') return;
    const disp = getDisplaySize();
    const w = Math.max(50, roundNum(disp.width, 0) || 1000);
    const h = Math.max(50, roundNum(disp.height, 0) || 1000);
    const blankCode = [
      'function setup() {',
      `  createCanvas(${w}, ${h});`,
      '  noLoop();',
      '}',
      '',
      'function draw() {',
      '  background(0);',
      '}',
      '',
    ].join('\n');
    pushHistory();
    state.generativeCode = blankCode;
    state.overlayShapes = [];
    clearSelection();
    state.penDraft = null;
    jsEditor.setValue(blankCode, { silent: true });
    updateFrameDimensions();
    updateMeta();
    setSyncStatus();
    persistState();
    runSketch(blankCode);
    showToast('Cleared generative canvas. Press Ctrl/Cmd+Z to undo.', 'custom', 3600);
  });
}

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
  requestAnimationFrame(() => rulersCtrl?.render());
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

// File Open/Save/Drop moved to src/file-io.js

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
  shortcutsModalCloseBtn.focus();
}

function closeShortcutsModal() {
  shortcutsModalEl.hidden = true;
}

btnShortcuts.addEventListener('click', openShortcutsModal);
shortcutsModalCloseBtn.addEventListener('click', closeShortcutsModal);
shortcutsModalEl.addEventListener('click', (event) => {
  if (event.target === shortcutsModalEl) closeShortcutsModal();
});

// Random Color Generator moved to src/palette.js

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

// parseStrictHex & bindHexInput moved to src/inspector.js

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
  if (!state.vertexEditMode) state.selectedVertex = null;
  syncInspector();
  updateMeta();
  renderOverlay();
});

btnSmoothPts?.addEventListener('click', () => {
  const shape = getSelectedShape();
  if (!shape || shape.type !== 'path') return;
  const selV = state.selectedVertex;
  const updated = selV
    ? smoothPathShape(shape, selV.contourIndex, selV.index)
    : smoothPathShape(shape, -1, -1);
  pushHistory();
  const shapes = getActiveShapes();
  const idx = shapes.findIndex((s) => s.id === shape.id);
  if (idx !== -1) shapes[idx] = updated;
  if (!selV && (updated.points || []).length > 12) {
    state.selectedVertex = { contourIndex: -1, index: 0 };
  }
  applyActiveChange({ run: true, previewShape: updated });
});

btnCornerPts?.addEventListener('click', () => {
  const shape = getSelectedShape();
  if (!shape || shape.type !== 'path') return;
  const selV = state.selectedVertex;
  const updated = selV
    ? cornerPathShape(shape, selV.contourIndex, selV.index)
    : cornerPathShape(shape, -1, -1);
  pushHistory();
  const shapes = getActiveShapes();
  const idx = shapes.findIndex((s) => s.id === shape.id);
  if (idx !== -1) shapes[idx] = updated;
  applyActiveChange({ run: true, previewShape: updated });
});

btnEditCurve?.addEventListener('click', () => {
  const shape = getSelectedShape();
  if (!shape || (shape.type !== 'circle' && shape.type !== 'ellipse')) return;
  convertShapeToEditableCurve(shape);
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

if (inspOpacity) {
  inspOpacity.addEventListener('input', () => {
    const pct = Math.max(0, Math.min(100, Number(inspOpacity.value)));
    if (inspOpacityVal) inspOpacityVal.textContent = `${pct}%`;
    mutateSelectedStyle((s) => {
      if (pct >= 100) delete s.opacity;
      else s.opacity = Math.round(pct);
    }, false);
  });
}

inspFillEnabled.addEventListener('change', () => {
  mutateSelectedStyle((s) => {
    if (s.type === 'line') return;
    if (inspFillEnabled.checked) {
      s.fill = hexToRgb(inspFillColor.value);
    } else {
      s.fill = null;
      delete s.gradient;
    }
  });
});

const GRADIENT_PRESETS = [
  { name: 'Sunset', stops: [{ pos: 0, color: '#ff5f6d' }, { pos: 1, color: '#ffc371' }], angle: 0 },
  { name: 'Cyber', stops: [{ pos: 0, color: '#f72585' }, { pos: 0.5, color: '#7209b7' }, { pos: 1, color: '#4cc9f0' }], angle: 45 },
  { name: 'Acid', stops: [{ pos: 0, color: '#b8f2e6' }, { pos: 0.5, color: '#caffbf' }, { pos: 1, color: '#fdffb6' }], angle: 45 },
  { name: 'Noir', stops: [{ pos: 0, color: '#f8f9fa' }, { pos: 0.5, color: '#495057' }, { pos: 1, color: '#0d0d0d' }], angle: 90 },
  { name: 'Peach', stops: [{ pos: 0, color: '#ff9a9e' }, { pos: 1, color: '#fecfef' }], angle: 45 },
  { name: 'Ocean', stops: [{ pos: 0, color: '#2193b0' }, { pos: 1, color: '#6dd5ed' }], angle: 90 },
  { name: 'Flame', stops: [{ pos: 0, color: '#e0475b' }, { pos: 0.55, color: '#f59e0b' }, { pos: 1, color: '#fde047' }], angle: 0 },
  { name: 'Vapor', stops: [{ pos: 0, color: '#a855f7' }, { pos: 0.5, color: '#ec4899' }, { pos: 1, color: '#38bdf8' }], angle: 135 },
];

function syncGradientFromStops(g, stops) {
  const sorted = stops
    .map((st) => ({ pos: Math.max(0, Math.min(1, roundNum(st.pos, 3))), color: st.color }))
    .sort((a, b) => a.pos - b.pos);
  return {
    ...g,
    stops: sorted,
    from: sorted[0].color,
    to: sorted[sorted.length - 1].color,
  };
}

function interpolateStopColor(stops, pos) {
  const sorted = [...stops].sort((a, b) => a.pos - b.pos);
  if (pos <= sorted[0].pos) return sorted[0].color;
  if (pos >= sorted[sorted.length - 1].pos) return sorted[sorted.length - 1].color;
  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (pos >= a.pos && pos <= b.pos) {
      const t = (pos - a.pos) / Math.max(0.001, b.pos - a.pos);
      const ca = hexToRgb(a.color) || [224, 71, 91];
      const cb = hexToRgb(b.color) || [77, 166, 255];
      return rgbToHex([
        Math.round(ca[0] + (cb[0] - ca[0]) * t),
        Math.round(ca[1] + (cb[1] - ca[1]) * t),
        Math.round(ca[2] + (cb[2] - ca[2]) * t),
      ]);
    }
  }
  return sorted[0].color;
}

if (gradPresetsGrid) {
  gradPresetsGrid.innerHTML = '';
  for (const preset of GRADIENT_PRESETS) {
    const tile = document.createElement('button');
    tile.type = 'button';
    tile.className = 'grad-preset-tile';
    tile.title = `${preset.name} gradient`;
    tile.setAttribute('aria-label', `${preset.name} gradient`);
    tile.style.background = formatCssGradient({ type: 'linear', angle: preset.angle, stops: preset.stops });
    tile.addEventListener('click', () => {
      state.selectedGradStopIdx = 0;
      mutateSelectedStyle((s) => {
        if (s.type === 'line') return;
        const type = s.gradient?.type || 'linear';
        s.fill = hexToRgb(preset.stops[0].color) || [224, 71, 91];
        s.gradient = syncGradientFromStops({ type, angle: preset.angle }, preset.stops.map((st) => ({ ...st })));
      });
    });
    gradPresetsGrid.appendChild(tile);
  }
}

for (const btn of fillModeBtns) {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.fillMode;
    mutateSelectedStyle((s) => {
      if (s.type === 'line') return;
      if (mode === 'solid') {
        if (s.gradient) {
          const st = getGradientStops(s.gradient);
          s.fill = hexToRgb(st[0]?.color || s.gradient.from) || s.fill || hexToRgb(inspFillColor.value);
          delete s.gradient;
        }
      } else {
        const baseStops = s.gradient
          ? getGradientStops(s.gradient)
          : (() => {
              const from = s.fill ? rgbToHex(s.fill) : inspFillColor.value;
              const to = from.toLowerCase() === '#4da6ff' ? '#e0475b' : '#4da6ff';
              return [{ pos: 0, color: from }, { pos: 1, color: to }];
            })();
        s.fill = hexToRgb(baseStops[0].color) || [224, 71, 91];
        s.gradient = syncGradientFromStops(
          { type: mode, angle: s.gradient?.angle != null ? s.gradient.angle : 45 },
          baseStops
        );
      }
    });
  });
}

if (gradBarWrap && gradStopsLayer) {
  let gradDrag = null;
  const getBarPct = (clientX) => {
    const rect = gradBarWrap.getBoundingClientRect();
    return Math.max(0, Math.min(1, roundNum((clientX - rect.left) / Math.max(1, rect.width), 3)));
  };

  gradBarWrap.addEventListener('pointerdown', (e) => {
    const selected = getSelectedShapes().find((s) => s.type !== 'line' && s.gradient);
    if (!selected) return;
    const handle = e.target.closest?.('.grad-stop-handle');
    if (handle) {
      e.preventDefault();
      const idx = Number(handle.dataset.stopIndex);
      state.selectedGradStopIdx = idx;
      const origStops = getGradientStops(selected.gradient);
      gradDrag = { pointerId: e.pointerId, moved: false, origStops, stopRef: origStops[idx] };
      gradBarWrap.setPointerCapture(e.pointerId);
      syncInspector();
      return;
    }
    const stops = getGradientStops(selected.gradient);
    if (stops.length >= 5) {
      showToast('Max 5 gradient stops.', 'synced', 1500);
      return;
    }
    const pos = getBarPct(e.clientX);
    const color = interpolateStopColor(stops, pos);
    const newStop = { pos, color };
    const nextStops = [...stops, newStop].sort((a, b) => a.pos - b.pos);
    state.selectedGradStopIdx = nextStops.indexOf(newStop);
    mutateSelectedStyle((s) => {
      if (s.type !== 'line' && s.gradient) {
        s.gradient = syncGradientFromStops(s.gradient, nextStops);
      }
    });
  });

  gradBarWrap.addEventListener('pointermove', (e) => {
    if (!gradDrag || gradDrag.pointerId !== e.pointerId) return;
    const pos = getBarPct(e.clientX);
    if (!gradDrag.moved) {
      pushHistory();
      gradDrag.moved = true;
    }
    gradDrag.stopRef.pos = pos;
    const nextStops = [...gradDrag.origStops].sort((a, b) => a.pos - b.pos);
    state.selectedGradStopIdx = nextStops.indexOf(gradDrag.stopRef);
    const shapes = getActiveShapes();
    const idSet = new Set(state.selectedIds);
    for (const s of shapes) {
      if (idSet.has(s.id) && s.type !== 'line' && s.gradient) {
        s.gradient = syncGradientFromStops(s.gradient, nextStops.map((st) => ({ ...st })));
        s.fill = hexToRgb(s.gradient.from) || s.fill;
      }
    }
    applyActiveChange({ run: true });
  });

  const endGradDrag = (e) => {
    if (!gradDrag || (e && gradDrag.pointerId !== e.pointerId)) return;
    gradDrag = null;
  };
  gradBarWrap.addEventListener('pointerup', endGradDrag);
  gradBarWrap.addEventListener('pointercancel', endGradDrag);
}

const updateSelectedStopColor = (hex, recordUndo) => {
  mutateSelectedStyle((s) => {
    if (s.type === 'line' || !s.gradient) return;
    const stops = getGradientStops(s.gradient);
    const idx = Math.max(0, Math.min(stops.length - 1, Number(state.selectedGradStopIdx) || 0));
    stops[idx] = { ...stops[idx], color: hex };
    s.gradient = syncGradientFromStops(s.gradient, stops);
    s.fill = hexToRgb(s.gradient.from) || s.fill;
  }, recordUndo);
};

if (inspGradStopColor) {
  inspGradStopColor.addEventListener('input', () => {
    const hex = inspGradStopColor.value;
    if (inspGradStopHex) inspGradStopHex.value = hex;
    updateSelectedStopColor(hex, false);
  });
}
if (inspGradStopHex && inspGradStopColor) {
  bindHexInput(inspGradStopHex, inspGradStopColor, (rgb, recordUndo) => {
    updateSelectedStopColor(rgbToHex(rgb), recordUndo);
  });
}
if (inspGradStopPos) {
  inspGradStopPos.addEventListener('input', () => {
    const val = Number(inspGradStopPos.value);
    if (!Number.isFinite(val)) return;
    const pos = Math.max(0, Math.min(1, roundNum(val / 100, 3)));
    mutateSelectedStyle((s) => {
      if (s.type === 'line' || !s.gradient) return;
      const stops = getGradientStops(s.gradient);
      const idx = Math.max(0, Math.min(stops.length - 1, Number(state.selectedGradStopIdx) || 0));
      const target = { ...stops[idx], pos };
      stops[idx] = target;
      const sorted = stops.sort((a, b) => a.pos - b.pos);
      state.selectedGradStopIdx = sorted.indexOf(target);
      s.gradient = syncGradientFromStops(s.gradient, sorted);
    }, false);
  });
}
if (btnGradRemoveStop) {
  btnGradRemoveStop.addEventListener('click', () => {
    mutateSelectedStyle((s) => {
      if (s.type === 'line' || !s.gradient) return;
      const stops = getGradientStops(s.gradient);
      if (stops.length <= 2) return;
      const idx = Math.max(0, Math.min(stops.length - 1, Number(state.selectedGradStopIdx) || 0));
      stops.splice(idx, 1);
      state.selectedGradStopIdx = Math.max(0, idx - 1);
      s.gradient = syncGradientFromStops(s.gradient, stops);
      s.fill = hexToRgb(s.gradient.from) || s.fill;
    });
  });
}
if (inspGradAngle) {
  inspGradAngle.addEventListener('input', () => {
    const ang = Number(inspGradAngle.value) || 0;
    if (inspGradAngleVal) inspGradAngleVal.textContent = `${ang}°`;
    mutateSelectedStyle((s) => {
      if (s.type !== 'line' && s.gradient) {
        s.gradient = { ...s.gradient, angle: ang };
      }
    }, false);
  });
}
for (const p of gradAnglePills) {
  p.addEventListener('click', () => {
    const ang = Number(p.dataset.gradAngle) || 0;
    mutateSelectedStyle((s) => {
      if (s.type !== 'line' && s.gradient) {
        s.gradient = { ...s.gradient, angle: ang };
      }
    });
  });
}
if (btnGradSwap) {
  btnGradSwap.addEventListener('click', () => {
    mutateSelectedStyle((s) => {
      if (s.type !== 'line' && s.gradient) {
        const reversed = getGradientStops(s.gradient).map((st) => ({ ...st, pos: roundNum(1 - st.pos, 3) }));
        s.gradient = syncGradientFromStops(s.gradient, reversed);
        s.fill = hexToRgb(s.gradient.from) || s.fill;
      }
    });
  });
}

// ── Searchable Google Fonts Picker ───────────────────────────────
async function applyTextFontFamily(family, { closePanel = true, announce = false } = {}) {
  const clean = String(family || '').trim();
  if (!clean) return;
  const isRemote = !['Inter', 'Departure Mono', 'sans-serif', 'serif', 'monospace'].includes(clean);
  if (isRemote) {
    const faces = await loadFontFaces(clean);
    if (faces.length === 0) {
      showToast(`Font "${clean}" not found on Google Fonts.`, 'error', 2600);
      return;
    }
    runner.ensureFont(clean);
  } else {
    await runner.ensureFont(clean);
  }
  mutateSelectedStyle((s) => {
    if (s.type === 'text') s.fontFamily = clean;
  });
  if (closePanel && fontPickerPanel) {
    fontPickerPanel.hidden = true;
    btnFontPicker?.setAttribute('aria-expanded', 'false');
  }
  if (announce || isRemote) {
    showToast(`Font set to ${clean}`, 'synced', 1800);
  }
}

function renderFontPickerList() {
  if (!fontListEl) return;
  const q = (fontSearchInput?.value || '').trim().toLowerCase();
  const cat = state.fontFilterCat || 'all';
  const shape = getSelectedShape();
  const activeFam = shape?.type === 'text' ? shape.fontFamily || 'Inter' : 'Inter';
  const filtered = CURATED_FONTS.filter((f) => {
    if (cat !== 'all' && f.category !== cat) return false;
    if (q && !f.family.toLowerCase().includes(q)) return false;
    return true;
  });
  fontListEl.innerHTML = '';
  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'layer-empty';
    empty.textContent = q ? `Press Load to fetch "${fontSearchInput.value.trim()}" from Google Fonts.` : 'No matching fonts.';
    fontListEl.appendChild(empty);
    return;
  }
  // Preview first 24 visible fonts lazily in host document for real typeface chips
  for (const f of filtered.slice(0, 24)) {
    if (!f.local && !f.system) previewGoogleFontInHost(f.family);
  }
  for (const f of filtered) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `font-option-btn${f.family.toLowerCase() === activeFam.toLowerCase() ? ' active' : ''}`;
    btn.setAttribute('role', 'option');
    btn.setAttribute('aria-selected', String(f.family.toLowerCase() === activeFam.toLowerCase()));
    const nameSpan = document.createElement('span');
    nameSpan.textContent = f.family;
    nameSpan.style.fontFamily = f.system ? f.family : `"${f.family}", sans-serif`;
    const tagSpan = document.createElement('span');
    tagSpan.className = 'font-option-cat';
    tagSpan.textContent = f.local ? 'local' : f.system ? 'sys' : f.category;
    btn.append(nameSpan, tagSpan);
    btn.addEventListener('click', () => {
      applyTextFontFamily(f.family, { closePanel: true });
    });
    fontListEl.appendChild(btn);
  }
}

if (btnFontPicker && fontPickerPanel) {
  btnFontPicker.addEventListener('click', () => {
    const nextOpen = fontPickerPanel.hidden;
    fontPickerPanel.hidden = !nextOpen;
    btnFontPicker.setAttribute('aria-expanded', String(nextOpen));
    if (nextOpen) {
      renderFontPickerList();
      fontSearchInput?.focus();
    }
  });
}
if (fontSearchInput) {
  fontSearchInput.addEventListener('input', renderFontPickerList);
  fontSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const raw = fontSearchInput.value.trim();
      if (!raw) return;
      const exact = CURATED_FONTS.find((f) => f.family.toLowerCase() === raw.toLowerCase());
      applyTextFontFamily(exact ? exact.family : raw, { closePanel: true, announce: true });
    }
  });
}
if (btnLoadGoogleFont && fontSearchInput) {
  btnLoadGoogleFont.addEventListener('click', () => {
    const raw = fontSearchInput.value.trim();
    if (!raw) return;
    applyTextFontFamily(raw, { closePanel: true, announce: true });
  });
}
for (const btn of fontCatBtns) {
  btn.addEventListener('click', () => {
    state.fontFilterCat = btn.dataset.fontCat || 'all';
    for (const b of fontCatBtns) b.classList.toggle('active', b === btn);
    renderFontPickerList();
  });
}

if (inspTextContent) {
  inspTextContent.addEventListener('input', () => {
    mutateSelectedStyle((s) => {
      if (s.type === 'text') s.text = inspTextContent.value;
    }, false);
  });
}
if (inspTextWeight) {
  inspTextWeight.addEventListener('change', () => {
    mutateSelectedStyle((s) => {
      if (s.type === 'text') s.fontWeight = Number(inspTextWeight.value) >= 600 ? 700 : 400;
    });
  });
}
if (inspTextSize) {
  inspTextSize.addEventListener('input', () => {
    const val = Number(inspTextSize.value);
    if (!Number.isFinite(val)) return;
    mutateSelectedStyle((s) => {
      if (s.type === 'text') s.fontSize = Math.max(8, Math.min(600, Math.round(val)));
    }, false);
  });
}
if (inspTextSpacing) {
  inspTextSpacing.addEventListener('input', () => {
    const val = Number(inspTextSpacing.value);
    if (!Number.isFinite(val)) return;
    mutateSelectedStyle((s) => {
      if (s.type === 'text') s.letterSpacing = roundNum(val, 1);
    }, false);
  });
}
if (inspTextLeading) {
  inspTextLeading.addEventListener('input', () => {
    const val = Number(inspTextLeading.value);
    if (!Number.isFinite(val)) return;
    mutateSelectedStyle((s) => {
      if (s.type === 'text') s.lineHeight = Math.max(0.7, Math.min(3, roundNum(val, 2)));
    }, false);
  });
}
for (const btn of textAlignBtns) {
  btn.addEventListener('click', () => {
    const align = btn.dataset.textAlign;
    mutateSelectedStyle((s) => {
      if (s.type === 'text') s.align = align;
    });
  });
}
if (btnOutlineFont && outlineFontInput) {
  btnOutlineFont.addEventListener('click', () => outlineFontInput.click());
  outlineFontInput.addEventListener('change', async () => {
    const file = outlineFontInput.files?.[0];
    outlineFontInput.value = '';
    if (!file) return;
    try {
      const name = await loadCustomOutlineFont(file);
      state.customOutlineFontName = name;
      syncInspector();
      showToast(`Outline font loaded: ${name}`, 'synced', 2400);
    } catch (err) {
      showToast(`Could not load font: ${err.message || err}`, 'error', 3200);
    }
  });
}
if (btnTextToShapes) {
  btnTextToShapes.addEventListener('click', async () => {
    const selected = getSelectedShape();
    if (!selected || selected.type !== 'text') return;
    const prevLabel = btnTextToShapes.textContent;
    btnTextToShapes.disabled = true;
    btnTextToShapes.textContent = 'Converting...';
    try {
      const shapes = getActiveShapes();
      const idx = shapes.findIndex((s) => s.id === selected.id);
      if (idx === -1) return;
      const result = await convertTextShapeToPaths(selected, shapes);
      const converted = result.shapes || [];
      const fontUsed = result.fontUsed || 'Inter';
      if (converted.length === 0) {
        showToast('No visible glyphs to convert.', 'error', 2400);
        return;
      }
      pushHistory();
      shapes.splice(idx, 1, ...converted);
      setSelection(converted.map((s) => s.id));
      applyActiveChange({ run: true });
      const fallbackNote =
        !state.customOutlineFontName &&
        fontUsed === 'Inter' &&
        selected.fontFamily &&
        selected.fontFamily !== 'Inter'
          ? ` using Inter (load .ttf/.otf for ${selected.fontFamily})`
          : ` · ${fontUsed}`;
      const msg =
        converted.length > 1
          ? `Converted to ${converted.length} shapes (grouped${fallbackNote})`
          : `Converted text to path${fallbackNote}`;
      showToast(msg, 'synced', 2800);
    } catch (err) {
      showToast(`Outline conversion failed: ${err.message || err}`, 'error', 3200);
    } finally {
      btnTextToShapes.disabled = false;
      btnTextToShapes.textContent = prevLabel;
    }
  });
}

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
    if (next === 'canvas' || next === 'selection' || next === 'key' || next === 'guides') {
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
    const shapes = getActiveShapes();
    if (mode === 'guides') {
      const isHoriz = alignKey === 'left' || alignKey === 'centerX' || alignKey === 'right';
      const axis = isHoriz ? 'x' : 'y';
      const hasAxisGuide = state.userGuides.some((g) => g.axis === axis);
      if (!hasAxisGuide) {
        showToast(`Add a ${isHoriz ? 'vertical' : 'horizontal'} guide first.`, 'error', 2800);
        return;
      }
      const refBounds = selected.length === 1 ? getShapeBounds(selected[0]) : getCombinedBounds(selected);
      const refCoord =
        alignKey === 'left' ? refBounds.x :
        alignKey === 'centerX' ? refBounds.x + refBounds.w / 2 :
        alignKey === 'right' ? refBounds.x + refBounds.w :
        alignKey === 'top' ? refBounds.y :
        alignKey === 'centerY' ? refBounds.y + refBounds.h / 2 :
        refBounds.y + refBounds.h;
      const targetPos = findNearestGuidePos(refCoord, state.userGuides, axis);
      if (targetPos === null) return;
      const dx = isHoriz ? targetPos - refCoord : 0;
      const dy = isHoriz ? 0 : targetPos - refCoord;
      if (Math.abs(dx) < 0.05 && Math.abs(dy) < 0.05) return;
      pushHistory();
      const idSet = new Set(state.selectedIds);
      for (let i = 0; i < shapes.length; i++) {
        if (idSet.has(shapes[i].id)) shapes[i] = translateShape(shapes[i], dx, dy);
      }
      applyActiveChange({ run: true, previewShape: selected.length === 1 ? shapes.find((s) => s.id === selected[0].id) : null });
      return;
    }
    pushHistory();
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
    const isSpace = kind === 'spaceX' || kind === 'spaceY';
    const explicitGap = isSpace ? getDistributeGapValue() : null;
    const updates = computeDistributeUpdates(selected, kind, explicitGap, {
      alignTo: state.alignTo,
      keyObjectId: state.keyObjectId,
    });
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
    state.generativeCode = snap.code;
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

function cloneShapesWithNewIds(srcShapes, existingShapes, dx = 0, dy = 0) {
  const groupMap = new Map();
  const pool = [...existingShapes];
  const copies = [];
  for (const ps of srcShapes) {
    const moved = dx || dy ? translateShape(ps, dx, dy) : ps;
    const copy = cloneShape(moved);
    copy.id = nextShapeId();
    delete copy.locked;
    if (copy.groupId) {
      if (!groupMap.has(copy.groupId)) {
        const ng = nextGroupId(pool);
        groupMap.set(copy.groupId, ng);
        pool.push({ groupId: ng });
      }
      copy.groupId = groupMap.get(copy.groupId);
    }
    copies.push(copy);
  }
  return copies;
}

function toggleShapeHidden(id) {
  const shapes = getActiveShapes();
  const s = shapes.find((item) => item.id === id);
  if (!s) return;
  pushHistory();
  if (s.hidden) delete s.hidden;
  else {
    s.hidden = true;
    state.selectedIds = state.selectedIds.filter((x) => x !== id);
  }
  applyActiveChange({ run: true });
}

function toggleShapeLocked(id) {
  const shapes = getActiveShapes();
  const s = shapes.find((item) => item.id === id);
  if (!s) return;
  pushHistory();
  if (s.locked) delete s.locked;
  else {
    s.locked = true;
    state.selectedIds = state.selectedIds.filter((x) => x !== id);
  }
  applyActiveChange({ run: false });
}

function toggleGroupHidden(gid) {
  const shapes = getActiveShapes();
  const members = shapes.filter((s) => s.groupId === gid);
  if (members.length === 0) return;
  const hide = !members.every((s) => s.hidden);
  pushHistory();
  for (const m of members) {
    if (hide) {
      m.hidden = true;
      state.selectedIds = state.selectedIds.filter((x) => x !== m.id);
    } else {
      delete m.hidden;
    }
  }
  applyActiveChange({ run: true });
}

function toggleGroupLocked(gid) {
  const shapes = getActiveShapes();
  const members = shapes.filter((s) => s.groupId === gid);
  if (members.length === 0) return;
  const lock = !members.every((s) => s.locked);
  pushHistory();
  for (const m of members) {
    if (lock) {
      m.locked = true;
      state.selectedIds = state.selectedIds.filter((x) => x !== m.id);
    } else {
      delete m.locked;
    }
  }
  applyActiveChange({ run: false });
}

function showAllShapes() {
  const shapes = getActiveShapes();
  if (!shapes.some((s) => s.hidden)) return;
  pushHistory();
  for (const s of shapes) delete s.hidden;
  applyActiveChange({ run: true });
}

function unlockAllShapes() {
  const shapes = getActiveShapes();
  if (!shapes.some((s) => s.locked)) return;
  pushHistory();
  for (const s of shapes) delete s.locked;
  applyActiveChange({ run: false });
}

function selectGroup(gid, { additive = false } = {}) {
  const ids = getActiveShapes()
    .filter((s) => s.groupId === gid && !s.hidden && !s.locked)
    .map((s) => s.id);
  if (ids.length === 0) return;
  setTool('select');
  if (additive) setSelection([...state.selectedIds, ...ids]);
  else setSelection(ids);
  syncStyleControlsFromSelection();
  updateMeta();
  renderOverlay();
}

function reorderGroup(gid, delta) {
  const shapes = getActiveShapes();
  const idxs = [];
  for (let i = 0; i < shapes.length; i++) {
    if (shapes[i].groupId === gid) idxs.push(i);
  }
  if (idxs.length === 0) return;
  const first = idxs[0];
  const last = idxs[idxs.length - 1];
  if (delta > 0 && last >= shapes.length - 1) return;
  if (delta < 0 && first <= 0) return;
  pushHistory();
  const members = shapes.splice(first, last - first + 1);
  const insertAt = delta > 0 ? first + 1 : first - 1;
  shapes.splice(insertAt, 0, ...members);
  applyActiveChange({ run: true });
}

function groupSelected() {
  const selected = getSelectedShapes();
  if (selected.length < 2) return;
  const shapes = getActiveShapes();
  const idSet = new Set(selected.map((s) => s.id));
  const gid = nextGroupId(shapes);
  pushHistory();
  // Make grouped items contiguous at the topmost selected index
  let topIdx = -1;
  for (let i = shapes.length - 1; i >= 0; i--) {
    if (idSet.has(shapes[i].id)) {
      if (topIdx === -1) topIdx = i;
    }
  }
  const members = shapes.filter((s) => idSet.has(s.id)).map((s) => ({ ...s, groupId: gid }));
  const before = [];
  const after = [];
  for (let i = 0; i < shapes.length; i++) {
    if (idSet.has(shapes[i].id)) continue;
    if (i < topIdx) before.push(shapes[i]);
    else after.push(shapes[i]);
  }
  setActiveShapes([...before, ...members, ...after]);
  setSelection(members.map((m) => m.id));
  applyActiveChange({ run: true });
  showToast(`Grouped ${members.length} shapes`, 'synced', 1600);
}

function ungroupById(gid) {
  const shapes = getActiveShapes();
  if (!shapes.some((s) => s.groupId === gid)) return;
  pushHistory();
  for (const s of shapes) {
    if (s.groupId === gid) delete s.groupId;
  }
  applyActiveChange({ run: true });
  showToast('Ungrouped', 'synced', 1400);
}

function ungroupSelected() {
  const gids = new Set(getSelectedShapes().map((s) => s.groupId).filter(Boolean));
  if (gids.size === 0) return;
  pushHistory();
  for (const s of getActiveShapes()) {
    if (s.groupId && gids.has(s.groupId)) delete s.groupId;
  }
  applyActiveChange({ run: true });
  showToast('Ungrouped', 'synced', 1400);
}

function copySelected() {
  const selected = getSelectedShapes();
  if (selected.length === 0) return;
  state.clipboard = selected.map(cloneShape);
  state.pasteCount = 0;
  const n = state.clipboard.length;
  showToast(`Copied ${n} ${n === 1 ? 'shape' : 'shapes'}`, 'synced', 1800);
}

function pasteClipboard() {
  if (!state.clipboard || state.clipboard.length === 0) return;
  state.pasteCount += 1;
  const offset = 24 * state.pasteCount;
  pushHistory();
  const shapes = getActiveShapes();
  const copies = cloneShapesWithNewIds(state.clipboard, shapes, offset, offset);
  for (const copy of copies) shapes.push(copy);
  setSelection(copies.map((c) => c.id));
  applyActiveChange({ run: true });
  const n = copies.length;
  showToast(`Pasted ${n} ${n === 1 ? 'shape' : 'shapes'}`, 'synced', 1800);
}

function duplicateSelected() {
  const selected = getSelectedShapes();
  if (selected.length === 0) return;
  pushHistory();
  const shapes = getActiveShapes();
  const copies = cloneShapesWithNewIds(selected, shapes, 24, 24);
  for (const copy of copies) shapes.push(copy);
  setSelection(copies.map((c) => c.id));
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
if (btnGroup) btnGroup.addEventListener('click', groupSelected);
if (btnUngroup) btnUngroup.addEventListener('click', ungroupSelected);
for (const btn of pathfinderBtns) {
  btn.addEventListener('click', () => {
    const op = btn.dataset.pathfinder;
    const selected = getSelectedShapes();
    if (selected.length < 2) return;
    const shapes = getActiveShapes();
    const idSet = new Set(selected.map((s) => s.id));
    // Ordered bottom-to-top matching canvas z-order
    const ordered = shapes.filter((s) => idSet.has(s.id));
    const res = runPathfinder(op, ordered, shapes);
    if (res.error) {
      showToast(res.error, 'error', 2600);
      return;
    }
    const resultShapes = res.shapes || [];
    if (resultShapes.length === 0) return;
    pushHistory();
    let insertIdx = -1;
    const remaining = [];
    for (let i = 0; i < shapes.length; i++) {
      if (idSet.has(shapes[i].id)) {
        insertIdx = remaining.length;
      } else {
        remaining.push(shapes[i]);
      }
    }
    if (insertIdx === -1) insertIdx = remaining.length;
    remaining.splice(insertIdx, 0, ...resultShapes);
    setActiveShapes(remaining);
    setSelection(resultShapes.map((s) => s.id));
    applyActiveChange({ run: true });
    const labels = { unite: 'United', subtract: 'Minus Front', intersect: 'Intersected', exclude: 'Excluded' };
    const extra = resultShapes.length > 1 ? ` (${resultShapes.length} shapes, grouped)` : '';
    showToast(`${labels[op] || 'Pathfinder'}${extra}`, 'synced', 2000);
  });
}
if (btnShowAll) btnShowAll.addEventListener('click', showAllShapes);
if (btnUnlockAll) btnUnlockAll.addEventListener('click', unlockAllShapes);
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
  if (event.key === 'Alt') {
    if (
      !isTypingTarget(event.target) &&
      (state.drag?.kind === 'move' || state.drag?.kind === 'guide' || lastOverlayHover.over)
    ) {
      event.preventDefault();
    }
    if (!event.repeat) setActiveDragAlt(true);
  }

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
    if (paletteCtrl?.isOpen()) {
      paletteCtrl.close();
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
      setSelection(getSelectableShapes(getActiveShapes()).map((s) => s.id));
      syncStyleControlsFromSelection();
      updateMeta();
      renderOverlay();
    }
    return;
  }

  if (mod && event.key.toLowerCase() === 'c') {
    if (state.selectedIds.length > 0 && state.mode === 'model') {
      event.preventDefault();
      copySelected();
    }
    return;
  }

  if (mod && event.key.toLowerCase() === 'v') {
    if (state.clipboard.length > 0 && state.mode === 'model') {
      event.preventDefault();
      pasteClipboard();
    }
    return;
  }

  if (mod && event.key.toLowerCase() === 'g') {
    if (state.mode === 'model' && state.selectedIds.length > 0) {
      event.preventDefault();
      if (event.shiftKey) ungroupSelected();
      else groupSelected();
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
      if (state.vertexEditMode && selected.length === 1 && selected[0].type === 'path' && state.selectedVertex) {
        const idx = shapes.findIndex((s) => s.id === selected[0].id);
        const ci = state.selectedVertex.contourIndex ?? -1;
        const vi = state.selectedVertex.index;
        const arr = ci >= 0 ? selected[0].contours?.[ci] : selected[0].points;
        if (idx !== -1 && arr?.[vi]) {
          shapes[idx] = updatePathVertex(selected[0], ci, vi, arr[vi][0] + dx, arr[vi][1] + dy);
          applyActiveChange({ run: true, previewShape: shapes[idx] });
          return;
        }
      }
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
    case 't':
      setTool('text');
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
      if (gridStepMenuEl && !gridStepMenuEl.hidden) {
        closeGridStepMenu();
      } else if (state.penDraft) {
        state.penDraft = null;
        updateMeta();
        renderOverlay();
      } else if (state.drag) {
        if (state.drag.kind === 'guide') {
          detachGuideWindowListeners();
          if (state.drag.isNew) {
            state.userGuides = state.userGuides.filter((g) => g.id !== state.drag.guideId);
          } else {
            const guide = state.userGuides.find((g) => g.id === state.drag.guideId);
            if (guide && Number.isFinite(state.drag.origPos)) {
              guide.pos = state.drag.origPos;
            }
          }
          renderGuidesList();
          rulersCtrl.render();
        } else if (state.drag.kind === 'marquee') {
          detachMarqueeWindowListeners();
          hideStageMarquee();
          setSelection(state.drag.baseIds || []);
          syncStyleControlsFromSelection();
          updateMeta();
        }
        state.drag = null;
        clearSmartGuides();
        state.guides = { x: null, y: null };
        syncCanvasCursor();
        renderOverlay();
      } else if (state.vertexEditMode) {
        state.vertexEditMode = false;
        state.selectedVertex = null;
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
      } else if (state.vertexEditMode && state.selectedVertex && state.selectedIds.length === 1) {
        event.preventDefault();
        const selected = getSelectedShape();
        if (selected && selected.type === 'path') {
          const updated = deletePathVertex(selected, state.selectedVertex.contourIndex, state.selectedVertex.index);
          if (updated) {
            pushHistory();
            const shapes = getActiveShapes();
            const idx = shapes.findIndex((s) => s.id === selected.id);
            if (idx !== -1) shapes[idx] = updated;
            state.selectedVertex = null;
            applyActiveChange({ previewShape: updated });
          }
        }
      } else if (state.selectedIds.length > 0) {
        event.preventDefault();
        deleteSelected();
      }
      break;
  }
});

window.addEventListener('keyup', (event) => {
  if (event.key === 'Alt') {
    setActiveDragAlt(false);
  }
});

window.addEventListener('blur', () => {
  if (state.altPressed) setActiveDragAlt(false);
  if (state.drag?.kind === 'marquee') {
    detachMarqueeWindowListeners();
    hideStageMarquee();
    state.drag = null;
    clearSmartGuides();
    renderOverlay();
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

// ── Resizable Inspector (Edit Panel) Divider ─────────────────────
const INSPECTOR_WIDTH_KEY = 'draw5:inspector-w';
const DEFAULT_INSPECTOR_W = 224;
let resizingInspector = false;

function setInspectorWidth(px, persist = false) {
  const clamped = Math.round(Math.max(180, Math.min(460, px)));
  document.documentElement.style.setProperty('--inspector-w', `${clamped}px`);
  if (persist) {
    try {
      localStorage.setItem(INSPECTOR_WIDTH_KEY, String(clamped));
    } catch (_) {}
  }
  return clamped;
}

try {
  const savedInspectorW = Number(localStorage.getItem(INSPECTOR_WIDTH_KEY));
  if (Number.isFinite(savedInspectorW) && savedInspectorW >= 180) {
    setInspectorWidth(savedInspectorW, false);
  }
} catch (_) {}

if (inspectorDividerEl) {
  inspectorDividerEl.addEventListener('pointerdown', (event) => {
    if (window.innerWidth <= 960) return;
    resizingInspector = true;
    inspectorDividerEl.classList.add('dragging');
    inspectorDividerEl.setPointerCapture(event.pointerId);
  });

  inspectorDividerEl.addEventListener('pointermove', (event) => {
    if (!resizingInspector) return;
    const parentEl = inspectorDividerEl.parentElement;
    const rect = parentEl ? parentEl.getBoundingClientRect() : workspaceEl.getBoundingClientRect();
    const maxW = Math.min(460, Math.max(220, rect.width - 200));
    const nextW = Math.max(180, Math.min(maxW, event.clientX - rect.left));
    setInspectorWidth(nextW, false);
    fitSketchFrame();
  });

  const stopInspectorResize = () => {
    if (!resizingInspector) return;
    resizingInspector = false;
    inspectorDividerEl.classList.remove('dragging');
    const cur = parseFloat(document.documentElement.style.getPropertyValue('--inspector-w')) || DEFAULT_INSPECTOR_W;
    setInspectorWidth(cur, true);
  };

  inspectorDividerEl.addEventListener('pointerup', stopInspectorResize);
  inspectorDividerEl.addEventListener('pointercancel', stopInspectorResize);

  inspectorDividerEl.addEventListener('dblclick', () => {
    setInspectorWidth(DEFAULT_INSPECTOR_W, true);
    fitSketchFrame();
  });
}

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

// ── Feature Module Wiring ────────────────────────────────────────
overlayCtrl = createOverlayRenderer({
  overlayEl,
  state,
  getDisplaySize,
  getActiveShapes,
  getSelectedShapes,
});

inspectorCtrl = createInspectorController({
  state,
  getActiveShapes,
  getSelectedShapes,
  isSelected,
  setSelection,
  toggleSelection,
  setTool,
  pushHistory,
  applyActiveChange,
  reorderShape,
  reorderGroup,
  toggleShapeHidden,
  toggleShapeLocked,
  toggleGroupHidden,
  toggleGroupLocked,
  selectGroup,
  ungroupById,
  showAllShapes,
  unlockAllShapes,
  deleteSelected,
  persistState,
  fitSketchFrame,
  syncStyleControlsFromSelection,
  updateMeta,
  renderOverlay,
});

fileIOCtrl = createFileIOController({
  state,
  getJsValue: () => jsEditor.getValue(),
  getSvgValue: () => svgEditor.getValue(),
  setJsValue: (code) => jsEditor.setValue(code, { silent: true }),
  showToast,
  closeAllMenus,
  pushHistory,
  clearSelection,
  setSelection,
  applyModelChange,
  updateFrameDimensions,
  syncStyleControlsFromSelection,
  updateMeta,
  setSyncStatus,
  persistState,
  runSketch,
  setSvgPausedBadge: () => setBadge(svgBadgeEl, 'Paused', 'custom'),
});

paletteCtrl = createPaletteController({
  state,
  copyText,
  copyWithFeedback,
  showToast,
  applyFillHex(hex) {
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
  },
  applyStrokeHex(hex) {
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
  },
  closeAllMenus,
});

// ── Boot ─────────────────────────────────────────────────────────
svgPaneEl.hidden = !state.svgOpen;
btnToggleSvg.setAttribute('aria-pressed', String(state.svgOpen));
syncSmartGuidesButton();
syncGuidesButton();
syncRulersButton();
rulersCtrl.render();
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
