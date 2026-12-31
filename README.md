# Draw5

Draw-meets-code studio built on [p5.js](https://p5js.org). Sketch directly on canvas while live JavaScript and SVG stay in sync.

Everything runs locally in the browser with no backend, no database, and no auth. User code executes inside a sandboxed `<iframe sandbox="allow-scripts">` (no `allow-same-origin`) in p5.js instance mode.

## Modes

- **Draw** (default): Hybrid visual + code workspace with 3-way live sync (`canvas <-> sketch.js <-> sketch.svg`). Opens on the **Select** tool with both **sketch.js** (`Editable JS`) and **sketch.svg** (`Editable XML`) visible. Uses a warm persistent p5.js iframe so edits, undo/redo, and manual runs update in place without flashing blank. Starter sketch is a static `1000x1000` pastel grid.
- **Generative**: Pure p5.js code workspace with drawing chrome hidden, SVG disabled, a **`Clear`** button to reset to a blank sketch (with undo support), and a slim note bar clarifying that canvas drawing is disabled and it works just like p5.js. Uses double-buffered iframe swaps so rerunning never flashes blank, while keeping its canvas dimensions isolated from **Draw** mode. Starter sketch is a `1000x1000` twisted radial rings sketch.

Both modes persist independently in `localStorage` (`draw5:v3`), so switching back and forth preserves your work.

## Features

- **Drawing tools**:
  - `Select` (`V`, default), `Pencil` (`N`, thin freehand stroke), `Brush` (`B`, variable-width speed-sensitive painted stroke with live cursor preview, `[` / `]` to resize)
  - `Pen` (`P`, click-to-place paths and polygons: renders live 1-point dots and 2-point lines, fill preview, close ring around anchor #0, `Shift` 45° snap, `Backspace` / right-click undo anchor, floating draft bar, and auto-commit on tool switch)
  - `Circle` (`C`), `Ellipse` (`E`, `Shift` locks circle), `Rect` (`R`, `Shift` locks square), `Line` (`L`, `Shift` snaps 45°)
  - `Polygon` (`G`, `Sides` 3 to 12, `Shift` snaps 15°, `ArrowUp` / `ArrowDown` changes sides while dragging)
  - `Star` (`S`, `Points` 3 to 20, `Inner %` 10 to 90%, `Shift` snaps 15°, `ArrowUp` / `ArrowDown` changes points and `ArrowLeft` / `ArrowRight` changes inner radius while dragging)
  - `Text` (`T`, click canvas to place editable type and type directly in place, double-click any text to edit inline, multiline support, weight/size/letter spacing/line height/alignment, searchable Google Fonts picker with 49 curated fonts + custom Google Font loading, local bundled `Inter` and `Departure Mono` for offline rendering, tight ink-measured bounding boxes with anchored 8-handle scaling, and **Convert to shapes** powered by lazy-loaded `opentype.js` with hollow letter contours, Fontsource auto-fetch, and `.ttf`/`.otf`/`.woff` custom font upload)
- **Direct canvas editing & multi-selection**: marquee drag selection, `Shift+Click` (canvas and Layers), `Ctrl/Cmd+A` to select all selectable shapes, `Ctrl/Cmd+C` / `Ctrl/Cmd+V` copy/paste, `Ctrl/Cmd+D` duplicate, `Alt+Drag` duplicate (shapes and guides, live mid-drag `Alt` toggle, Illustrator-style double-arrow cursor), group move/transform/align/distribute/style/reorder/duplicate/delete as one undo step, 8-handle oriented bounding boxes with a rotate handle (`Shift` snaps 15°, `Alt` scales from center), live angle/size badges, line endpoint handles, path vertex editing (double-click any path to drag vertices, click midpoint `+` to insert, `Alt+Click` to delete), and arrow-key nudging (`Shift` = `10px`).
- **Convert to Generative**: pinned at the bottom of the Inspector (always visible whether or not a shape is selected in **Draw** mode). Transforms your existing drawn shapes into standalone, remixable p5.js code using 6 styles: **Remix**, **Grid Mosaic**, **Curves**, **Radial Orbit**, **Scatter Field**, and **Flow Field**, with `Variation`, `Color shift`, `Keep background`, and `Animate motion` controls. Your original drawing stays intact in **Draw** mode.
- **Transform, Align & Distribute (Illustrator-style)**:
  - **Transform**: 3x3 reference anchor grid (pins corner, edge, or center with a live crosshair marker), persistent rotation degrees across shapes and groups, `%` scale, `90°` CCW/CW rotate buttons, horizontal/vertical flips, and an aspect ratio lock toggle (preserving ellipse ratios on corner drag).
  - **Align**: choose **Canvas**, **Selection**, or **Key object** (`Alt+Click` any already-selected shape in a multi-selection to make it the stationary key object, highlighted with a bold `#e0475b` outline).
  - **Distribute**: horizontal/vertical center distribution and spacing distribution with an optional numeric `Gap` (`px`, blank = auto even distribution). With a numeric gap in **Key object** mode, shapes pack outward on both sides of the stationary key object.
  - **Pathfinder**: boolean vector operations on 2+ closed shapes (including outlined text and shapes with holes) powered by `polygon-clipping`: **Unite**, **Minus Front**, **Intersect**, and **Exclude** (preserves hollow holes as SVG `evenodd` / p5 `beginContour()`).
- **Guides & Snap panel (Inspector)**: all grid, snapping, and guide controls live in one collapsible **Guides & Snap** section right above **Layers**. Includes joined `Grid` toggle + step selector (`10` / `20` / `40` / `50 px`) + `Snap grid` (grid snap, overrides Smart guides while active), `Smart guides` (Illustrator-style live smart guides), and `Ruler guides` eye toggle (manual ruler guides). Shows live `anchor`, `center`, `path`, `intersect`, and `guide` HUD labels on hover and drag, multi-shape alignment lines with rotated diamond markers, equal-spacing gap bars with pixel badges, and cursor readouts (`dX/dY` while moving, `W × H` / `Ø` / `len · angle°` while drawing). Works across moving (`Alt+Drag` duplicates stay snapped), drawing, resizing (single and group), vertex editing, pen placement, and dragging custom guides. Hold `Ctrl/Cmd` while dragging to bypass snapping. Draggable custom vertical/horizontal guides work from any tool (`Alt+Drag` to duplicate with edge-cancel, double-click or drag to an edge to remove, excluded from JS/SVG/PNG exports). Align and distribute guides against **Canvas**, **Objects**, or a **Key guide** (`Alt+Click` a guide row when 2+ guides are selected, with optional numeric `Gap`), and align shapes directly to **Guides**.
- **Inspector, Layers, Opacity & Gradients**:
  - **Layers**: eye (hide/show) and padlock (lock/unlock) toggles on every layer and group row, header **`Show all`** / **`Unlock`** buttons when needed, and **Grouping** (`Ctrl/Cmd+G` / `Ctrl/Cmd+Shift+G`) with contiguous group rows, group hide/lock/reorder/ungroup controls, independent `groupId` remapping on duplicate/paste, and SVG `<g>` round-tripping.
  - **Opacity & Gradients**: whole-object **`Opacity`** slider (`0-100%`, SVG `opacity` and p5 `drawingContext.globalAlpha`), plus **`Solid | Linear | Radial`** fill modes with an interactive multi-stop gradient bar (`2-5` draggable stops, click bar to add, stop color/hex/`%` editor, `0-360°` angle slider, quick angle pills, reverse button, 8 presets, SVG `<defs>` gradients, and clean `fillLinearGrad` / `fillRadialGrad` p5 helpers).
  - **Canvas & layout**: canvas dimensions, background color, editable hex inputs for Background, Fill, and Stroke, fill/stroke colors and alpha (`0-100%`), stroke weight, z-order controls, undo/redo, sharp straight scrollbars matching the UI, resizable split pane, and a collapsible Inspector drawer (**Panel**) on tablets and phones (`<= 960px`).
- **Files, in-place Save & exports**:
  - `Open` (`Ctrl/Cmd+O`) or drag-and-drop `.svg` / `.js` files: SVG converts to `sketch.js`, declarative JS converts to `sketch.svg`, generative JS auto-opens in **Generative** mode with a notice. Use `Add to canvas` to merge shapes.
  - `Save` (`Ctrl/Cmd+S`) and `Save as...` (`Ctrl/Cmd+Shift+S` under **Export**): uses the File System Access API (Chrome/Edge/Brave) to update your linked local file directly in place with an unsaved-changes dot (`*`). Falls back to file download in other browsers. Draw and Generative modes track separate file links, so saving generative code from a saved SVG suggests `<name>-gen.js` and keeps your SVG safe.
  - `Copy`, **`Open in p5 ↗`** (copies `sketch.js` and opens `editor.p5js.org`), **`SVG Viewer ↗`** (copies `sketch.svg` and opens `svgviewer.dev`), plus export to **JS**, **SVG** (in Draw mode), and **PNG**.
- **Random Color Generator**: palette icon in the topbar opens a random color generator built around p5.js RGB ranges (for example `MIN_COLOR = 155`, `MAX_COLOR = 255`, or per-channel R/G/B ranges). Includes quick presets (`Pastel`, `Bright`, `Midtone`, `Dark`, `Full`), count `1-32`, live `color(random(...))` expression preview, click-to-copy hex swatches, one-click `Fill` and `Stroke` apply in Draw mode, and `Copy hexes` / `Copy p5.js` snippet export.
- **Shortcuts dialog, icons & themes**: click the keyboard icon or press **`?`** for the full shortcuts reference. Uses unified `24x24` Lucide SVG icons, Dark/Light theme toggle (`draw5:theme`) with pre-paint boot styling, `Departure Mono` for the **Draw5** logotype and footer, `Inter` for UI controls, and `JetBrains Mono` for CodeMirror 6 editors with live console/error reporting.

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
| `V` / `N` / `B` / `P` | Select / Pencil / Brush / Pen |
| `C` / `E` / `R` / `G` / `S` / `L` / `T` | Circle / Ellipse / Rect / Polygon / Star / Line / Text |
| `Double-click` (text shape) | Edit text directly on canvas (`Ctrl/Cmd+Enter` or `Esc` to commit) |
| `↑` / `↓` (while dragging Polygon / Star) | Adjust polygon sides or star points |
| `←` / `→` (while dragging Star) | Adjust star inner radius (`5%` steps) |
| `[` / `]` (Brush, nothing selected) | Decrease / increase brush size |
| `Shift` / `Enter` / `Shift+Enter` / `Backspace` (Pen) | Snap 45° / finish open or dot / close polygon / undo anchor |
| `Alt+Click` (Edit pts) | Delete vertex |
| `Alt+Click` (selected shape or guide row) | Set Key object / Key guide for Align & Distribute |
| `Shift+Click` / Drag empty canvas | Multi-select shapes |
| `Ctrl/Cmd+A` | Select all unlocked, visible shapes (Draw mode) |
| `Arrow` / `Shift+Arrow` | Nudge selected shape(s) (`1px` / `10px`) |
| `Shift+Drag` / `Alt+Drag` (transform handles) | Snap rotate 15° or lock aspect / scale from center |
| `Ctrl/Cmd+Drag` | Bypass grid/smart snapping temporarily |
| `[` / `]` (with selection) | Send backward / Bring forward |
| `Ctrl/Cmd+G` / `Ctrl/Cmd+Shift+G` | Group / Ungroup selected shapes |
| `Ctrl/Cmd+C` / `Ctrl/Cmd+V` / `Ctrl/Cmd+D` | Copy / Paste / Duplicate selected shape(s) |
| `Alt+Drag` (shape or guide) | Duplicate shape or guide while dragging (edge cancels guide copy) |
| `Ctrl/Cmd+Z` / `Ctrl/Cmd+Shift+Z` | Undo / Redo |
| `Delete` / `Backspace` | Delete selected shape(s) |
| `Ctrl/Cmd+Enter` | Run sketch immediately |
| `Ctrl/Cmd+O` | Open SVG / JS file |
| `Ctrl/Cmd+S` / `Ctrl/Cmd+Shift+S` | Save / update linked file, or Save as new file |
| `Double-click` (guide line) | Remove custom guide |
| `Esc` | Cancel drag/draft, exit vertex edit, close dialog, or deselect |
| `?` | Toggle keyboard shortcuts dialog |

---

Built on [p5.js](https://p5js.org) · From [Aex Designs](https://aex.design)
