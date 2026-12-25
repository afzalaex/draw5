# Draw + p5.js + SVG — Minimal Live Authoring Tool

## Goal
A minimal, browser-based tool that lets users:

- Draw on a canvas and instantly get clean **p5.js** code (and optional SVG)
- Edit the p5.js code and see the canvas update live
- (Optionally) view/edit SVG and keep the other two in sync

It is **not** trying to be Illustrator. The only job is the tight, live three-way loop between drawing, p5.js code, and SVG.

Target users: people who like generative art but want more direct authorship than pure AI tools, and who find pure code intimidating at first.

## Core Loop

| User Action              | Result                                      |
|--------------------------|---------------------------------------------|
| Draw shapes / paths      | Generate readable p5.js code + optional SVG |
| Edit p5.js code          | Re-run sketch → canvas updates              |
| Edit SVG (optional)      | Update canvas + regenerate p5.js            |

For the first version, treat the generated code as mostly declarative (circles, rects, lines, shapes from recorded points). Full generative code (loops, noise, etc.) should still run and update the visual; perfect reverse-sync of arbitrary generative logic is out of scope for v1.

## Tech Stack (intentionally small)

- **Build**: Vite
- **Language**: Vanilla JavaScript (ES modules)
- **Editor**: CodeMirror 6
- **Drawing + runtime**: p5.js (instance mode)
- **Code execution**: Sandboxed `<iframe sandbox="allow-scripts">` (no `allow-same-origin`)
- **SVG**: Optional parallel export/view (generated from the same internal model)
- **State**: Plain JavaScript objects / arrays (no state library)
- **Persistence**: `localStorage` (optional)
- **Hosting**: **Vercel** (static Vite build)

No backend. No auth. No database. Everything runs in the browser.

## UI (familiar creative-coding style)

Aim for a layout that feels like a stripped-down p5.js Web Editor / Processing sketch window:

- **Main canvas** (p5 instance) — large area
- **Code editor** (CodeMirror) — side or bottom pane
- **Optional SVG panel** — toggleable or thin third pane
- Minimal toolbar:
  - Drawing tools: pen, circle, rect, line, select (start small)
  - Run / Auto-run toggle
  - Clear
  - Export JS
  - Export SVG
- Light or dark theme (prefer clean/light for approachability)
- Few controls. No layers, no booleans, no advanced vector tools in v1.

## Architecture

```
┌──────────────────────┐    ┌──────────────────────┐
│   Drawing Canvas     │    │   CodeMirror (p5.js) │
│   (p5 instance)      │    │                      │
└──────────┬───────────┘    └──────────┬───────────┘
           │                           │
           └─────────────┬─────────────┘
                         │
              Simple Sync / Model Layer
              (array of shapes + properties)
                         │
              Sandboxed iframe runner
              (loads p5.js + user code)
```

### Internal model (example)
```js
{
  shapes: [
    { type: 'circle', x: 200, y: 150, d: 120, fill: [200, 80, 80] },
    { type: 'line', x1: 100, y1: 300, x2: 400, y2: 320, stroke: [0], weight: 4 },
    { type: 'path', points: [[500,100], [600,200], [450,250]], closed: true }
  ]
}
```

- Drawing tools mutate this model → regenerate p5.js code + SVG
- User edits code → run in sandbox → (optionally) try to update model from result, or just treat code as source of truth for the visual
- User edits SVG → parse → update model → regenerate code + visual

## p5.js Usage

- Use **instance mode** so the sketch is controllable and isolated.
- Generated code should be valid, readable p5.js:

```js
function setup() {
  createCanvas(800, 600);
  noLoop();
}

function draw() {
  background(255);
  fill(200, 80, 80);
  noStroke();
  circle(200, 150, 120);
  // ...
}
```

- Inject p5.js into the sandboxed iframe.
- Support at least: `circle`, `rect`, `line`, `ellipse`, `beginShape`/`vertex`/`endShape`, basic `fill`/`stroke`/`strokeWeight`.

## Safety

- Never run user code in the main page context.
- Always use a sandboxed iframe.
- Recreate the iframe on each run (or clear it) to avoid infinite loops freezing the UI.

## Deployment (Vercel)

1. `npm create vite@latest` (vanilla JS template)
2. Build with `vite build`
3. Connect the repo to Vercel
4. Deploy as a static site (Vercel handles the Vite output automatically)

No serverless functions needed for v1.

## Out of Scope for v1

- Full Illustrator-style tools
- Perfect reverse-engineering of complex generative code
- Accounts, saving to cloud, sharing links
- Real-time collaboration
- Advanced SVG editing (treat SVG as export + simple view first)
- Animation timeline, mouse interaction recording, etc. (user can still write these in code)

## Suggested First Milestone

1. Two-pane UI: canvas + CodeMirror
2. Hardcoded p5 instance running in a sandbox
3. One drawing tool (e.g. freehand or circle) that generates corresponding p5 code
4. Live re-run when code changes
5. Export buttons for JS and SVG
6. Deploy to Vercel

This is enough to validate the core loop. Everything else can be added iteratively.
