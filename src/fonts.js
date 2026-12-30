import interRegularUrl from '@fontsource/inter/files/inter-latin-400-normal.woff?url';
import interBoldUrl from '@fontsource/inter/files/inter-latin-700-normal.woff?url';
import departureMonoUrl from '@fontsource/departure-mono/files/departure-mono-latin-400-normal.woff2?url';

export const FONT_CATEGORIES = [
  { id: 'all', label: 'All' },
  { id: 'display', label: 'Display' },
  { id: 'sans', label: 'Sans' },
  { id: 'serif', label: 'Serif' },
  { id: 'mono', label: 'Mono' },
];

export const CURATED_FONTS = [
  // Local bundled (instant, offline)
  { family: 'Inter', category: 'sans', local: true, weights: [400, 700] },
  { family: 'Departure Mono', category: 'mono', local: true, weights: [400] },
  // Display & Poster
  { family: 'Anton', category: 'display', weights: [400] },
  { family: 'Archivo Black', category: 'display', weights: [400] },
  { family: 'Bebas Neue', category: 'display', weights: [400] },
  { family: 'Bungee', category: 'display', weights: [400] },
  { family: 'Cinzel', category: 'display', weights: [400, 700] },
  { family: 'Climate Crisis', category: 'display', weights: [400] },
  { family: 'Fraunces', category: 'display', weights: [400, 700] },
  { family: 'Instrument Serif', category: 'display', weights: [400] },
  { family: 'Italiana', category: 'display', weights: [400] },
  { family: 'Monoton', category: 'display', weights: [400] },
  { family: 'Oswald', category: 'display', weights: [400, 700] },
  { family: 'Righteous', category: 'display', weights: [400] },
  { family: 'Rubik Mono One', category: 'display', weights: [400] },
  { family: 'Syne', category: 'display', weights: [400, 700] },
  { family: 'Unbounded', category: 'display', weights: [400, 700] },
  { family: 'Abril Fatface', category: 'display', weights: [400] },
  // Sans
  { family: 'DM Sans', category: 'sans', weights: [400, 700] },
  { family: 'Plus Jakarta Sans', category: 'sans', weights: [400, 700] },
  { family: 'Space Grotesk', category: 'sans', weights: [400, 700] },
  { family: 'Bricolage Grotesque', category: 'sans', weights: [400, 700] },
  { family: 'Manrope', category: 'sans', weights: [400, 700] },
  { family: 'Outfit', category: 'sans', weights: [400, 700] },
  { family: 'Sora', category: 'sans', weights: [400, 700] },
  { family: 'Poppins', category: 'sans', weights: [400, 700] },
  { family: 'Montserrat', category: 'sans', weights: [400, 700] },
  { family: 'Raleway', category: 'sans', weights: [400, 700] },
  { family: 'Work Sans', category: 'sans', weights: [400, 700] },
  { family: 'Epilogue', category: 'sans', weights: [400, 700] },
  // Serif
  { family: 'Playfair Display', category: 'serif', weights: [400, 700] },
  { family: 'Cormorant Garamond', category: 'serif', weights: [400, 700] },
  { family: 'DM Serif Display', category: 'serif', weights: [400] },
  { family: 'EB Garamond', category: 'serif', weights: [400, 700] },
  { family: 'Libre Baskerville', category: 'serif', weights: [400, 700] },
  { family: 'Lora', category: 'serif', weights: [400, 700] },
  { family: 'Merriweather', category: 'serif', weights: [400, 700] },
  { family: 'Young Serif', category: 'serif', weights: [400] },
  // Mono & Pixel
  { family: 'JetBrains Mono', category: 'mono', weights: [400, 700] },
  { family: 'Space Mono', category: 'mono', weights: [400, 700] },
  { family: 'IBM Plex Mono', category: 'mono', weights: [400, 700] },
  { family: 'Fira Code', category: 'mono', weights: [400, 700] },
  { family: 'Syne Mono', category: 'mono', weights: [400] },
  { family: 'VT323', category: 'mono', weights: [400] },
  { family: 'Press Start 2P', category: 'mono', weights: [400] },
  { family: 'Silkscreen', category: 'mono', weights: [400, 700] },
  // System fallbacks
  { family: 'sans-serif', category: 'sans', system: true, weights: [400, 700] },
  { family: 'serif', category: 'serif', system: true, weights: [400, 700] },
  { family: 'monospace', category: 'mono', system: true, weights: [400, 700] },
];

