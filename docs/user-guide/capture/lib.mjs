// Shared helpers for the guide capture phases: screenshots + a manifest of
// element boxes (CSS px, viewport frame) used to place the guide's callouts.
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

export const ROOT = fileURLToPath(new URL('..', import.meta.url));   // docs/user-guide/
export const IMG = ROOT + 'img/';
const MANIFEST = ROOT + 'capture/manifest.json';

export async function loadManifest() {
  try { return JSON.parse(await readFile(MANIFEST, 'utf8')); } catch { return {}; }
}
export async function saveManifest(m) {
  await writeFile(MANIFEST, JSON.stringify(m, null, 1));
}

// JS expression finding the first element whose trimmed text matches.
export const byText = (sel, txt, exact = false) =>
  `js:[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => ${exact
    ? `e.textContent.trim() === ${JSON.stringify(txt)}`
    : `e.textContent.trim().includes(${JSON.stringify(txt)})`} && e.getClientRects().length)`;
export const tid = (id) => `[data-testid="${id}"]`;

// Boxes of several targets at once: { key: selector | 'js:expr' }.
export async function boxes(p, targets) {
  const out = {};
  for (const [k, sel] of Object.entries(targets)) {
    try { out[k] = await p.box(sel); } catch { out[k] = null; }
    if (!out[k] || !out[k].width) console.error(`  ! no box for ${k}: ${sel.slice(0, 90)}`);
  }
  return out;
}

// Screenshot (optionally clipped) recorded in the manifest with its marks.
export async function snap(p, m, name, { clip, marks = {} } = {}) {
  const vp = await p.evalJs(`({ w: innerWidth, h: innerHeight })`);
  const c = clip || { x: 0, y: 0, width: vp.w, height: vp.h };
  await p.shot(IMG + name + '.png', c);
  m[name] = { file: name + '.png', clip: c, marks: await boxes(p, marks) };
  await saveManifest(m);
  console.error(`  shot ${name}`);
  return m[name];
}

// Union box of several element boxes, padded.
export function union(list, pad = 0) {
  const bs = list.filter(Boolean);
  const x0 = Math.min(...bs.map(b => b.x)), y0 = Math.min(...bs.map(b => b.y));
  const x1 = Math.max(...bs.map(b => b.x + b.width)), y1 = Math.max(...bs.map(b => b.y + b.height));
  return { x: Math.max(0, x0 - pad), y: Math.max(0, y0 - pad), width: x1 - x0 + 2 * pad, height: y1 - y0 + 2 * pad };
}
