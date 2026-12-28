# Draw5

Draw-meets-code studio built on [p5.js](https://p5js.org). Sketch directly on canvas while live JavaScript and SVG stay in sync.

Everything runs locally in the browser with no backend, no database, and no auth. User code executes inside a sandboxed `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) in p5.js instance mode.

## Modes

- **Draw** (default): Hybrid visual + code workspace with 3-way live sync (`canvas ↔ sketch.js ↔ sketch.svg`). Opens on the **Select** tool with both **sketch.js** (`Editable JS`) and **sketch.svg** (`Editable XML`) visible. Uses a warm persistent p5.js iframe so edits, undo/redo, and manual runs update in place without flashing blank. Starter sketch is a static `1000×1000` pastel grid.
- **Generative**: Pure p5.js code workspace with drawing chrome hidden, SVG disabled, and a slim note bar clarifying that canvas drawing is disabled and it works just like p5.js. Uses double-buffered iframe swaps so rerunning never flashes blank, while keeping its canvas dimensions isolated from **Draw** mode. Starter sketch is a `1000×1000` twisted radial rings sketch.

Both modes persist independently in `localStorage` (`draw5:v3`), so switching back and forth preserves your work.

## Features

- **Direct canvas editing & multi-selection**: marquee drag selection, `Shift+Click` (canvas and Layers), `Ctrl/⌘+A` to select all, group move/align/style/reorder/duplicate/delete as one undo step, corner resize handles, line endpoint handles, path vertex editing (double-click any path), `Shift`-constrain squares/circles/45° lines, and arrow-key nudging (`Shift` = `10px`).
- **Drawing tools**: `Select` (`V`, default), `Pencil` (`N`, thin freehand stroke), `Brush` (`B`, variable-width painted stroke, `[` / `]` to resize), `Pen` (`P`, click-to-place vector path/polygon), `Circle` (`C`), `Ellipse` (`E`), `Rect` (`R`), `Polygon` (`G`, `↑`/`↓` sides while dragging), `Star` (`S`, `↑`/`↓` points, `←`/`→` inner % while dragging), and `Line` (`L`). Press **`?`** or click the keyboard icon for the full shortcuts dialog.
- **Grid & guides**: joined `Grid` toggle + step selector (`10` / `20` / `40` / `50 px`), `Snap` toggle, and `Guides` eye toggle (open when shown, closed when hidden). Includes smart alignment guides while moving/resizing plus draggable custom vertical/horizontal guides (draggable from any tool, `Alt` bypasses snapping, double-click or drag to an edge to remove, live numeric inputs in the Inspector, excluded from JS/SVG/PNG exports).
- **Inspector & Layers**: canvas dimensions, background color, fill/stroke colors and alpha (`0–100%`), stroke weight, alignment buttons, z-order controls, always-visible `Duplicate` / `Delete` toolbar actions, undo/redo, and resizable split pane.
- **Files, exports & p5.js handoff**: `Open` (`Ctrl/Cmd+O`) or drag-and-drop `.svg` / `.js` files (SVG converts to `sketch.js`, declarative JS converts to `sketch.svg`, generative JS auto-opens in Generative mode with a notice), `Add to canvas` to merge shapes, `Save` (`Ctrl/Cmd+S`) and `Save as...` (`Ctrl/Cmd+Shift+S`) to update the linked local file directly in place (File System Access API in Chrome/Edge/Brave, download fallback elsewhere; dirty dot indicates unsaved edits), `Copy` and **`Open in p5 ↗`** confirmation modal (copies `sketch.js` and opens `editor.p5js.org`), plus export to **JS**, **SVG** (in Draw mode), and **PNG**.
- **Themes & typography**: Dark/Light theme toggle (`draw5:theme`) with pre-paint boot styling to avoid refresh flash, `Departure Mono` for the **Draw5** logotype and footer (`BUILT ON P5JS · FROM AEX DESIGNS`), `Inter` for UI controls, and `JetBrains Mono` for CodeMirror 6 editors with live console/error reporting.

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
| `V` / `B` / `P` / `C` / `E` / `R` / `L` / `I` | Switch tools (`V` Select, `B` Pencil, `P` Pen) |
| `Shift+Click` / Drag empty canvas | Multi-select shapes |
| `Ctrl/⌘+A` | Select all shapes (Draw mode) |
| `Arrow` / `Shift+Arrow` | Nudge selected shape(s) (`1px` / `10px`) |
| `Alt` (while dragging) | Bypass guide/grid snapping |
| `Ctrl/⌘+D` | Duplicate selected shape(s) |
| `Ctrl/⌘+Z` / `Ctrl/⌘+Shift+Z` | Undo / Redo |
| `[` / `]` | Send backward / Bring forward |
| `Delete` / `Backspace` | Delete selected shape(s) |
| `Ctrl/⌘+Enter` | Run sketch immediately |
| `Enter` / `Double-click` (Pen tool) | Finish open path (`Shift+Enter` or click start to close) |
| `Double-click` (guide line) | Remove custom guide |
| `Esc` | Cancel drag/draft, exit vertex edit, or deselect |

---

Built on [p5.js](https://p5js.org) · From [Aex Designs](https://aex.design)
