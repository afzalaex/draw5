import { rgbToHex } from './model.js';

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

function randomIntInclusive(lo, hi) {
  return lo + Math.floor(Math.random() * (hi - lo + 1));
}

export function createPaletteController({
  state,
  copyText,
  copyWithFeedback,
  showToast,
  applyFillHex,
  applyStrokeHex,
  closeAllMenus,
}) {
  const btnPalette = document.getElementById('btn-palette');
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

  const paletteState = {
    ...loadPaletteSettings(),
    swatches: [],
  };

  function persist() {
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

  function getEffectiveRanges() {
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

  function getExpression() {
    const ranges = getEffectiveRanges();
    return `color(random(${ranges.r[0]}, ${ranges.r[1]}), random(${ranges.g[0]}, ${ranges.g[1]}), random(${ranges.b[0]}, ${ranges.b[1]}));`;
  }

  function getP5Snippet() {
    const ranges = getEffectiveRanges();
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

  function syncInputs() {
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
    palExprEl.textContent = getExpression();
    palCopyHexBtn.textContent = paletteState.count === 1 ? 'Copy hex' : 'Copy hexes';
  }

  function renderSwatches() {
    palSwatchesEl.innerHTML = '';
    const canApply = state.mode === 'model';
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
      if (canApply) {
        const actions = document.createElement('div');
        actions.className = 'palette-swatch-actions';

        const fillBtn = document.createElement('button');
        fillBtn.type = 'button';
        fillBtn.className = 'palette-fill-btn';
        fillBtn.textContent = 'Fill';
        fillBtn.title = `Set active Fill color to ${hex}`;
        fillBtn.addEventListener('click', () => applyFillHex(hex));

        const strokeBtn = document.createElement('button');
        strokeBtn.type = 'button';
        strokeBtn.className = 'palette-fill-btn';
        strokeBtn.textContent = 'Stroke';
        strokeBtn.title = `Set active Stroke color to ${hex}`;
        strokeBtn.addEventListener('click', () => applyStrokeHex(hex));

        actions.append(fillBtn, strokeBtn);
        meta.appendChild(actions);
      }
      card.append(chip, meta);
      palSwatchesEl.appendChild(card);
    }
  }

  function roll() {
    const ranges = getEffectiveRanges();
    const next = [];
    for (let i = 0; i < paletteState.count; i++) {
      next.push([
        randomIntInclusive(ranges.r[0], ranges.r[1]),
        randomIntInclusive(ranges.g[0], ranges.g[1]),
        randomIntInclusive(ranges.b[0], ranges.b[1]),
      ]);
    }
    paletteState.swatches = next;
    palExprEl.textContent = getExpression();
    renderSwatches();
  }

  function open() {
    closeAllMenus();
    syncInputs();
    if (paletteState.swatches.length !== paletteState.count) {
      roll();
    } else {
      renderSwatches();
    }
    paletteModalEl.hidden = false;
    palRollBtn.focus();
  }

  function close() {
    paletteModalEl.hidden = true;
  }

  function isOpen() {
    return Boolean(paletteModalEl && !paletteModalEl.hidden);
  }

  if (btnPalette) {
    btnPalette.addEventListener('click', open);
    paletteModalCloseBtn.addEventListener('click', close);
    paletteModalDoneBtn.addEventListener('click', close);
    paletteModalEl.addEventListener('click', (event) => {
      if (event.target === paletteModalEl) close();
    });

    palModeSharedBtn.addEventListener('click', () => {
      if (paletteState.mode === 'shared') return;
      paletteState.mode = 'shared';
      persist();
      syncInputs();
      roll();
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
      persist();
      syncInputs();
      roll();
    });

    const bindRangeInput = (el, key) => {
      const apply = (commit) => {
        const val = clampByte(el.value, paletteState[key]);
        paletteState[key] = val;
        if (commit) el.value = String(val);
        persist();
        palExprEl.textContent = getExpression();
        roll();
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
      persist();
      roll();
    };
    palCountInput.addEventListener('input', () => applyCount(false));
    palCountInput.addEventListener('change', () => applyCount(true));

    for (const presetBtn of palPresetBtns) {
      presetBtn.addEventListener('click', () => {
        paletteState.mode = 'shared';
        paletteState.min = clampByte(presetBtn.dataset.min, 155);
        paletteState.max = clampByte(presetBtn.dataset.max, 255);
        persist();
        syncInputs();
        roll();
      });
    }

    palRollBtn.addEventListener('click', roll);
    palCopyExprBtn.addEventListener('click', () => copyWithFeedback(palCopyExprBtn, getExpression()));
    palCopyHexBtn.addEventListener('click', async () => {
      const text = paletteState.swatches.map((rgb) => rgbToHex(rgb)).join(', ');
      const ok = await copyText(text);
      const label =
        paletteState.swatches.length === 1 ? `Copied ${text}` : `Copied ${paletteState.swatches.length} hex codes`;
      showToast(ok ? label : 'Clipboard access blocked', ok ? 'synced' : 'error', 2600);
    });
    palCopyP5Btn.addEventListener('click', async () => {
      const ok = await copyText(getP5Snippet());
      showToast(ok ? 'Copied p5.js palette snippet' : 'Clipboard access blocked', ok ? 'synced' : 'error', 2600);
    });
  }

  return { open, close, isOpen };
}