const SYSTEM_FAMILIES = new Set(['sans-serif', 'serif', 'monospace', 'cursive', 'fantasy', 'system-ui']);
const LOCAL_FAMILIES = new Set(['Inter', 'Departure Mono']);

export function isSystemFont(family) {
  return SYSTEM_FAMILIES.has(String(family || '').trim().toLowerCase());
}

export function isLocalFont(family) {
  return LOCAL_FAMILIES.has(String(family || '').trim());
}

export function getGoogleFontCssUrl(family) {
  const clean = String(family || '').trim();
  if (!clean || isSystemFont(clean) || isLocalFont(clean)) return null;
  const enc = encodeURIComponent(clean).replace(/%20/g, '+');
  const meta = CURATED_FONTS.find((f) => f.family.toLowerCase() === clean.toLowerCase());
  if (meta?.weights?.length === 1) {
    return `https://fonts.googleapis.com/css2?family=${enc}:wght@${meta.weights[0]}&display=swap`;
  }
  return `https://fonts.googleapis.com/css2?family=${enc}:wght@400;700&display=swap`;
}

export function getGoogleFontsImportForModel(shapes) {
  const fams = new Set();
  for (const s of shapes || []) {
    if (s?.type === 'text' && !s.hidden) {
      const fam = String(s.fontFamily || '').trim();
      if (fam && !isSystemFont(fam) && !isLocalFont(fam)) fams.add(fam);
    }
  }
  if (fams.size === 0) return null;
  const parts = Array.from(fams).map((f) => {
    const enc = encodeURIComponent(f).replace(/%20/g, '+');
    const meta = CURATED_FONTS.find((item) => item.family.toLowerCase() === f.toLowerCase());
    return meta?.weights?.length === 1 ? `family=${enc}:wght@${meta.weights[0]}` : `family=${enc}`;
  });
  return `https://fonts.googleapis.com/css2?${parts.join('&')}&display=swap`;
}

function bufferToBase64(buf) {
  const bytes = new Uint8Array(buf);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

const previewLoaded = new Set();
export function previewGoogleFontInHost(family) {
  const clean = String(family || '').trim();
  if (!clean || isSystemFont(clean) || isLocalFont(clean) || previewLoaded.has(clean)) return;
  previewLoaded.add(clean);
  const url = getGoogleFontCssUrl(clean);
  if (!url) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = url;
  link.crossOrigin = 'anonymous';
  document.head.appendChild(link);
}

const faceDataCache = new Map();
const hostFontAdded = new Set();

async function registerFaceInHost(face) {
  const key = `${face.family}:${face.weight}:${face.style}`;
  if (hostFontAdded.has(key) || typeof FontFace !== 'function') return;
  hostFontAdded.add(key);
  try {
    const ff = new FontFace(face.family, `url(${face.dataUrl})`, {
      weight: String(face.weight),
      style: face.style || 'normal',
    });
    const loaded = await ff.load();
    document.fonts.add(loaded);
  } catch (_) {}
}

function parseGoogleFontCss(cssText, family) {
  const blocks = [];
  const regex = /(?:\/\*\s*([^*]+?)\s*\*\/\s*)?@font-face\s*\{([^}]+)\}/gi;
  let m;
  while ((m = regex.exec(cssText)) !== null) {
    const subset = (m[1] || '').trim().toLowerCase();
    const body = m[2];
    const urlMatch = /src\s*:\s*url\(\s*['"]?([^'")]+)['"]?\s*\)\s*(?:format\(\s*['"]([^'"]+)['"]\s*\))?/i.exec(body);
    if (!urlMatch) continue;
    const weightMatch = /font-weight\s*:\s*(\d+)/i.exec(body);
    const styleMatch = /font-style\s*:\s*([a-z]+)/i.exec(body);
    blocks.push({
      subset,
      family,
      url: urlMatch[1],
      format: (urlMatch[2] || 'woff2').toLowerCase(),
      weight: weightMatch ? weightMatch[1] : '400',
      style: styleMatch ? styleMatch[1] : 'normal',
    });
  }
  const latinBlocks = blocks.filter((b) => b.subset === 'latin');
  const chosen = latinBlocks.length > 0 ? latinBlocks : blocks;
  const byWeight = new Map();
  for (const b of chosen) {
    if (b.style !== 'normal') continue;
    if (!byWeight.has(b.weight)) byWeight.set(b.weight, b);
  }
  return Array.from(byWeight.values());
}

