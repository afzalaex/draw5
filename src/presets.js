import { cloneModel, nextShapeId } from './model.js';

export const CANVAS_PRESETS = [
  { label: '800 × 600', width: 800, height: 600 },
  { label: '1080 × 1080', width: 1080, height: 1080 },
  { label: '1080 × 1350', width: 1080, height: 1350 },
  { label: '1280 × 720', width: 1280, height: 720 },
  { label: '600 × 600', width: 600, height: 600 },
];

export const SKETCH_PRESETS = [
  {
    id: 'aex-poster',
    name: 'Aex Composition',
    description: 'Editable geometric poster',
    type: 'model',
    buildModel: () => ({
      width: 800,
      height: 600,
      background: [0, 0, 0],
      shapes: [
        {
          id: nextShapeId(),
          type: 'circle',
          x: 270,
          y: 285,
          d: 210,
          fill: null,
          stroke: [255, 255, 255],
          strokeWeight: 3,
        },
        {
          id: nextShapeId(),
          type: 'circle',
          x: 270,
          y: 285,
          d: 96,
          fill: [224, 71, 91],
          stroke: null,
          strokeWeight: 2,
        },
        {
          id: nextShapeId(),
          type: 'rect',
          x: 375,
          y: 180,
          w: 190,
          h: 190,
          fill: [255, 255, 255],
          stroke: null,
          strokeWeight: 2,
        },
        {
          id: nextShapeId(),
          type: 'path',
          points: [
            [400, 395],
            [500, 215],
            [600, 395],
          ],
          closed: true,
          fill: [0, 0, 0],
          stroke: [255, 255, 255],
          strokeWeight: 3,
        },
        {
          id: nextShapeId(),
          type: 'line',
          x1: 145,
          y1: 455,
          x2: 655,
          y2: 455,
          fill: null,
          stroke: [255, 255, 255],
          strokeWeight: 3,
        },
      ],
    }),
  },
  {
    id: 'bauhaus-grid',
    name: 'Geometric Study',
    description: 'Editable layered primitives',
    type: 'model',
    buildModel: () =>
      cloneModel({
        width: 800,
        height: 600,
        background: [248, 247, 242],
        shapes: [
          {
            id: nextShapeId(),
            type: 'rect',
            x: 120,
            y: 90,
            w: 220,
            h: 420,
            fill: [20, 20, 20],
            stroke: null,
            strokeWeight: 2,
          },
          {
            id: nextShapeId(),
            type: 'circle',
            x: 340,
            y: 230,
            d: 210,
            fill: [224, 71, 91],
            stroke: null,
            strokeWeight: 2,
          },
          {
            id: nextShapeId(),
            type: 'rect',
            x: 380,
            y: 300,
            w: 280,
            h: 120,
            fill: [37, 83, 168],
            stroke: null,
            strokeWeight: 2,
          },
          {
            id: nextShapeId(),
            type: 'ellipse',
            x: 520,
            y: 200,
            w: 180,
            h: 90,
            fill: [242, 193, 78],
            stroke: [20, 20, 20],
            strokeWeight: 3,
          },
          {
            id: nextShapeId(),
            type: 'line',
            x1: 120,
            y1: 510,
            x2: 680,
            y2: 510,
            fill: null,
            stroke: [20, 20, 20],
            strokeWeight: 4,
          },
          {
            id: nextShapeId(),
            type: 'path',
            points: [
              [340, 420],
              [440, 260],
              [540, 420],
            ],
            closed: true,
            fill: [20, 20, 20, 190],
            stroke: null,
            strokeWeight: 2,
          },
        ],
      }),
  },
  {
    id: 'concentric-rings',
    name: 'Concentric Rings',
    description: 'Generative loop sketch',
    type: 'code',
    code: `function setup() {
  createCanvas(800, 600);
  noLoop();
}

function draw() {
  background(0);
  noFill();

  for (let i = 1; i <= 18; i++) {
    const t = i / 18;
    const d = i * 34;
    stroke(lerpColor(color(224, 71, 91), color(255), t));
    strokeWeight(1 + (1 - t) * 4);
    circle(width / 2 + sin(i * 0.45) * 18, height / 2, d);
  }
}
`,
  },
  {
    id: 'vector-field',
    name: 'Noise Vector Field',
    description: 'Generative Perlin noise grid',
    type: 'code',
    code: `function setup() {
  createCanvas(800, 600);
  noLoop();
}

function draw() {
  background(8);
  const cols = 22;
  const rows = 16;
  const cellW = width / cols;
  const cellH = height / rows;

  noiseSeed(42);
  strokeCap(SQUARE);

  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      const cx = (x + 0.5) * cellW;
      const cy = (y + 0.5) * cellH;
      const n = noise(x * 0.14, y * 0.14);
      const angle = n * TWO_PI * 1.5;
      const len = map(n, 0, 1, 6, cellW * 0.72);

      stroke(n > 0.58 ? color(224, 71, 91) : color(235));
      strokeWeight(map(n, 0, 1, 1, 3.5));

      const dx = cos(angle) * len * 0.5;
      const dy = sin(angle) * len * 0.5;
      line(cx - dx, cy - dy, cx + dx, cy + dy);
    }
  }
}
`,
  },
];
