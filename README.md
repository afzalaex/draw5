# draw5

Minimal live authoring tool connecting **direct canvas drawing**, **p5.js code**, and **editable SVG**.

Everything runs locally in the browser with no backend, no database, and no auth. User code executes inside a sandboxed `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) in p5.js instance mode.

## Features

- **3-way live sync**: draw or edit shapes on the canvas ↔ edit `sketch.js` ↔ edit `sketch.svg`.
- **Draw vs Generative toggle**: flip cleanly between non-generative **Draw** mode (full drawing tools, Inspector, Layers, and 3-way SVG/p5.js sync) and distraction-free **Generative** mode (pure p5.js editor UI with drawing tools hidden, interactive canvas, and SVG disabled), preserving both sides across switches.
- **Direct canvas editing**: drag-to-resize corner handles, line endpoint handles, polygon/path vertex editing (double-click any path), `Shift`-constrain squares/circles/45° angles, and arrow-key nudging (`Shift` = `10px`).
- **Drawing tools**: `Select` (`V`), `Pencil` (`B` — freehand), `Pen` (`P` — click-to-place vector path/polygon), `Circle` (`C`), `Ellipse` (`E`), `Rect` (`R`), `Line` (`L`), and `Interact` (`I`).
- **Inspector & Layers**: numeric position/size inputs, fill/stroke colors and opacity (`0–100%`), stroke weight, canvas width/height, grid overlay + snap-to-grid + center guides, shape alignment, z-order layer controls, duplicate (`Ctrl/⌘+D`), and undo/redo.
- **Exports**: `Copy` and **`Open in p5 ↗`** buttons (copies `sketch.js` and opens `editor.p5js.org`), plus export to **JS**, **SVG** (in Draw mode), or **PNG**.
- **Themes & editors**: Dark/Light theme toggle with CodeMirror 6 (`JetBrains Mono`), syntax highlighting, and live error/console reporting.

## Development

```bash
npm install
npm run dev
```

Build the static bundle (`dist/`, including bundled `vendor/p5.min.js`):

```bash
npm run build
```

## Shortcuts

| Key | Action |
| --- | --- |
| `V` / `B` / `P` / `C` / `E` / `R` / `L` / `I` | Switch tools (`B` Pencil, `P` Pen) |
| `Arrow` / `Shift+Arrow` | Nudge selected shape (`1px` / `10px`) |
| `Ctrl/⌘+D` | Duplicate selected shape |
| `Ctrl/⌘+Z` / `Ctrl/⌘+Shift+Z` | Undo / Redo |
| `[` / `]` | Send backward / Bring forward |
| `Delete` / `Backspace` | Delete selected shape |
| `Ctrl/⌘+Enter` | Run sketch immediately |
| `Enter` / `Double-click` (Pen tool) | Finish open path (`Shift+Enter` or click start to close) |
| `Esc` | Deselect / cancel active draw or vertex edit |