/**
 * Loads font binary data on the host origin (avoiding opaque-iframe CORS) and
 * returns base64 FontFace descriptors ready for `postMessage('load-fonts')`.
 */
export async function loadFontFaces(family) {
  const clean = String(family || '').trim() || 'Inter';
  if (isSystemFont(clean)) return [];
  const cacheKey = clean.toLowerCase();
  if (faceDataCache.has(cacheKey)) return faceDataCache.get(cacheKey);

  const task = (async () => {
    if (cacheKey === 'inter') {
      const [b400, b700] = await Promise.all([
        fetch(interRegularUrl).then((r) => (r.ok ? r.arrayBuffer() : null)),
        fetch(interBoldUrl).then((r) => (r.ok ? r.arrayBuffer() : null)),
      ]);
      const faces = [];
      if (b400) faces.push({ family: 'Inter', weight: '400', style: 'normal', dataUrl: `data:font/woff;base64,${bufferToBase64(b400)}` });
      if (b700) faces.push({ family: 'Inter', weight: '700', style: 'normal', dataUrl: `data:font/woff;base64,${bufferToBase64(b700)}` });
      await Promise.all(faces.map(registerFaceInHost));
      return faces;
    }

    if (cacheKey === 'departure mono') {
      const buf = await fetch(departureMonoUrl).then((r) => (r.ok ? r.arrayBuffer() : null));
      if (!buf) return [];
      const dataUrl = `data:font/woff2;base64,${bufferToBase64(buf)}`;
      const faces = [
        { family: 'Departure Mono', weight: '400', style: 'normal', dataUrl },
        { family: 'Departure Mono', weight: '700', style: 'normal', dataUrl },
      ];
      await Promise.all(faces.map(registerFaceInHost));
      return faces;
    }

    // Fetch from Google Fonts CSS API (zero API key required)
    const enc = encodeURIComponent(clean).replace(/%20/g, '+');
    const urls = [
      `https://fonts.googleapis.com/css2?family=${enc}:wght@400;700&display=swap`,
      `https://fonts.googleapis.com/css2?family=${enc}&display=swap`,
    ];
    let cssText = '';
    for (const url of urls) {
      try {
        const res = await fetch(url);
        if (res.ok) {
          cssText = await res.text();
          if (cssText.includes('@font-face')) break;
        }
      } catch (_) {}
    }
    if (!cssText) return [];

    const specs = parseGoogleFontCss(cssText, clean);
    const faces = [];
    for (const spec of specs) {
      try {
        const r = await fetch(spec.url);
        if (!r.ok) continue;
        const buf = await r.arrayBuffer();
        const mime = spec.format === 'woff' ? 'font/woff' : spec.format === 'truetype' ? 'font/ttf' : 'font/woff2';
        const dataUrl = `data:${mime};base64,${bufferToBase64(buf)}`;
        faces.push({ family: clean, weight: spec.weight, style: spec.style, dataUrl });
      } catch (_) {}
    }
    // Ensure single-weight display fonts still map cleanly when fontWeight=700
    if (faces.length === 1 && faces[0].weight !== '700') {
      faces.push({ ...faces[0], weight: '700' });
    }
    await Promise.all(faces.map(registerFaceInHost));
    return faces;
  })();

  faceDataCache.set(cacheKey, task);
  const res = await task;
  if (res.length === 0) faceDataCache.delete(cacheKey);
  return res;
}

export async function getAllLoadedFaces() {
  const results = await Promise.all(Array.from(faceDataCache.values()));
  return results.flat();
}
