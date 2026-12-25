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

function buildSrcdoc(userCode, p5Url, runId) {
  const safeCodeLiteral = safeJsonForScript(userCode);
  const safeP5Url = p5Url.replace(/"/g, '&quot;');

  return `<!DOCTYPE html>
<html lang="en">
<head>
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

      window.__j5ketchSend = send;
      window.__j5ketchCode = ${safeCodeLiteral};
    })();
  </script>
  <script src="${safeP5Url}"></script>
  <script>
    (function () {
      var send = window.__j5ketchSend || function () {};
      var userCode = window.__j5ketchCode || '';
      if (typeof window.p5 !== 'function') {
        send('error', { message: 'Failed to load p5.js inside the sandbox.' });
        return;
      }

      var container = document.getElementById('sketch-root');
      var readySent = false;

      var HOOKS = [
        'preload', 'setup', 'draw',
        'mouseMoved', 'mouseDragged', 'mousePressed', 'mouseReleased', 'mouseClicked', 'doubleClicked', 'mouseWheel',
        'keyPressed', 'keyReleased', 'keyTyped',
        'touchStarted', 'touchMoved', 'touchEnded',
        'windowResized'
      ];

      function wrapHook(fn, label, p) {
        return function () {
          try {
            var res = fn.apply(this, arguments);
            if (!readySent && (label === 'draw' || (label === 'setup' && typeof p.draw !== 'function'))) {
              readySent = true;
              send('ready', { width: p.width || 800, height: p.height || 600 });
            }
            return res;
          } catch (err) {
            send('error', { message: label + '(): ' + (err && err.message ? err.message : String(err)) });
            try { p.noLoop(); } catch (_) {}
          }
        };
      }

      var hookBridge = HOOKS.map(function (name) {
        return 'if (typeof ' + name + ' === "function" && ' + name + ' !== __j5k_p[' + JSON.stringify(name) + ']) { __j5k_p[' + JSON.stringify(name) + '] = __j5k_wrap(' + name + ', ' + JSON.stringify(name) + ', __j5k_p); }';
      }).join('\\n');

      var compiled;
      try {
        // Compile user sketch into a scoped function bound to the p5 instance.
        compiled = new Function(
          '__j5k_p',
          '__j5k_wrap',
          'with (__j5k_p) {\\n' + userCode + '\\n;\\n' + hookBridge + '\\n}'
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
 * running p5.js in instance mode. Recreates the iframe on every run so infinite
 * loops or stale globals are immediately torn down.
 */
export function createSketchRunner({ host, onReady, onError, onConsole }) {
  let activeIframe = null;
  let currentRunId = 0;
  const p5Url = resolveP5ScriptUrl();

  function handleMessage(event) {
    if (!activeIframe || event.source !== activeIframe.contentWindow) return;
    const data = event.data;
    if (!data || data.source !== 'draw5-runner' || data.runId !== currentRunId) return;

    if (data.type === 'ready') {
      onReady?.({ width: data.width, height: data.height });
    } else if (data.type === 'error') {
      onError?.({ message: data.message, line: data.line ?? null });
    } else if (data.type === 'console') {
      onConsole?.({ level: data.level, message: data.message });
    }
  }

  window.addEventListener('message', handleMessage);

  function run(code) {
    currentRunId += 1;
    const runId = currentRunId;

    if (activeIframe) {
      activeIframe.remove();
      activeIframe = null;
    }

    const iframe = document.createElement('iframe');
    iframe.setAttribute('sandbox', 'allow-scripts');
    iframe.setAttribute('title', 'p5.js sketch preview');
    iframe.className = 'sketch-iframe';
    iframe.srcdoc = buildSrcdoc(code, p5Url, runId);

    activeIframe = iframe;
    host.appendChild(iframe);
  }

  function destroy() {
    window.removeEventListener('message', handleMessage);
    if (activeIframe) {
      activeIframe.remove();
      activeIframe = null;
    }
  }

  return { run, destroy };
}
