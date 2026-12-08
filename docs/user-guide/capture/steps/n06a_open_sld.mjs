// Step 7a — find the WARANDE 400kV disk on the N-1 view, frame it, show its
// hover name (VL names hidden), double-click it: the SLD opens on N-1.
import { loadManifest, snap, tid, union, saveManifest } from '../lib.mjs';
import { frameTo } from '../frame.mjs';
import { N1_FRAME } from './n04_n1.mjs';
const C = '#contingency-svg-container';
const VL = 'VL_way_85203486-400';
const vis = (sel) => `js:[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.getClientRects().length && e.offsetParent !== null)`;
async function findDisk(p, sleep, near, radius) {
  const cands = await p.evalJs(`[...document.querySelectorAll('${C} g.nad-vl-nodes > g > circle')].map((c, i) => { const r = c.getBoundingClientRect(); return { i, x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width }; })
    .filter(c => c.w > 2 && Math.hypot(c.x - ${near[0]}, c.y - ${near[1]}) < ${radius}).sort((a, b) => Math.hypot(a.x - ${near[0]}, a.y - ${near[1]}) - Math.hypot(b.x - ${near[0]}, b.y - ${near[1]}))`);
  for (const c of cands) {
    await p.mouse('mouseMoved', c.x + 2, c.y, { button: 'none' });
    await sleep(120);
    await p.mouse('mouseMoved', c.x, c.y, { button: 'none' });
    await sleep(950);
    const t = await p.evalJs(`document.querySelector('.cs4g-vl-hover-tooltip')?.textContent || ''`);
    if (t.includes(VL)) return c;
  }
  return null;
}
export default async function (p, { sleep, args }) {
  const m = await loadManifest();
  const near = args.length ? args.slice(0, 2).map(Number) : [867, 300];
  await p.click(tid('tab-button-contingency'));
  await sleep(1500);
  if (!(await p.evalJs(`!!document.querySelector('${C}.nad-hide-vl-labels, ${C} .nad-hide-vl-labels') || document.querySelector('${C}').className.includes('nad-hide-vl-labels')`))) {
    await p.click(vis(tid('toggle-vl-names')));
    await sleep(1200);
  }
  // close an SLD left open, frame as on step 5
  await p.evalJs(`(() => { const b = document.querySelector('[data-testid="sld-overlay"] [title="Close"]'); if (b) b.click(); return !!b; })()`);
  await sleep(800);
  const vb = await frameTo(p, sleep, C, ...N1_FRAME);
  let disk = await findDisk(p, sleep, near, 12);
  if (!disk) return { error: 'disk not found', vb };
  const u = null;
  const box = await p.evalJs(`(() => { const r = [...document.querySelectorAll('${C} g.nad-vl-nodes > g > circle')][${disk.i}].getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  const cx = box.x + box.width / 2 - 6, cy = box.y + box.height / 2 - 5;
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await sleep(300);
  await p.mouse('mouseMoved', cx, cy, { button: 'none' });
  await sleep(1100);
  const tip = await p.box('.cs4g-vl-hover-tooltip');
  await snap(p, m, 's07_hover', { marks: { tip: '.cs4g-vl-hover-tooltip', vl: vis(tid('toggle-vl-names')), tab: tid('tab-button-contingency') } });
  m.s07_hover.marks.disk = box;
  await saveManifest(m);
  // double-click → SLD
  await p.mouse('mousePressed', cx, cy, { clickCount: 1 });
  await p.mouse('mouseReleased', cx, cy, { clickCount: 1 });
  await sleep(60);
  await p.mouse('mousePressed', cx, cy, { clickCount: 2 });
  await p.mouse('mouseReleased', cx, cy, { clickCount: 2 });
  await p.waitFor(`!!document.querySelector('[data-testid="sld-overlay"][data-vl-name="${VL}"] [data-testid="sld-overlay-body"] svg') && !/Generating diagram/.test(document.querySelector('[data-testid="sld-overlay"]')?.innerText || '')`, 60000, 400);
  await sleep(2500);
  await p.mouse('mouseMoved', 1590, 990, { button: 'none' });
  const info = await p.evalJs(`(() => { const ov = document.querySelector('[data-testid="sld-overlay"]'); const r = ov.getBoundingClientRect(); const svg = ov.querySelector('[data-testid="sld-overlay-body"] svg');
    const brk = [...svg.querySelectorAll('.sld-breaker')].map(b => { const q = b.getBoundingClientRect(); return { id: b.id, x: Math.round(q.x), y: Math.round(q.y), w: Math.round(q.width) }; });
    const inj = [...svg.querySelectorAll('[data-injection-equip]')].map(e => e.getAttribute('data-injection-equip') + ':' + e.textContent.trim());
    const tabs = [...ov.querySelectorAll('[data-testid^="sld-tab-"]')].map(t => t.getAttribute('data-testid'));
    const texts = [...svg.querySelectorAll('text')].map(t => t.textContent.trim()).filter(Boolean).slice(0, 60);
    return { box: { x: r.x, y: r.y, w: r.width, h: r.height }, brk, inj, tabs, texts }; })()`);
  return { disk, u, vb, box, tip, info };
}
