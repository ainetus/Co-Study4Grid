// Step 9b — the overflow graph: Geo view (framed), layers panel, Hierarchical
// view, then the OVERFLOW sub-tab of a substation's SLD.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const G = tid('overflow-geo-view');
const vis = (sel) => `js:[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.getClientRects().length && e.offsetParent !== null)`;
const btn = (t) => `js:[...document.querySelectorAll('button')].find(b => b.textContent.trim() === ${JSON.stringify(t)} && b.offsetParent)`;
export default async function (p, { sleep, args }) {
  const m = await loadManifest();
  const [nx, ny] = (args.length ? args : ['782', '268']).map(Number);
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await sleep(500);
  await snap(p, m, 's09_geo', { marks: {
    geo: btn('Geo'), hier: btn('Hierarchical'), values: tid('values-switch-overflow'),
    layers: tid('overflow-geo-layers'), pinsToggle: tid('overflow-geo-pins-toggle'), counter: tid('overview-pin-counter'),
    focus: vis('input[placeholder$="Focus asset..."]'), legend: tid('diagram-legend-pill-overflow'),
    tab: tid('tab-button-overflow'),
  }});
  const lp = await p.box(tid('overflow-geo-layers'));
  await snap(p, m, 's09_layers', { clip: { x: lp.x - 6, y: lp.y - 6, width: lp.width + 12, height: lp.height + 12 } });
  // Hierarchical view (the recommender's own drawing, in an iframe)
  await p.click(btn('Hierarchical'));
  await sleep(5000);
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await sleep(500);
  await snap(p, m, 's09_hier', { marks: { geo: btn('Geo'), hier: btn('Hierarchical'), frame: 'iframe[title^="Overflow Graph"]' } });
  await p.click(btn('Geo'));
  await sleep(4000);
  // the OVERFLOW sub-tab of an SLD is captured by n09a_show, once the suggestions are displayed
  return 'overflow views captured';
}
