# draw5

Minimal live authoring tool connecting **direct canvas drawing**, **p5.js code**, and **editable SVG**.

Everything runs locally in the browser with no backend, no database, and no auth. User code executes inside a sandboxed `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) in p5.js instance mode.

## Features

- **3-way live sync**: draw or edit shapes on the canvas ↔ edit `sketch.js` ↔ edit `sketch.svg`.
- **Draw over generative code**: load or write arbitrary p5.js loops/noise sketches and keep drawing shapes freely on top as an editable overlay layer (`Layers` shows the generative base layer underneath); click **Bake to JS** to emit standalone `drawOverlayShapes()` code into `sketch.js`.
- **Direct canvas editing**: drag-to-resize corner handles, line endpoint handles, polygon/path vertex editing (double-click any path), `Shift`-constrain squares/circles/45° angles, and arrow-key nudging (`Shift` = `10px`).
- **Drawing tools**: `Select` (`V`), `Pencil` (`B` — freehand), `Pen` (`P` — click-to-place vector path/polygon), `Circle` (`C`), `Ellipse` (`E`), `Rect` (`R`), `Line` (`L`), and `Interact` (`I`).
- **Inspector & Layers**: numeric position/size inputs, fill/stroke colors and opacity (`0–100%`), stroke weight, canvas width/height, grid overlay + snap-to-grid + center guides, shape alignment, z-order layer controls, duplicate (`Ctrl/⌘+D`), and undo/redo.
- **Draw vs Generative toggle**: flip cleanly between non-generative **Draw** mode (editable shapes synced 3 ways) and **Generative** mode (live p5.js loops/noise with freehand overlay drawing preserved across switches), with `Copy` buttons and export to **JS**, **SVG**, or **PNG**.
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
