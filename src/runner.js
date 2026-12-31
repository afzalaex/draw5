import { getAllLoadedFaces, isSystemFont, loadFontFaces } from './fonts.js';

function resolveP5ScriptUrl() {
  return new URL('./vendor/p5.min.js', window.location.href).href;
}

function safeJsonForScript(value) {
  return JSON.stringify(value)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function buildSharedHeadAndBridge(p5Url, runId) {
  const safeP5Url = p5Url.replace(/"/g, '&quot;');
  return `<head>
  <meta charset="UTF-8" />
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body {
      width: 100%;
      height: 100%;
      overflow: hidden;
      background: transparent;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    main {
      width: 100%;
      height: 100%;
      display: flex;
      align-items: center;
      justify-content: center;
    }
    canvas {
      display: block;
      width: 100% !important;
      height: 100% !important;
      object-fit: contain;
    }
  </style>
</head>
<body>
  <main id="sketch-root"></main>
  <script>
    (function () {
      var RUN_ID = ${safeJsonForScript(runId)};
      function send(type, payload) {
        try {
          parent.postMessage(Object.assign({ source: 'draw5-runner', runId: RUN_ID, type: type }, payload), '*');
        } catch (_) {}
      }

      function formatError(err) {
        if (!err) return 'Unknown error';
        if (typeof err === 'string') return err;
        return err.message ? (err.name ? err.name + ': ' + err.message : err.message) : String(err);
      }

      function formatArg(arg) {
        if (typeof arg === 'string') return arg;
        try { return JSON.stringify(arg); } catch (_) { return String(arg); }
      }

      ['log', 'warn', 'error'].forEach(function (level) {
        var orig = console[level];
        console[level] = function () {
          var args = Array.prototype.slice.call(arguments);
          send('console', { level: level, message: args.map(formatArg).join(' ') });
          if (orig) orig.apply(console, arguments);
        };
      });

      window.addEventListener('error', function (event) {
        send('error', {
          message: event.message || formatError(event.error),
          line: typeof event.lineno === 'number' ? event.lineno : null
        });
      });

      window.addEventListener('unhandledrejection', function (event) {
        send('error', { message: formatError(event.reason), line: null });
      });

      window.addEventListener('message', function (event) {
        var data = event.data;
        if (!data || data.source !== 'draw5-host') return;
        if (data.type === 'request-png') {
          try {
            var canvas = document.querySelector('#sketch-root canvas');
            if (!canvas) {
              send('png-error', { requestId: data.requestId, message: 'No canvas available to export.' });
              return;
            }
            send('png-data', { requestId: data.requestId, dataUrl: canvas.toDataURL('image/png') });
          } catch (err) {
            send('png-error', { requestId: data.requestId, message: formatError(err) });
          }
        } else if (data.type === 'draw-model' && typeof window.__draw5RenderModel === 'function') {
          try {
            window.__draw5RenderModel(data.model);
          } catch (err) {
            send('error', { message: formatError(err) });
          }
        } else if (data.type === 'repaint' && typeof window.__draw5Repaint === 'function') {
          try {
            window.__draw5Repaint();
          } catch (_) {}
        } else if (data.type === 'load-fonts' && typeof FontFace === 'function') {
          var list = Array.isArray(data.faces) ? data.faces : [];
          var loads = [];
          window.__d5Fonts = window.__d5Fonts || {};
          for (var fi = 0; fi < list.length; fi++) {
            var spec = list[fi];
            if (!spec || !spec.family || !spec.dataUrl) continue;
            var fkey = spec.family + ':' + (spec.weight || '400') + ':' + (spec.style || 'normal');
            if (window.__d5Fonts[fkey]) continue;
            window.__d5Fonts[fkey] = true;
            loads.push(
              new FontFace(spec.family, 'url(' + spec.dataUrl + ')', {
                weight: String(spec.weight || '400'),
                style: spec.style || 'normal'
              }).load().then(function (f) { document.fonts.add(f); }).catch(function () {})
            );
          }
          if (loads.length > 0) {
            Promise.all(loads).then(function () {
              if (typeof window.__draw5Repaint === 'function') window.__draw5Repaint();
            }).catch(function () {});
          }
        }
      });

      window.__draw5Send = send;
    })();
  </script>
  <script src="${safeP5Url}"></script>`;
}

/**
 * Persistent sandboxed iframe srcdoc for Draw mode.
 * Boots p5.js once and repaints model updates in <1ms via postMessage — zero blink/glitch!
 */
function buildModelSrcdoc(initialModel, p5Url, runId) {
  const safeModelLiteral = safeJsonForScript(initialModel);
  return `<!DOCTYPE html>
<html lang="en">
${buildSharedHeadAndBridge(p5Url, runId)}
  <script>
    (function () {
      var send = window.__draw5Send || function () {};
      if (typeof window.p5 !== 'function') {
        send('error', { message: 'Failed to load p5.js inside the sandbox.' });
        return;
      }

      var container = document.getElementById('sketch-root');
      var currentModel = ${safeModelLiteral};
      var p5Instance = null;

      function applyColor(p, method, c) {
        if (!c || !c.length) return false;
        if (c.length === 1) p[method](c[0]);
        else if (c.length === 2) p[method](c[0], c[1]);
        else if (c.length === 3) p[method](c[0], c[1], c[2]);
        else p[method](c[0], c[1], c[2], c[3]);
        return true;
      }

      function applyGradient(p, g, bx, by, bw, bh) {
        var ctx = p.drawingContext;
        if (!ctx || !g) return;
        var w = Math.max(1, bw);
        var h = Math.max(1, bh);
        var cx = bx + w * 0.5;
        var cy = by + h * 0.5;
        var grad;
        if (g.type === 'radial') {
          grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(w, h) * 0.5);
        } else {
          var rad = ((Number(g.angle) || 0) * Math.PI) / 180;
          var dx = Math.cos(rad);
          var dy = Math.sin(rad);
          var len = Math.abs(dx) * w * 0.5 + Math.abs(dy) * h * 0.5;
          grad = ctx.createLinearGradient(cx - dx * len, cy - dy * len, cx + dx * len, cy + dy * len);
        }
        if (Array.isArray(g.stops) && g.stops.length >= 2) {
          var sorted = g.stops.slice().sort(function (a, b) { return (Number(a.pos) || 0) - (Number(b.pos) || 0); });
          for (var si = 0; si < sorted.length; si++) {
            grad.addColorStop(Math.max(0, Math.min(1, Number(sorted[si].pos) || 0)), sorted[si].color || '#ffffff');
          }
        } else {
          grad.addColorStop(0, g.from || '#e0475b');
          grad.addColorStop(1, g.to || '#4da6ff');
        }
        p.fill(255);
        ctx.fillStyle = grad;
      }

      function pathBounds(s) {
        var pts = s.points || [];
        var hList = s.handles || null;
        var minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        var grow = function (px, py) {
          if (px < minX) minX = px;
          if (py < minY) minY = py;
          if (px > maxX) maxX = px;
          if (py > maxY) maxY = py;
        };
        for (var k = 0; k < pts.length; k++) {
          grow(pts[k][0], pts[k][1]);
          if (hList && hList[k]) {
            if (hList[k].in) grow(hList[k].in[0], hList[k].in[1]);
            if (hList[k].out) grow(hList[k].out[0], hList[k].out[1]);
          }
        }
        if (!isFinite(minX)) return { x: 0, y: 0, w: 1, h: 1 };
        return { x: minX, y: minY, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
      }

      function emitRing(p, pts, hList, closed) {
        if (!pts || !pts.length) return;
        p.vertex(pts[0][0], pts[0][1]);
        for (var j = 1; j < pts.length; j++) {
          var prevH = hList && hList[j - 1];
          var currH = hList && hList[j];
          if ((prevH && prevH.out) || (currH && currH.in)) {
            var c1 = (prevH && prevH.out) || pts[j - 1];
            var c2 = (currH && currH.in) || pts[j];
            p.bezierVertex(c1[0], c1[1], c2[0], c2[1], pts[j][0], pts[j][1]);
          } else {
            p.vertex(pts[j][0], pts[j][1]);
          }
        }
        if (closed && pts.length >= 2) {
          var lastH = hList && hList[pts.length - 1];
          var firstH = hList && hList[0];
          if ((lastH && lastH.out) || (firstH && firstH.in)) {
            var lc1 = (lastH && lastH.out) || pts[pts.length - 1];
            var lc2 = (firstH && firstH.in) || pts[0];
            p.bezierVertex(lc1[0], lc1[1], lc2[0], lc2[1], pts[0][0], pts[0][1]);
          }
        }
      }

      function paint(p, model) {
        if (!model) return;
        var w = Math.max(1, Number(model.width) || 1000);
        var h = Math.max(1, Number(model.height) || 1000);
        if (p.width !== w || p.height !== h) {
          p.resizeCanvas(w, h);
        }
        p.colorMode(p.RGB, 255);
        p.rectMode(p.CORNER);
        p.ellipseMode(p.CENTER);
        p.strokeCap(p.ROUND);
        p.strokeJoin(p.ROUND);
        applyColor(p, 'background', model.background || [0, 0, 0]);

        var shapes = model.shapes || [];
        var editingTextId = model.editingTextId || null;
        for (var i = 0; i < shapes.length; i++) {
          var s = shapes[i];
          if (s.hidden || (editingTextId && s.id === editingTextId)) continue;
          var hasOp = s.opacity != null && s.opacity < 100;
          if (hasOp) {
            p.push();
            p.drawingContext.globalAlpha *= Math.max(0, Math.min(1, s.opacity / 100));
          }
          if (s.type === 'line') {
            p.noFill();
            applyColor(p, 'stroke', s.stroke || [255, 255, 255]);
            p.strokeWeight(s.strokeWeight != null ? s.strokeWeight : 2);
            p.line(s.x1, s.y1, s.x2, s.y2);
            if (hasOp) p.pop();
            continue;
          }
          var hasGrad = Boolean(s.gradient && s.gradient.from && s.gradient.to);
          if (s.fill || hasGrad) applyColor(p, 'fill', s.fill || [255, 255, 255]);
          else p.noFill();

          if (s.stroke) {
            applyColor(p, 'stroke', s.stroke);
            p.strokeWeight(s.strokeWeight != null ? s.strokeWeight : 2);
          } else {
            p.noStroke();
          }

          if (s.type === 'circle') {
            if (hasGrad) applyGradient(p, s.gradient, s.x - s.d * 0.5, s.y - s.d * 0.5, s.d, s.d);
            p.circle(s.x, s.y, s.d);
          } else if (s.type === 'ellipse') {
            var eRot = Number(s.rotation) || 0;
            if (Math.abs(eRot) >= 0.05) {
              p.push();
              p.translate(s.x, s.y);
              p.rotate(p.radians(eRot));
              if (hasGrad) applyGradient(p, s.gradient, -s.w * 0.5, -s.h * 0.5, s.w, s.h);
              p.ellipse(0, 0, s.w, s.h);
              p.pop();
            } else {
              if (hasGrad) applyGradient(p, s.gradient, s.x - s.w * 0.5, s.y - s.h * 0.5, s.w, s.h);
              p.ellipse(s.x, s.y, s.w, s.h);
            }
          } else if (s.type === 'rect') {
            var rRot = Number(s.rotation) || 0;
            if (Math.abs(rRot) >= 0.05) {
              p.push();
              p.translate(s.x + s.w * 0.5, s.y + s.h * 0.5);
              p.rotate(p.radians(rRot));
              if (hasGrad) applyGradient(p, s.gradient, -s.w * 0.5, -s.h * 0.5, s.w, s.h);
              p.rect(-s.w * 0.5, -s.h * 0.5, s.w, s.h);
              p.pop();
            } else {
              if (hasGrad) applyGradient(p, s.gradient, s.x, s.y, s.w, s.h);
              p.rect(s.x, s.y, s.w, s.h);
            }
          } else if (s.type === 'path') {
            var pts = s.points || [];
            if (pts.length === 1) {
              if (!s.stroke) {
                applyColor(p, 'stroke', s.fill || [255, 255, 255]);
              }
              p.strokeWeight(Math.max(2, s.strokeWeight != null ? s.strokeWeight : 2));
              p.point(pts[0][0], pts[0][1]);
            } else if (pts.length >= 2) {
              if (hasGrad) {
                var pb = pathBounds(s);
                applyGradient(p, s.gradient, pb.x, pb.y, pb.w, pb.h);
              }
              p.beginShape();
              emitRing(p, pts, s.handles || null, Boolean(s.closed));
              if (s.contours && s.contours.length) {
                for (var ci = 0; ci < s.contours.length; ci++) {
                  var hole = s.contours[ci];
                  if (!hole || hole.length < 3) continue;
                  var holeH = (s.contourHandles && s.contourHandles[ci]) || null;
                  p.beginContour();
                  emitRing(p, hole, holeH, true);
                  p.endContour();
                }
              }
              p.endShape(s.closed ? p.CLOSE : undefined);
            }
          } else if (s.type === 'text') {
            var txt = String(s.text != null ? s.text : 'TEXT');
            var fSize = Math.max(8, Number(s.fontSize) || 64);
            var fWeight = Number(s.fontWeight) >= 600 || s.fontWeight === 'bold' ? p.BOLD : p.NORMAL;
            var fFam = s.fontFamily || 'Inter';
            var lHeight = Math.max(0.7, Number(s.lineHeight) || 1.15);
            var lSpace = Number(s.letterSpacing) || 0;
            var tAlign = s.align === 'center' ? p.CENTER : s.align === 'right' ? p.RIGHT : p.LEFT;
            var tLines = txt.split('\\n');
            p.push();
            p.textFont(fFam);
            p.textSize(fSize);
            p.textStyle(fWeight);
            p.textLeading(fSize * lHeight);
            p.textAlign(tAlign, p.TOP);
            var hasNativeLS = Boolean(p.drawingContext && 'letterSpacing' in p.drawingContext);
            if (hasNativeLS) {
              p.drawingContext.letterSpacing = lSpace + 'px';
            }
            var ctxT = p.drawingContext;
            var prevBase = ctxT ? ctxT.textBaseline : 'top';
            if (ctxT) ctxT.textBaseline = 'top';
            var maxTW = 12;
            var inkTop = 0;
            var inkBot = Math.max(fSize * 0.9, tLines.length * fSize * lHeight);
            var gotTop = false;
            for (var li = 0; li < tLines.length; li++) {
              var tLine = tLines[li];
              var probe = tLine.length > 0 ? tLine : ' ';
              var m = ctxT && ctxT.measureText ? ctxT.measureText(probe) : null;
              var manualLS = hasNativeLS ? 0 : lSpace * Math.max(0, probe.length - 1);
              var rawLW = m ? m.width : p.textWidth(probe);
              if (m && tLine.length > 0 && isFinite(m.actualBoundingBoxRight) && isFinite(m.actualBoundingBoxLeft)) {
                rawLW = Math.max(rawLW, Math.max(0, m.actualBoundingBoxLeft) + m.actualBoundingBoxRight);
              }
              var lw = (tLine.length > 0 ? rawLW : fSize * 0.35) + manualLS;
              if (lw > maxTW) maxTW = lw;
              if (m && tLine.length > 0 && isFinite(m.actualBoundingBoxAscent) && isFinite(m.actualBoundingBoxDescent)) {
                if (!gotTop) {
                  inkTop = li * fSize * lHeight - m.actualBoundingBoxAscent;
                  gotTop = true;
                }
                inkBot = li * fSize * lHeight + m.actualBoundingBoxDescent;
              }
            }
            if (ctxT) ctxT.textBaseline = prevBase;
            var tH = Math.max(fSize * 0.5, inkBot - inkTop);
            var tLeft = s.align === 'center' ? s.x - maxTW * 0.5 : s.align === 'right' ? s.x - maxTW : s.x;
            var tCx = tLeft + maxTW * 0.5;
            var tCy = s.y + inkTop + tH * 0.5;
            var tRot = Number(s.rotation) || 0;
            if (Math.abs(tRot) >= 0.05) {
              p.translate(tCx, tCy);
              p.rotate(p.radians(tRot));
              if (hasGrad) applyGradient(p, s.gradient, -maxTW * 0.5, -tH * 0.5, maxTW, tH);
              var drawX = s.align === 'center' ? 0 : s.align === 'right' ? maxTW * 0.5 : -maxTW * 0.5;
              p.text(txt, drawX, -inkTop - tH * 0.5);
            } else {
              if (hasGrad) applyGradient(p, s.gradient, tLeft, s.y + inkTop, maxTW, tH);
              p.text(txt, s.x, s.y);
            }
            if (hasNativeLS) {
              p.drawingContext.letterSpacing = '0px';
            }
            p.pop();
          }
          if (hasOp) p.pop();
        }
      }

      window.__draw5RenderModel = function (model) {
        currentModel = model;
        if (p5Instance) {
          paint(p5Instance, currentModel);
        }
      };

      window.__draw5Repaint = function () {
        if (p5Instance && currentModel) {
          requestAnimationFrame(function () {
            if (p5Instance && currentModel) paint(p5Instance, currentModel);
          });
        }
      };

      new window.p5(function (p) {
        p5Instance = p;
        p.setup = function () {
          var w = Math.max(1, Number(currentModel.width) || 1000);
          var h = Math.max(1, Number(currentModel.height) || 1000);
          p.createCanvas(w, h);
          p.noLoop();
          paint(p, currentModel);
          send('ready', { width: p.width, height: p.height, kind: 'model' });
        };
      }, container);
    })();
  </script>
</body>
</html>`;
}

function buildCodeSrcdoc(userCode, overlayCode, p5Url, runId) {
  const safeCodeLiteral = safeJsonForScript(userCode);
  const safeOverlayLiteral = safeJsonForScript(overlayCode || '');
  return `<!DOCTYPE html>
<html lang="en">
${buildSharedHeadAndBridge(p5Url, runId)}
  <script>
    (function () {
      var send = window.__draw5Send || function () {};
      var userCode = ${safeCodeLiteral};
      var overlayCode = ${safeOverlayLiteral};
      if (typeof window.p5 !== 'function') {
        send('error', { message: 'Failed to load p5.js inside the sandbox.' });
        return;
      }

      var container = document.getElementById('sketch-root');
      var readySent = false;
      var overlayFn = null;

      if (overlayCode.trim()) {
        try {
          overlayFn = new Function('__d5_p', 'with (__d5_p) {\\n' + overlayCode + '\\n}');
        } catch (err) {
          send('error', { message: 'overlay(): ' + (err && err.message ? err.message : String(err)) });
        }
      }

      var HOOKS = [
        'preload', 'setup', 'draw',
        'mouseMoved', 'mouseDragged', 'mousePressed', 'mouseReleased', 'mouseClicked', 'doubleClicked', 'mouseWheel',
        'keyPressed', 'keyReleased', 'keyTyped',
        'touchStarted', 'touchMoved', 'touchEnded',
        'windowResized'
      ];

      function runOverlay(p) {
        if (!overlayFn) return;
        try {
          overlayFn(p);
        } catch (err) {
          send('error', { message: 'overlay(): ' + (err && err.message ? err.message : String(err)) });
        }
      }

      function wrapHook(fn, label, p) {
        return function () {
          try {
            var res = fn.apply(this, arguments);
            if (label === 'draw' || (label === 'setup' && typeof p.draw !== 'function')) {
              runOverlay(p);
              if (!readySent) {
                readySent = true;
                send('ready', { width: p.width || 1000, height: p.height || 1000, kind: 'code' });
              }
            }
            return res;
          } catch (err) {
            send('error', { message: label + '(): ' + (err && err.message ? err.message : String(err)) });
            try { p.noLoop(); } catch (_) {}
          }
        };
      }

      var hookBridge = HOOKS.map(function (name) {
        return 'if (typeof ' + name + ' === "function" && ' + name + ' !== __d5_p[' + JSON.stringify(name) + ']) { __d5_p[' + JSON.stringify(name) + '] = __d5_wrap(' + name + ', ' + JSON.stringify(name) + ', __d5_p); }';
      }).join('\\n');

      var compiled;
      try {
        compiled = new Function(
          '__d5_p',
          '__d5_wrap',
          'with (__d5_p) {\\n' + userCode + '\\n;\\n' + hookBridge + '\\n}'
        );
      } catch (err) {
        send('error', { message: (err && err.name ? err.name + ': ' : '') + (err && err.message ? err.message : String(err)) });
        return;
      }

      try {
        new window.p5(function (p) {
          try {
            compiled(p, wrapHook);
          } catch (err) {
            send('error', { message: (err && err.name ? err.name + ': ' : '') + (err && err.message ? err.message : String(err)) });
          }
        }, container);
      } catch (err) {
        send('error', { message: (err && err.name ? err.name + ': ' : '') + (err && err.message ? err.message : String(err)) });
      }
    })();
  </script>
</body>
</html>`;
}

/**
 * Manages a sandboxed iframe (\`sandbox="allow-scripts"\`, no \`allow-same-origin\`)
 * running p5.js in instance mode.
 * - Draw mode uses a warm persistent model iframe for instant, flicker-free updates.
 * - Generative / explicit Run mode recreates the iframe so infinite loops are immediately killed.
 */
export function createSketchRunner({ host, onReady, onError, onConsole }) {
  let activeIframe = null;
  let activeKind = null; // 'model' | 'code'
  let loadingIframe = null;
  let loadingKind = null; // 'model' | 'code'
  let modelReady = false;
  let pendingModel = null;
  let currentRunId = 0;
  let pngReqSeq = 0;
  const retiringIframes = new Set();
  const pendingPngs = new Map();
  const p5Url = resolveP5ScriptUrl();

  function removeIframe(el) {
    if (!el) return;
    retiringIframes.delete(el);
    el.remove();
  }

  function clearRetiring() {
    for (const el of Array.from(retiringIframes)) {
      el.remove();
      retiringIframes.delete(el);
    }
  }

  function abortLoadingIframe() {
    if (loadingIframe) {
      removeIframe(loadingIframe);
      loadingIframe = null;
      loadingKind = null;
    }
  }

  function promoteLoadingIframe({ immediateRemovePrev = false } = {}) {
    if (!loadingIframe) return;
    const prev = activeIframe;
    const next = loadingIframe;
    const nextKind = loadingKind;

    next.style.opacity = '1';
    next.style.pointerEvents = '';
    activeIframe = next;
    activeKind = nextKind;
    loadingIframe = null;
    loadingKind = null;

    if (prev && prev !== next) {
      if (immediateRemovePrev) {
        removeIframe(prev);
      } else {
        // Keep previous frame visible for 1 composite frame so the swap never flashes blank
        retiringIframes.add(prev);
        requestAnimationFrame(() => {
          removeIframe(prev);
        });
      }
    }
  }

  function handleMessage(event) {
    const sourceIframe = loadingIframe && event.source === loadingIframe.contentWindow
      ? loadingIframe
      : activeIframe && event.source === activeIframe.contentWindow
      ? activeIframe
      : null;
    if (!sourceIframe) return;
    const data = event.data;
    if (!data || data.source !== 'draw5-runner' || data.runId !== currentRunId) return;

    if (data.type === 'ready') {
      if (sourceIframe === loadingIframe) {
        promoteLoadingIframe();
      }
      if (activeKind === 'model') {
        modelReady = true;
        if (pendingModel && activeIframe?.contentWindow) {
          const modelToFlush = pendingModel;
          pendingModel = null;
          activeIframe.contentWindow.postMessage(
            { source: 'draw5-host', type: 'draw-model', model: modelToFlush },
            '*'
          );
        }
      }
      const targetIframe = activeIframe;
      getAllLoadedFaces().then((faces) => {
        if (!targetIframe?.contentWindow || faces.length === 0) return;
        targetIframe.contentWindow.postMessage({ source: 'draw5-host', type: 'load-fonts', faces }, '*');
      });
      loadFontFaces('Inter').then((faces) => {
        if (!targetIframe?.contentWindow || faces.length === 0) return;
        targetIframe.contentWindow.postMessage({ source: 'draw5-host', type: 'load-fonts', faces }, '*');
      });
      onReady?.({ width: data.width, height: data.height });
    } else if (data.type === 'error') {
      if (sourceIframe === loadingIframe) {
        promoteLoadingIframe({ immediateRemovePrev: true });
      }
      onError?.({ message: data.message, line: data.line ?? null });
    } else if (data.type === 'console') {
      onConsole?.({ level: data.level, message: data.message });
    } else if (data.type === 'png-data') {
      const pending = pendingPngs.get(data.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        pendingPngs.delete(data.requestId);
        pending.resolve(data.dataUrl);
      }
    } else if (data.type === 'png-error') {
      const pending = pendingPngs.get(data.requestId);
      if (pending) {
        clearTimeout(pending.timer);
        pendingPngs.delete(data.requestId);
        pending.reject(new Error(data.message || 'PNG export failed.'));
      }
    }
  }

  window.addEventListener('message', handleMessage);

  function rejectAllPending(reason) {
    for (const [id, pending] of pendingPngs.entries()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
      pendingPngs.delete(id);
    }
  }

  function mountBufferedIframe(srcdoc, kind) {
    abortLoadingIframe();
    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('title', 'p5.js sketch preview');
    iframe.setAttribute('allowtransparency', 'true');
    iframe.className = 'sketch-iframe';
    if (activeIframe) {
      // Keep the previous rendered canvas visible until the new iframe reports ready
      iframe.style.opacity = '0';
      iframe.style.pointerEvents = 'none';
    }
    iframe.srcdoc = srcdoc;
    loadingIframe = iframe;
    loadingKind = kind;
    host.appendChild(iframe);
  }

  function ensureFont(family) {
    if (!family || isSystemFont(family)) return Promise.resolve([]);
    return loadFontFaces(family).then((faces) => {
      if (faces.length > 0 && activeIframe?.contentWindow) {
        activeIframe.contentWindow.postMessage({ source: 'draw5-host', type: 'load-fonts', faces }, '*');
      }
      return faces;
    });
  }

  function renderModel(model) {
    if (model?.shapes?.length) {
      const fams = new Set();
      for (const s of model.shapes) {
        if (s?.type === 'text' && s.fontFamily && !isSystemFont(s.fontFamily)) {
          fams.add(s.fontFamily);
        }
      }
      if (fams.size > 0) {
        Promise.all(Array.from(fams).map((f) => loadFontFaces(f))).then((groups) => {
          const faces = groups.flat();
          if (faces.length > 0 && activeIframe?.contentWindow) {
            activeIframe.contentWindow.postMessage({ source: 'draw5-host', type: 'load-fonts', faces }, '*');
          }
        });
      }
    }
    if (loadingIframe && loadingKind === 'model') {
      pendingModel = model;
      return;
    }
    if (!loadingIframe && activeIframe && activeKind === 'model') {
      if (modelReady && activeIframe.contentWindow) {
        activeIframe.contentWindow.postMessage(
          { source: 'draw5-host', type: 'draw-model', model },
          '*'
        );
      } else {
        pendingModel = model;
      }
      return;
    }

    currentRunId += 1;
    const runId = currentRunId;
    rejectAllPending('Sketch switched to Draw mode.');

    modelReady = false;
    pendingModel = null;
    mountBufferedIframe(buildModelSrcdoc(model, p5Url, runId), 'model');
  }

  function run(code, overlayCode = '') {
    currentRunId += 1;
    const runId = currentRunId;
    rejectAllPending('Sketch restarted before PNG export completed.');

    modelReady = false;
    pendingModel = null;
    mountBufferedIframe(buildCodeSrcdoc(code, overlayCode, p5Url, runId), 'code');
  }

  function exportPng() {
    const targetIframe = activeIframe || loadingIframe;
    if (!targetIframe || !targetIframe.contentWindow) {
      return Promise.reject(new Error('No active sketch canvas.'));
    }
    const requestId = ++pngReqSeq;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        pendingPngs.delete(requestId);
        reject(new Error('PNG export timed out.'));
      }, 2000);
      pendingPngs.set(requestId, { resolve, reject, timer });
      targetIframe.contentWindow.postMessage(
        { source: 'draw5-host', type: 'request-png', requestId },
        '*'
      );
    });
  }

  function repaint() {
    if (activeIframe && activeKind === 'model' && modelReady && activeIframe.contentWindow) {
      activeIframe.contentWindow.postMessage({ source: 'draw5-host', type: 'repaint' }, '*');
    }
  }

  function destroy() {
    window.removeEventListener('message', handleMessage);
    rejectAllPending('Runner destroyed.');
    abortLoadingIframe();
    clearRetiring();
    if (activeIframe) {
      removeIframe(activeIframe);
      activeIframe = null;
    }
    activeKind = null;
    modelReady = false;
    pendingModel = null;
  }

  return { run, renderModel, repaint, ensureFont, exportPng, destroy };
}
