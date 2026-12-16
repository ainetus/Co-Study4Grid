// Step 10a — "Show prioritized actions": the feed next to the expert's cards,
// the pins on the overflow graph; then the OVERFLOW sub-tab of an SLD.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const S = tid('sidebar');
const G = tid('overflow-geo-view');
export default async function (p, { sleep, args }) {
  const m = await loadManifest();
  const [nx, ny] = (args.length ? args : ['782', '268']).map(Number);
  await p.evalJs(`(() => { const b = document.querySelector('[data-testid="sld-overlay"] [title="Close"]'); if (b) b.click(); return !!b; })()`);
  await sleep(800);
  await p.click(tid('display-prioritized-actions'));
  await sleep(4000);
  await p.evalJs(`document.querySelector('${S}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await sleep(1500);
  const cards = await p.evalJs(`[...document.querySelectorAll('${S} div.action-card')].map(c => c.getAttribute('data-testid').slice(12) + ' | ' + c.innerText.split('\\n').slice(0, 3).join(' / '))`);
  await snap(p, m, 's10_pins', { marks: {
    layers: tid('overflow-geo-layers'), counter: tid('overview-pin-counter'), pinsToggle: tid('overflow-geo-pins-toggle'),
    summary: tid('sticky-feed-summary'), rings: tid('sidebar-action-filters'),
  }});
  // double-click Mandarins (its ring in the Geo view, else the given point): its SLD on the OVERFLOW sub-tab
  const ring = await p.box('[data-node-id="VL_way_1271288345-400"] .nad-overflow-node__ring');
  const [x, y] = ring?.width ? [ring.x + ring.width / 2, ring.y + ring.height / 2] : [nx, ny];
  await p.mouse('mouseMoved', x, y, { button: 'none' });
  await sleep(300);
  await p.mouse('mousePressed', x, y, { clickCount: 1 });
  await p.mouse('mouseReleased', x, y, { clickCount: 1 });
  await sleep(60);
  await p.mouse('mousePressed', x, y, { clickCount: 2 });
  await p.mouse('mouseReleased', x, y, { clickCount: 2 });
  await p.waitFor(`!!document.querySelector('${tid('sld-overlay')}')`, 30000, 400);
  await sleep(1500);
  const tabs = await p.evalJs(`[...document.querySelectorAll('[data-testid^="sld-tab-"]')].map(t => t.getAttribute('data-testid'))`);
  if (tabs.includes('sld-tab-overflow')) { await p.click(tid('sld-tab-overflow')); }
  await p.waitFor(`!!document.querySelector('${tid('sld-overlay-body')} svg') && !/Generating diagram/.test(document.querySelector('${tid('sld-overlay')}')?.innerText || '')`, 60000, 400);
  await sleep(3000);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  const ov = await p.box(tid('sld-overlay'));
  await snap(p, m, 's09_sld_overflow', { clip: union([ov], 12), marks: {
    title: tid('sld-overlay-title'), subOverflow: tid('sld-tab-overflow'), subN1: tid('sld-tab-contingency'),
    subAction: tid('sld-tab-action'), mode: tid('sld-view-mode-delta'), metric: tid('sld-flow-metric-p'),
  }});
  return { cards, tabs, title: await p.evalJs(`document.querySelector('${tid('sld-overlay-title')}')?.textContent`),
    err: await p.evalJs(`document.querySelector('${tid('sld-overlay')}')?.innerText.slice(0, 300)`) };
}
