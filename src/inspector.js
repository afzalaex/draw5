import {
  formatCssColor,
  getColorAlphaPercent,
  getCombinedBounds,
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
        if (e.shiftKey) toggleSelection(shape.id);
        else setSelection([shape.id]);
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
