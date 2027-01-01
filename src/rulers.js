import { roundNum } from './model.js';

function pickNiceStep(scale, minSpacingPx = 56) {
  const candidates = [5, 10, 20, 25, 50, 100, 200, 250, 500, 1000, 2000];
  const minUnits = minSpacingPx / Math.max(0.05, scale);
  for (const c of candidates) {
    if (c >= minUnits) return c;
  }
  return 2000;
}

export function createRulersController({
  stageEl,
  frameEl,
  topCanvas,
  leftCanvas,
  cornerEl,
  state,
  getDisplaySize,
}) {
  let cursorClient = null;

  function readColors() {
    const cs = window.getComputedStyle(document.documentElement);
    const get = (name, fb) => cs.getPropertyValue(name).trim() || fb;
    return {
      bg: get('--color-surface', '#111111'),
      artBg: get('--color-bg', '#050505'),
      border: get('--color-border', '#262626'),
      tick: get('--color-text-muted', '#737373'),
      label: get('--color-text-muted', '#9ca3af'),
      accent: get('--color-accent', '#e0475b'),
      guide: '#4da6ff',
    };
  }

  function resizeCanvasHiDpi(canvas, cssW, cssH) {
    const dpr = Math.max(1, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(cssW));
    const h = Math.max(1, Math.round(cssH));
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const pw = Math.round(w * dpr);
    const ph = Math.round(h * dpr);
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, w, h };
  }

  function render() {
    if (!topCanvas || !leftCanvas || !cornerEl) return;
    const visible = Boolean(state.showRulers && state.mode !== 'custom');
    stageEl.classList.toggle('has-rulers', visible);
    topCanvas.hidden = !visible;
    leftCanvas.hidden = !visible;
    cornerEl.hidden = !visible;
    if (!visible) return;

    const sr = stageEl.getBoundingClientRect();
    const fr = frameEl.getBoundingClientRect();
    if (sr.width <= 0 || sr.height <= 0 || fr.width <= 0 || fr.height <= 0) return;

    const thickness = window.innerWidth <= 600 ? 16 : 20;
    const { width: docW, height: docH } = getDisplaySize();
    const scaleX = fr.width / Math.max(1, docW);
    const scaleY = fr.height / Math.max(1, docH);
    const originX = fr.left - sr.left + 1;
    const originY = fr.top - sr.top + 1;
    const colors = readColors();

    cornerEl.style.width = `${thickness}px`;
    cornerEl.style.height = `${thickness}px`;
    topCanvas.style.left = `${thickness}px`;
    leftCanvas.style.top = `${thickness}px`;

    // ── Horizontal top ruler ──
    const topW = Math.max(1, sr.width - thickness);
    const { ctx: tCtx, w: tw, h: th } = resizeCanvasHiDpi(topCanvas, topW, thickness);
    tCtx.fillStyle = colors.bg;
    tCtx.fillRect(0, 0, tw, th);

    const artStartX = originX - thickness;
    const artEndX = artStartX + fr.width - 2;
    tCtx.fillStyle = colors.artBg;
    tCtx.fillRect(artStartX, 0, Math.max(0, artEndX - artStartX), th);

    const stepX = pickNiceStep(scaleX);
    const minorDivX = stepX >= 100 ? 10 : stepX >= 20 ? 4 : 2;
    const minorStepX = stepX / minorDivX;
    const minUnitX = Math.floor((0 - artStartX) / Math.max(0.01, scaleX) / minorStepX) * minorStepX;
    const maxUnitX = Math.ceil((tw - artStartX) / Math.max(0.01, scaleX) / minorStepX) * minorStepX;

    tCtx.strokeStyle = colors.tick;
    tCtx.fillStyle = colors.label;
    tCtx.font = '9px "Departure Mono", ui-monospace, monospace';
    tCtx.textBaseline = 'top';
    tCtx.textAlign = 'left';
    tCtx.lineWidth = 1;

    for (let u = minUnitX; u <= maxUnitX; u += minorStepX) {
      const px = Math.round(artStartX + u * scaleX) + 0.5;
      if (px < -1 || px > tw + 1) continue;
      const isMajor = Math.abs(Math.round(u / stepX) * stepX - u) < 0.01;
      const isMid = !isMajor && minorDivX % 2 === 0 && Math.abs(Math.round(u / (stepX / 2)) * (stepX / 2) - u) < 0.01;
      const tickH = isMajor ? th * 0.72 : isMid ? th * 0.44 : th * 0.25;
      tCtx.beginPath();
      tCtx.moveTo(px, th);
      tCtx.lineTo(px, th - tickH);
      tCtx.stroke();
      if (isMajor) {
        const label = String(roundNum(u, 0));
        const labelW = tCtx.measureText(label).width;
        if (px + 3 + labelW <= tw - 2 && px + 3 >= 2) {
          tCtx.textAlign = 'left';
          tCtx.fillText(label, px + 3, 2);
        } else if (px - 3 - labelW >= 2 && px - 3 <= tw - 2) {
          tCtx.textAlign = 'right';
          tCtx.fillText(label, px - 3, 2);
        }
      }
    }

    if (state.showGuides) {
      tCtx.strokeStyle = colors.guide;
      tCtx.lineWidth = 1.5;
      for (const g of state.userGuides) {
        if (g.axis !== 'x') continue;
        const px = Math.round(artStartX + g.pos * scaleX) + 0.5;
        if (px < 0 || px > tw) continue;
        tCtx.beginPath();
        tCtx.moveTo(px, th - 8);
        tCtx.lineTo(px, th);
        tCtx.stroke();
      }
    }

    if (cursorClient) {
      const cx = cursorClient.x - sr.left - thickness;
      if (cx >= 0 && cx <= tw) {
        tCtx.strokeStyle = colors.accent;
        tCtx.lineWidth = 1;
        tCtx.beginPath();
        tCtx.moveTo(Math.round(cx) + 0.5, 0);
        tCtx.lineTo(Math.round(cx) + 0.5, th);
        tCtx.stroke();
      }
    }

    tCtx.strokeStyle = colors.border;
    tCtx.lineWidth = 1;
    tCtx.beginPath();
    tCtx.moveTo(0, th - 0.5);
    tCtx.lineTo(tw, th - 0.5);
    tCtx.stroke();

    // ── Vertical left ruler ──
    const leftH = Math.max(1, sr.height - thickness);
    const { ctx: lCtx, w: lw, h: lh } = resizeCanvasHiDpi(leftCanvas, thickness, leftH);
    lCtx.fillStyle = colors.bg;
    lCtx.fillRect(0, 0, lw, lh);

    const artStartY = originY - thickness;
    const artEndY = artStartY + fr.height - 2;
    lCtx.fillStyle = colors.artBg;
    lCtx.fillRect(0, artStartY, lw, Math.max(0, artEndY - artStartY));

    const stepY = pickNiceStep(scaleY);
    const minorDivY = stepY >= 100 ? 10 : stepY >= 20 ? 4 : 2;
    const minorStepY = stepY / minorDivY;
    const minUnitY = Math.floor((0 - artStartY) / Math.max(0.01, scaleY) / minorStepY) * minorStepY;
    const maxUnitY = Math.ceil((lh - artStartY) / Math.max(0.01, scaleY) / minorStepY) * minorStepY;

    lCtx.strokeStyle = colors.tick;
    lCtx.fillStyle = colors.label;
    lCtx.font = '9px "Departure Mono", ui-monospace, monospace';
    lCtx.textBaseline = 'top';
    lCtx.textAlign = 'right';
    lCtx.lineWidth = 1;

    for (let u = minUnitY; u <= maxUnitY; u += minorStepY) {
      const py = Math.round(artStartY + u * scaleY) + 0.5;
      if (py < -1 || py > lh + 1) continue;
      const isMajor = Math.abs(Math.round(u / stepY) * stepY - u) < 0.01;
      const isMid = !isMajor && minorDivY % 2 === 0 && Math.abs(Math.round(u / (stepY / 2)) * (stepY / 2) - u) < 0.01;
      const tickW = isMajor ? lw * 0.72 : isMid ? lw * 0.44 : lw * 0.25;
      lCtx.beginPath();
      lCtx.moveTo(lw, py);
      lCtx.lineTo(lw - tickW, py);
      lCtx.stroke();
      if (isMajor) {
        const label = String(roundNum(u, 0));
        const labelW = lCtx.measureText(label).width;
        const flipUp = py + 3 + labelW > lh - 2;
        lCtx.save();
        lCtx.translate(2, flipUp ? py - 3 : py + 3);
        lCtx.rotate(-Math.PI / 2);
        lCtx.textAlign = flipUp ? 'left' : 'right';
        if (!flipUp || py - 3 - labelW >= 2) {
          lCtx.fillText(label, 0, 0);
        }
        lCtx.restore();
      }
    }

    if (state.showGuides) {
      lCtx.strokeStyle = colors.guide;
      lCtx.lineWidth = 1.5;
      for (const g of state.userGuides) {
        if (g.axis !== 'y') continue;
        const py = Math.round(artStartY + g.pos * scaleY) + 0.5;
        if (py < 0 || py > lh) continue;
        lCtx.beginPath();
        lCtx.moveTo(lw - 8, py);
        lCtx.lineTo(lw, py);
        lCtx.stroke();
      }
    }

    if (cursorClient) {
      const cy = cursorClient.y - sr.top - thickness;
      if (cy >= 0 && cy <= lh) {
        lCtx.strokeStyle = colors.accent;
        lCtx.lineWidth = 1;
        lCtx.beginPath();
        lCtx.moveTo(0, Math.round(cy) + 0.5);
        lCtx.lineTo(lw, Math.round(cy) + 0.5);
        lCtx.stroke();
      }
    }

    lCtx.strokeStyle = colors.border;
    lCtx.lineWidth = 1;
    lCtx.beginPath();
    lCtx.moveTo(lw - 0.5, 0);
    lCtx.lineTo(lw - 0.5, lh);
    lCtx.stroke();
  }

  function setCursor(clientX, clientY) {
    cursorClient = clientX == null || clientY == null ? null : { x: clientX, y: clientY };
    render();
  }

  return { render, setCursor };
}
