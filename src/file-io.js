import { ensureUniqueShapeIds } from './model.js';
import { tryParseP5ToModel } from './codegen.js';
import { modelToSVG, svgToModel } from './svg.js';

export function downloadFile(filename, content, mimeType) {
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

function emptyFileLink() {
  return { handle: null, name: null, kind: null, savedContent: null };
}

function deriveGenFilename(drawName) {
  if (!drawName) return 'sketch.js';
  const base = String(drawName).replace(/\.(svg|js|mjs|p5)$/i, '').trim() || 'sketch';
  return base.endsWith('-gen') ? `${base}.js` : `${base}-gen.js`;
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

function eventHasFiles(event) {
  const types = event.dataTransfer?.types;
  return Boolean(types && Array.from(types).includes('Files'));
}

export function createFileIOController({
  state,
  getJsValue,
  getSvgValue,
  setJsValue,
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
  setSvgPausedBadge,
}) {
  const btnSave = document.getElementById('btn-save');
  const saveDirtyDotEl = document.getElementById('save-dirty-dot');
  const btnSaveAs = document.getElementById('btn-save-as');
  const btnOpenReplace = document.getElementById('btn-open-replace');
  const btnOpenMerge = document.getElementById('btn-open-merge');
  const fileOpenInput = document.getElementById('file-open-input');
  const dropOverlayEl = document.getElementById('drop-overlay');

  let pendingFileMerge = false;
  let dragDepth = 0;

  function activeFileLink() {
    return state.fileLinks[state.mode === 'custom' ? 'custom' : 'model'];
  }

  function clearFileLink(modeKey = state.mode === 'custom' ? 'custom' : 'model') {
    state.fileLinks[modeKey] = emptyFileLink();
  }

  function getFileContentForKind(kind) {
    if (kind === 'js') return getJsValue();
    if (state.svgOpen) return getSvgValue();
    return modelToSVG(state.model);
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
      btnSave.title = dirty
        ? `Save changes to ${fl.name} (Ctrl/Cmd+S)`
        : `Saved to ${fl.name} (Ctrl/Cmd+S)`;
    } else if (state.mode === 'custom' && drawLink?.name) {
      btnSave.title = `Save generative sketch as ${deriveGenFilename(drawLink.name)} (${drawLink.name} stays safe in Draw mode)`;
    } else {
      btnSave.title = supportsSavePicker()
        ? 'Save to PC and update on future saves (Ctrl/Cmd+S)'
        : 'Download file (Ctrl/Cmd+S)';
    }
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

  function openGenerativeCode(code, label) {
    state.generativeCode = code;
    state.mode = 'custom';
    state.customCanvasSize = null;
    state.overlayShapes = [];
    clearSelection();
    state.penDraft = null;
    setJsValue(code);
    setSvgPausedBadge();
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

  return {
    activeFileLink,
    isFileDirty,
    syncSaveUI,
    saveToPc,
    openFilePicker,
  };
}
