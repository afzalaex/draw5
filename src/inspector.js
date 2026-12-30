import {
  formatCssColor,
  formatCssGradient,
  getColorAlphaPercent,
  getCombinedBounds,
  getGradientStops,
  getShapeBounds,
  getShapeLabel,
  hexToRgb,
  rgbToHex,
  roundNum,
  scaleShape,
  translateShape,
} from './model.js';
import {
  computeGuideDistributePositions,
  effectiveAlignMode,
  getSelectionRotation,
  getTransformPivot,
  resolveKeyObject,
  scaleBoxFromAnchor,
} from './tools.js';

export function parseStrictHex(raw) {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^#/, '');
  if (!/^([0-9a-f]{3}|[0-9a-f]{6})$/i.test(cleaned)) return null;
  return hexToRgb(cleaned);
}

export function bindHexInput(hexEl, colorEl, onApplyRgb) {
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

export function createInspectorController({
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
}) {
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
  const btnClear = document.getElementById('btn-clear');
  const btnClearGuides = document.getElementById('btn-clear-guides');
  const btnSelectAllGuides = document.getElementById('btn-select-all-guides');
  const guidesListEl = document.getElementById('guides-list');
  const guidesAlignPanelEl = document.getElementById('guides-align-panel');
  const guideAlignToEl = document.getElementById('guide-align-to');
  const guideKeyHintEl = document.getElementById('guide-key-hint');
  const guideGapInput = document.getElementById('guide-gap');
  const guideAlignBtns = Array.from(document.querySelectorAll('[data-guide-align]'));
  const guideDistBtns = Array.from(document.querySelectorAll('[data-guide-distribute]'));
  const inspectorShapeTitle = document.getElementById('inspector-shape-title');
  const inspectorGeomEl = document.getElementById('inspector-geom');
  const inspectorPathRow = document.getElementById('inspector-path-row');
  const shapeClosedEl = document.getElementById('shape-closed');
  const btnEditVertices = document.getElementById('btn-edit-vertices');
  const inspOpacity = document.getElementById('insp-opacity');
  const inspOpacityVal = document.getElementById('insp-opacity-val');
  const btnGroup = document.getElementById('btn-group');
  const btnUngroup = document.getElementById('btn-ungroup');
  const pathfinderBlockEl = document.getElementById('inspector-pathfinder-block');
  const pathfinderBtns = Array.from(document.querySelectorAll('[data-pathfinder]'));
  const btnShowAll = document.getElementById('btn-show-all');
  const btnUnlockAll = document.getElementById('btn-unlock-all');
  const inspFillGroup = document.getElementById('inspector-fill-group');
  const fillModeStrip = document.getElementById('fill-mode-strip');
  const fillModeBtns = fillModeStrip ? Array.from(fillModeStrip.querySelectorAll('[data-fill-mode]')) : [];
  const inspSolidFillControls = document.getElementById('insp-solid-fill-controls');
  const inspGradControls = document.getElementById('insp-grad-controls');
  const gradBarTrack = document.getElementById('grad-bar-track');
  const gradStopsLayer = document.getElementById('grad-stops-layer');
  const inspGradStopColor = document.getElementById('insp-grad-stop-color');
  const inspGradStopHex = document.getElementById('insp-grad-stop-hex');
  const inspGradStopPos = document.getElementById('insp-grad-stop-pos');
  const btnGradRemoveStop = document.getElementById('btn-grad-remove-stop');
  const inspGradAngleRow = document.getElementById('insp-grad-angle-row');
  const inspGradAngle = document.getElementById('insp-grad-angle');
  const inspGradAngleVal = document.getElementById('insp-grad-angle-val');
  const gradAnglePills = Array.from(document.querySelectorAll('[data-grad-angle]'));
  const inspectorTextBlock = document.getElementById('inspector-text-block');
  const inspTextContent = document.getElementById('insp-text-content');
  const fontPickerLabel = document.getElementById('font-picker-label');
  const inspTextWeight = document.getElementById('insp-text-weight');
  const inspTextSize = document.getElementById('insp-text-size');
  const inspTextSpacing = document.getElementById('insp-text-spacing');
  const inspTextLeading = document.getElementById('insp-text-leading');
  const textAlignBtns = Array.from(document.querySelectorAll('[data-text-align]'));
  const outlineFontNote = document.getElementById('outline-font-note');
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
  const inspRotationInput = document.getElementById('insp-rotation');
  const inspScaleInput = document.getElementById('insp-scale');
  const inspDel = document.getElementById('insp-del');
  const alignToModeEl = document.getElementById('align-to-mode');
  const alignKeyHintEl = document.getElementById('align-key-hint');
  const distributeGapInput = document.getElementById('distribute-gap');
  const distributeButtons = Array.from(document.querySelectorAll('[data-distribute]'));
  const refAnchorDots = Array.from(document.querySelectorAll('.ref-anchor-dot'));
  const btnLockAspect = document.getElementById('btn-lock-aspect');
  const layerCountEl = document.getElementById('layer-count');
  const layersListEl = document.getElementById('layers-list');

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

  if (btnToggleInspector) btnToggleInspector.addEventListener('click', () => setInspectorOpen(!state.inspectorOpen));
  if (inspectorCloseBtn) inspectorCloseBtn.addEventListener('click', () => setInspectorOpen(false));
  if (inspectorBackdropEl) inspectorBackdropEl.addEventListener('click', () => setInspectorOpen(false));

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
      const hasGuides = state.userGuides.length > 0;
      const selOpt = alignToModeEl.querySelector('option[value="selection"]');
      const keyOpt = alignToModeEl.querySelector('option[value="key"]');
      const guidesOpt = alignToModeEl.querySelector('option[value="guides"]');
      if (selOpt) selOpt.disabled = !multi;
      if (keyOpt) keyOpt.disabled = !multi;
      if (guidesOpt) guidesOpt.disabled = !hasGuides;
      alignToModeEl.value = effectiveAlignMode(selected, state.alignTo, state.userGuides.length);
    }
    if (alignKeyHintEl) {
      if (selected.length >= 2 && state.alignTo === 'key') {
        const keyShape = resolveKeyObject(selected, state.keyObjectId);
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

  function getGuideGapValue() {
    if (!guideGapInput) return null;
    const raw = guideGapInput.value.trim();
    if (raw === '') return null;
    const num = Number(raw);
    return Number.isFinite(num) && num >= 0 ? num : null;
  }

  function getTargetGuides() {
    const valid = new Set(state.userGuides.map((g) => g.id));
    state.selectedGuideIds = (state.selectedGuideIds || []).filter((id) => valid.has(id));
    if (state.keyGuideId && !state.selectedGuideIds.includes(state.keyGuideId)) {
      state.keyGuideId = state.selectedGuideIds[0] || null;
    }
    if (state.selectedGuideIds.length > 0) {
      const sel = new Set(state.selectedGuideIds);
      return state.userGuides.filter((g) => sel.has(g.id));
    }
    return state.userGuides;
  }

  function syncGuidesAlignPanel() {
    if (!guidesAlignPanelEl) return;
    const hasGuides = state.userGuides.length > 0;
    guidesAlignPanelEl.hidden = !hasGuides;
    if (btnSelectAllGuides) {
      btnSelectAllGuides.hidden = !hasGuides;
      const allSelected = hasGuides && state.selectedGuideIds.length === state.userGuides.length;
      btnSelectAllGuides.textContent = allSelected ? 'None' : 'All';
    }
    if (!hasGuides) return;

    const targets = getTargetGuides();
    const vCount = targets.filter((g) => g.axis === 'x').length;
    const hCount = targets.filter((g) => g.axis === 'y').length;
    const hasShapes = getActiveShapes().length > 0;
    const canKey = targets.length >= 2;

    if (guideAlignToEl) {
      const objOpt = guideAlignToEl.querySelector('option[value="objects"]');
      const keyOpt = guideAlignToEl.querySelector('option[value="key"]');
      if (objOpt) objOpt.disabled = !hasShapes;
      if (keyOpt) keyOpt.disabled = !canKey;
      if (state.guideAlignTo === 'objects' && !hasShapes) state.guideAlignTo = 'canvas';
      if (state.guideAlignTo === 'key' && !canKey) state.guideAlignTo = 'canvas';
      guideAlignToEl.value = state.guideAlignTo;
    }

    if (guideKeyHintEl) {
      if (state.guideAlignTo === 'key' && canKey) {
        if (!state.keyGuideId || !targets.some((g) => g.id === state.keyGuideId)) {
          state.keyGuideId = targets[0].id;
        }
        const kg = targets.find((g) => g.id === state.keyGuideId);
        guideKeyHintEl.textContent = kg
          ? `Key: ${kg.axis === 'x' ? 'V' : 'H'} ${roundNum(kg.pos, 0)} · Alt+click row to change`
          : '';
        guideKeyHintEl.hidden = !kg;
      } else {
        guideKeyHintEl.hidden = true;
      }
    }

    for (const btn of guideAlignBtns) {
      const mode = btn.dataset.guideAlign;
      const isHoriz = mode === 'left' || mode === 'centerX' || mode === 'right';
      btn.disabled = isHoriz ? vCount === 0 : hCount === 0;
    }

    const hasGap = getGuideGapValue() !== null;
    const minNeeded = hasGap ? 2 : 3;
    for (const btn of guideDistBtns) {
      const axis = btn.dataset.guideDistribute;
      btn.disabled = axis === 'x' ? vCount < minNeeded : hCount < minNeeded;
    }
  }

  function renderGuidesList() {
    guidesListEl.innerHTML = '';
    btnClearGuides.hidden = state.userGuides.length === 0;
    const valid = new Set(state.userGuides.map((g) => g.id));
    state.selectedGuideIds = (state.selectedGuideIds || []).filter((id) => valid.has(id));
    if (state.keyGuideId && !state.selectedGuideIds.includes(state.keyGuideId)) {
      state.keyGuideId = state.selectedGuideIds[0] || null;
    }

    for (const g of state.userGuides) {
      const row = document.createElement('div');
      row.className = 'guide-row';
      const isSel = state.selectedGuideIds.includes(g.id);
      if (isSel) row.classList.add('selected');
      if (state.guideAlignTo === 'key' && isSel && state.keyGuideId === g.id) {
        row.classList.add('is-key');
      }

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
      rm.addEventListener('click', (e) => {
        e.stopPropagation();
        state.userGuides = state.userGuides.filter((item) => item.id !== g.id);
        state.selectedGuideIds = state.selectedGuideIds.filter((id) => id !== g.id);
        if (state.keyGuideId === g.id) state.keyGuideId = state.selectedGuideIds[0] || null;
        persistState();
        renderGuidesList();
        renderOverlay();
      });

      row.addEventListener('click', (e) => {
        if (e.target === input || e.target === rm) return;
        if (e.altKey && state.selectedGuideIds.length >= 2 && state.selectedGuideIds.includes(g.id)) {
          state.keyGuideId = g.id;
          state.guideAlignTo = 'key';
        } else if (e.shiftKey) {
          if (state.selectedGuideIds.includes(g.id)) {
            state.selectedGuideIds = state.selectedGuideIds.filter((id) => id !== g.id);
          } else {
            state.selectedGuideIds = [...state.selectedGuideIds, g.id];
          }
        } else {
          state.selectedGuideIds = [g.id];
        }
        renderGuidesList();
        renderOverlay();
      });

      row.append(axis, input, rm);
      guidesListEl.appendChild(row);
    }
    syncGuidesAlignPanel();
  }

  if (btnSelectAllGuides) {
    btnSelectAllGuides.addEventListener('click', () => {
      const allSelected = state.userGuides.length > 0 && state.selectedGuideIds.length === state.userGuides.length;
      state.selectedGuideIds = allSelected ? [] : state.userGuides.map((g) => g.id);
      state.keyGuideId = state.selectedGuideIds[0] || null;
      renderGuidesList();
      renderOverlay();
    });
  }

  if (guideAlignToEl) {
    guideAlignToEl.addEventListener('change', () => {
      const next = guideAlignToEl.value;
      if (next === 'canvas' || next === 'objects' || next === 'key') {
        state.guideAlignTo = next;
        const targets = getTargetGuides();
        if (next === 'key' && targets.length >= 2 && !targets.some((g) => g.id === state.keyGuideId)) {
          state.keyGuideId = targets[0].id;
        }
        renderGuidesList();
        renderOverlay();
      }
    });
  }

  if (guideGapInput) {
    guideGapInput.addEventListener('input', syncGuidesAlignPanel);
    guideGapInput.addEventListener('change', syncGuidesAlignPanel);
  }

  for (const btn of guideAlignBtns) {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.guideAlign;
      const isHoriz = mode === 'left' || mode === 'centerX' || mode === 'right';
      const axis = isHoriz ? 'x' : 'y';
      const targets = getTargetGuides().filter((g) => g.axis === axis);
      if (targets.length === 0) return;

      let targetPos = null;
      if (state.guideAlignTo === 'key' && targets.length >= 2) {
        const kg = targets.find((g) => g.id === state.keyGuideId) || targets[0];
        targetPos = roundNum(Number(kg.pos), 0);
        for (const g of targets) {
          if (g.id !== kg.id) g.pos = targetPos;
        }
      } else {
        const shapes = getActiveShapes();
        const refBounds =
          state.guideAlignTo === 'objects' && shapes.length > 0
            ? getCombinedBounds(shapes)
            : { x: 0, y: 0, w: Number(state.model.width) || 1000, h: Number(state.model.height) || 1000 };
        switch (mode) {
          case 'left': targetPos = roundNum(refBounds.x, 0); break;
          case 'centerX': targetPos = roundNum(refBounds.x + refBounds.w / 2, 0); break;
          case 'right': targetPos = roundNum(refBounds.x + refBounds.w, 0); break;
          case 'top': targetPos = roundNum(refBounds.y, 0); break;
          case 'centerY': targetPos = roundNum(refBounds.y + refBounds.h / 2, 0); break;
          case 'bottom': targetPos = roundNum(refBounds.y + refBounds.h, 0); break;
        }
        if (targetPos !== null) {
          for (const g of targets) g.pos = targetPos;
        }
      }
      persistState();
      renderGuidesList();
      renderOverlay();
    });
  }

  for (const btn of guideDistBtns) {
    btn.addEventListener('click', () => {
      const axis = btn.dataset.guideDistribute;
      const targets = getTargetGuides();
      const explicitGap = getGuideGapValue();
      const keyGuideId = state.guideAlignTo === 'key' ? state.keyGuideId : null;
      const updates = computeGuideDistributePositions(targets, axis, explicitGap, {
        minLimit: 0,
        keyGuideId,
      });
      if (updates.size === 0) return;
      for (const g of state.userGuides) {
        if (updates.has(g.id)) g.pos = updates.get(g.id);
      }
      persistState();
      renderGuidesList();
      renderOverlay();
    });
  }

  const makeIcon = (paths) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '12');
    svg.setAttribute('height', '12');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');
    for (const d of paths) {
      const p = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      p.setAttribute('d', d);
      svg.appendChild(p);
    }
    return svg;
  };
  const eyeIcon = (hidden) =>
    hidden
      ? makeIcon(['M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49', 'M14.084 14.158a3 3 0 0 1-4.242-4.242', 'M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143', 'm2 2 20 20'])
      : makeIcon(['M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0', 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z']);
  const lockIcon = (locked) =>
    locked
      ? makeIcon(['M7 11V7a5 5 0 0 1 10 0v4', 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z'])
      : makeIcon(['M7 11V7a5 5 0 0 1 9.9-1', 'M5 11h14a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-7a2 2 0 0 1 2-2Z']);

  function buildLayerRow(shape, idx, shapesLength, isChild = false) {
    const row = document.createElement('div');
    row.className = 'layer-item';
    if (isChild) row.classList.add('layer-child');
    if (isSelected(shape.id)) row.classList.add('selected');
    if (shape.hidden) row.classList.add('is-hidden');
    if (shape.locked) row.classList.add('is-locked');
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', String(isSelected(shape.id)));

    const swatch = document.createElement('span');
    swatch.className = 'layer-swatch';
    if (shape.gradient && (shape.gradient.stops?.length >= 2 || (shape.gradient.from && shape.gradient.to))) {
      swatch.style.background = formatCssGradient(shape.gradient);
    } else {
      const previewColor = shape.fill || shape.stroke;
      swatch.style.background = previewColor ? formatCssColor(previewColor) : 'transparent';
    }

    const name = document.createElement('span');
    name.className = 'layer-name';
    name.textContent = shape.name || `${getShapeLabel(shape)} ${idx + 1}`;

    const actions = document.createElement('div');
    actions.className = 'layer-actions';

    const btnEye = document.createElement('button');
    btnEye.type = 'button';
    btnEye.className = `layer-act-btn${shape.hidden ? ' is-active' : ''}`;
    btnEye.title = shape.hidden ? 'Show layer' : 'Hide layer';
    btnEye.setAttribute('aria-label', btnEye.title);
    btnEye.appendChild(eyeIcon(Boolean(shape.hidden)));
    btnEye.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleShapeHidden?.(shape.id);
    });

    const btnLock = document.createElement('button');
    btnLock.type = 'button';
    btnLock.className = `layer-act-btn${shape.locked ? ' is-active' : ''}`;
    btnLock.title = shape.locked ? 'Unlock layer' : 'Lock layer';
    btnLock.setAttribute('aria-label', btnLock.title);
    btnLock.appendChild(lockIcon(Boolean(shape.locked)));
    btnLock.addEventListener('click', (e) => {
      e.stopPropagation();
      toggleShapeLocked?.(shape.id);
    });

    const btnUp = document.createElement('button');
    btnUp.type = 'button';
    btnUp.className = 'layer-act-btn';
    btnUp.title = 'Bring forward';
    btnUp.textContent = '↑';
    btnUp.disabled = idx === shapesLength - 1;
    btnUp.addEventListener('click', (e) => {
      e.stopPropagation();
      reorderShape(shape.id, 1);
    });

    const btnDown = document.createElement('button');
    btnDown.type = 'button';
    btnDown.className = 'layer-act-btn';
    btnDown.title = 'Send backward';
    btnDown.textContent = '↓';
    btnDown.disabled = idx === 0;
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

    actions.append(btnEye, btnLock, btnUp, btnDown, btnRm);
    row.append(swatch, name, actions);
    row.addEventListener('click', (e) => {
      if (shape.hidden || shape.locked) return;
      setTool('select');
      if (e.shiftKey) toggleSelection(shape.id);
      else setSelection([shape.id]);
      syncStyleControlsFromSelection();
      updateMeta();
      renderOverlay();
    });
    return row;
  }

  function renderLayersList() {
    layersListEl.innerHTML = '';
    const shapes = getActiveShapes();
    layerCountEl.textContent = String(shapes.length);
    if (btnShowAll) btnShowAll.hidden = !shapes.some((s) => s.hidden);
    if (btnUnlockAll) btnUnlockAll.hidden = !shapes.some((s) => s.locked);

    if (shapes.length === 0 && state.mode !== 'custom') {
      const empty = document.createElement('div');
      empty.className = 'layer-empty';
      empty.textContent = 'No shapes yet. Draw on the canvas or pick a preset.';
      layersListEl.appendChild(empty);
      return;
    }

    let i = shapes.length - 1;
    while (i >= 0) {
      const gid = shapes[i].groupId;
      if (gid) {
        let start = i;
        while (start - 1 >= 0 && shapes[start - 1].groupId === gid) start--;
        const members = shapes.slice(start, i + 1);
        const allHidden = members.every((m) => m.hidden);
        const allLocked = members.every((m) => m.locked);
        const selectableMembers = members.filter((m) => !m.hidden && !m.locked);
        const allSel = selectableMembers.length > 0 && selectableMembers.every((m) => isSelected(m.id));

        const grow = document.createElement('div');
        grow.className = 'layer-item layer-group-row';
        if (allSel) grow.classList.add('selected');
        if (allHidden) grow.classList.add('is-hidden');
        if (allLocked) grow.classList.add('is-locked');

        const badge = document.createElement('span');
        badge.className = 'layer-group-badge';
        badge.textContent = `G${members.length}`;

        const gname = document.createElement('span');
        gname.className = 'layer-name';
        gname.textContent = `Group (${members.length})`;

        const gactions = document.createElement('div');
        gactions.className = 'layer-actions';

        const gEye = document.createElement('button');
        gEye.type = 'button';
        gEye.className = `layer-act-btn${allHidden ? ' is-active' : ''}`;
        gEye.title = allHidden ? 'Show group' : 'Hide group';
        gEye.appendChild(eyeIcon(allHidden));
        gEye.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleGroupHidden?.(gid);
        });

        const gLock = document.createElement('button');
        gLock.type = 'button';
        gLock.className = `layer-act-btn${allLocked ? ' is-active' : ''}`;
        gLock.title = allLocked ? 'Unlock group' : 'Lock group';
        gLock.appendChild(lockIcon(allLocked));
        gLock.addEventListener('click', (e) => {
          e.stopPropagation();
          toggleGroupLocked?.(gid);
        });

        const gUp = document.createElement('button');
        gUp.type = 'button';
        gUp.className = 'layer-act-btn';
        gUp.title = 'Bring group forward';
        gUp.textContent = '↑';
        gUp.disabled = i === shapes.length - 1;
        gUp.addEventListener('click', (e) => {
          e.stopPropagation();
          reorderGroup?.(gid, 1);
        });

        const gDown = document.createElement('button');
        gDown.type = 'button';
        gDown.className = 'layer-act-btn';
        gDown.title = 'Send group backward';
        gDown.textContent = '↓';
        gDown.disabled = start === 0;
        gDown.addEventListener('click', (e) => {
          e.stopPropagation();
          reorderGroup?.(gid, -1);
        });

        const gUngroup = document.createElement('button');
        gUngroup.type = 'button';
        gUngroup.className = 'layer-act-btn';
        gUngroup.title = 'Ungroup';
        gUngroup.setAttribute('aria-label', 'Ungroup');
        gUngroup.appendChild(makeIcon(['M5 5h6v6H5z', 'M13 13h6v6h-6z', 'M11 8h4v5', 'M8 11v4h5']));
        gUngroup.addEventListener('click', (e) => {
          e.stopPropagation();
          ungroupById?.(gid);
        });

        gactions.append(gEye, gLock, gUp, gDown, gUngroup);
        grow.append(badge, gname, gactions);
        grow.addEventListener('click', (e) => {
          selectGroup?.(gid, { additive: e.shiftKey });
        });
        layersListEl.appendChild(grow);

        for (let k = i; k >= start; k--) {
          layersListEl.appendChild(buildLayerRow(shapes[k], k, shapes.length, true));
        }
        i = start - 1;
      } else {
        layersListEl.appendChild(buildLayerRow(shapes[i], i, shapes.length, false));
        i--;
      }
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

  function syncInspector() {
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
          const pivot = getTransformPivot([shape], state.refAnchor);
          inspectorGeomEl.append(
            buildGeomField('X', shape.x, (v) => mutateGeom((s) => (s.x = v))),
            buildGeomField('Y', shape.y, (v) => mutateGeom((s) => (s.y = v))),
            buildGeomField('D', shape.d, (v) => {
              const f = Math.max(2, v) / Math.max(1, shape.d);
              mutateGeom((s) => {
                const scaled = scaleShape(s, f, f, pivot.x, pivot.y);
                s.x = scaled.x;
                s.y = scaled.y;
                s.d = scaled.d;
              });
            })
          );
        } else if (shape.type === 'ellipse' || shape.type === 'rect') {
          inspectorGeomEl.append(
            buildGeomField('X', shape.x, (v) => mutateGeom((s) => (s.x = v))),
            buildGeomField('Y', shape.y, (v) => mutateGeom((s) => (s.y = v))),
            buildGeomField('W', shape.w, (v) => {
              const nw = Math.max(2, v);
              const nh = state.lockAspect ? Math.max(2, (nw * shape.h) / Math.max(1, shape.w)) : shape.h;
              mutateGeom((s) => scaleBoxFromAnchor(s, nw, nh, state.refAnchor));
            }),
            buildGeomField('H', shape.h, (v) => {
              const nh = Math.max(2, v);
              const nw = state.lockAspect ? Math.max(2, (nh * shape.w) / Math.max(1, shape.h)) : shape.w;
              mutateGeom((s) => scaleBoxFromAnchor(s, nw, nh, state.refAnchor));
            })
          );
        } else if (shape.type === 'line') {
          inspectorGeomEl.append(
            buildGeomField('X1', shape.x1, (v) => mutateGeom((s) => (s.x1 = v))),
            buildGeomField('Y1', shape.y1, (v) => mutateGeom((s) => (s.y1 = v))),
            buildGeomField('X2', shape.x2, (v) => mutateGeom((s) => (s.x2 = v))),
            buildGeomField('Y2', shape.y2, (v) => mutateGeom((s) => (s.y2 = v)))
          );
        } else if (shape.type === 'text') {
          inspectorGeomEl.append(
            buildGeomField('X', shape.x, (v) => mutateGeom((s) => (s.x = v))),
            buildGeomField('Y', shape.y, (v) => mutateGeom((s) => (s.y = v)))
          );
        } else if (shape.type === 'path') {
          const b = getShapeBounds(shape);
          const pivot = getTransformPivot([shape], state.refAnchor);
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
                const sx = Math.max(2, v) / Math.max(1, b.w);
                const sy = state.lockAspect ? sx : 1;
                mutateGeom((s) => {
                  s.points = scaleShape(s, sx, sy, pivot.x, pivot.y).points;
                });
              })
            );
          }
          if (b.h >= 1) {
            fields.push(
              buildGeomField('H', b.h, (v) => {
                const sy = Math.max(2, v) / Math.max(1, b.h);
                const sx = state.lockAspect ? sy : 1;
                mutateGeom((s) => {
                  s.points = scaleShape(s, sx, sy, pivot.x, pivot.y).points;
                });
              })
            );
          }
          inspectorGeomEl.append(...fields);
        }

        const isText = shape.type === 'text';
        if (inspectorTextBlock) {
          inspectorTextBlock.hidden = !isText;
          if (isText) {
            if (inspTextContent && document.activeElement !== inspTextContent) {
              inspTextContent.value = String(shape.text ?? '');
            }
            if (fontPickerLabel) {
              const fam = shape.fontFamily || 'Inter';
              fontPickerLabel.textContent = fam;
              fontPickerLabel.style.fontFamily = `"${fam}", sans-serif`;
            }
            if (inspTextWeight) inspTextWeight.value = String(Number(shape.fontWeight) >= 600 || shape.fontWeight === 'bold' ? 700 : 400);
            if (inspTextSize && document.activeElement !== inspTextSize) inspTextSize.value = String(roundNum(Number(shape.fontSize) || 64, 0));
            if (inspTextSpacing && document.activeElement !== inspTextSpacing) inspTextSpacing.value = String(roundNum(Number(shape.letterSpacing) || 0, 1));
            if (inspTextLeading && document.activeElement !== inspTextLeading) inspTextLeading.value = String(roundNum(Number(shape.lineHeight) || 1.15, 2));
            for (const b of textAlignBtns) {
              b.classList.toggle('active', b.dataset.textAlign === (shape.align || 'left'));
            }
            if (outlineFontNote) {
              const customName = state.customOutlineFontName;
              outlineFontNote.hidden = !customName;
              outlineFontNote.textContent = customName ? `Outline font: ${customName}` : '';
            }
          }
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
        const cb = getCombinedBounds(selected);
        const pivot = getTransformPivot(selected, state.refAnchor);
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
        if (inspectorTextBlock) inspectorTextBlock.hidden = true;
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

      const opPct = primary.opacity != null ? roundNum(primary.opacity, 0) : 100;
      if (inspOpacity) inspOpacity.value = String(Math.max(0, Math.min(100, opPct)));
      if (inspOpacityVal) inspOpacityVal.textContent = `${opPct}%`;

      if (btnGroup) {
        const uniqGroups = new Set(selected.map((s) => s.groupId || null));
        const alreadyOneGroup = selected.every((s) => s.groupId) && uniqGroups.size === 1;
        btnGroup.disabled = selected.length < 2 || alreadyOneGroup;
      }
      if (btnUngroup) {
        btnUngroup.disabled = !selected.some((s) => s.groupId);
      }
      if (pathfinderBlockEl) {
        pathfinderBlockEl.hidden = selected.length < 2;
      }

      const allLines = selected.every((s) => s.type === 'line');
      inspFillGroup.hidden = allLines;
      if (!allLines) {
        const fillable = selected.find((s) => s.type !== 'line') || primary;
        const hasFillOrGrad = Boolean(fillable.fill || fillable.gradient);
        inspFillEnabled.checked = hasFillOrGrad;
        const mode = fillable.gradient ? fillable.gradient.type || 'linear' : 'solid';
        for (const btn of fillModeBtns) {
          btn.classList.toggle('active', btn.dataset.fillMode === mode);
          btn.disabled = !hasFillOrGrad;
        }
        if (inspSolidFillControls) inspSolidFillControls.hidden = mode !== 'solid';
        if (inspGradControls) inspGradControls.hidden = mode === 'solid' || !hasFillOrGrad;
        if (mode === 'solid') {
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
        } else if (fillable.gradient) {
          const stops = getGradientStops(fillable.gradient);
          const selIdx = Math.max(0, Math.min(stops.length - 1, Number(state.selectedGradStopIdx) || 0));
          state.selectedGradStopIdx = selIdx;
          if (gradBarTrack) {
            gradBarTrack.style.background = formatCssGradient({ ...fillable.gradient, type: 'linear', angle: 0 });
          }
          if (gradStopsLayer) {
            gradStopsLayer.innerHTML = '';
            stops.forEach((st, idx) => {
              const handle = document.createElement('button');
              handle.type = 'button';
              handle.className = `grad-stop-handle${idx === selIdx ? ' active' : ''}`;
              handle.style.left = `${roundNum(st.pos * 100, 1)}%`;
              handle.style.background = st.color;
              handle.dataset.stopIndex = String(idx);
              handle.title = `${st.color} at ${Math.round(st.pos * 100)}%`;
              handle.setAttribute('aria-label', `Gradient stop ${idx + 1} at ${Math.round(st.pos * 100)}%`);
              gradStopsLayer.appendChild(handle);
            });
          }
          const curStop = stops[selIdx];
          if (curStop) {
            if (inspGradStopColor) inspGradStopColor.value = curStop.color;
            if (inspGradStopHex && document.activeElement !== inspGradStopHex) inspGradStopHex.value = curStop.color;
            if (inspGradStopPos && document.activeElement !== inspGradStopPos) inspGradStopPos.value = String(Math.round(curStop.pos * 100));
          }
          if (btnGradRemoveStop) btnGradRemoveStop.hidden = stops.length <= 2;
          if (inspGradAngleRow) inspGradAngleRow.hidden = mode !== 'linear';
          const ang = ((roundNum(Number(fillable.gradient.angle) || 0, 0) % 360) + 360) % 360;
          if (inspGradAngle) inspGradAngle.value = String(ang);
          if (inspGradAngleVal) inspGradAngleVal.textContent = `${ang}°`;
          for (const p of gradAnglePills) {
            p.classList.toggle('active', Number(p.dataset.gradAngle) === ang);
          }
        }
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

  return {
    syncInspectorVisibility,
    setInspectorOpen,
    syncInspector,
    syncAlignUI,
    syncDistributeButtons,
    syncRefAnchorUI,
    renderGuidesList,
    renderLayersList,
    getDistributeGapValue,
  };
}
