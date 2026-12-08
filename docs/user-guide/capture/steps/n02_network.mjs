// Step 3 — Network (N): controls, Loading %, legend, kV filter, VL hover name.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const vis = (sel) => `js:[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.getClientRects().length && e.offsetParent !== null)`;
const seg = (t, i) => `js:document.querySelector('[data-testid="${t}"]').querySelectorAll('button')[${i}]`;
export default async function (p, { sleep }) {
  const m = await loadManifest();
  // leave the Context map as it opens
  await p.evalJs(`(() => { const x = [...document.querySelectorAll('button')].find(b => b.offsetParent && b.textContent.trim() === '×' && b.closest('.voltage-sidebar')); if (x) x.click(); return !!x; })()`);
  await p.click(tid('context-map-filieres-unselect-all'));
  await sleep(600);
  await p.click(tid('tab-button-n'));
  await sleep(4500);
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  const marks = {
    tab: tid('tab-button-n'), detach: tid('tab-detach-n'),
    metric: tid('flow-metric-toggle-n'), values: tid('values-switch-n'),
    zin: vis('button[title="Zoom In"]'), unzoom: `js:[...document.querySelectorAll('button')].find(b => /Unzoom/.test(b.textContent) && b.offsetParent)`,
    zout: vis('button[title="Zoom Out"]'),
    inspect: vis('input[placeholder$="Inspect..."]'), vl: vis(tid('toggle-vl-names')),
    legend: tid('diagram-legend-pill-n'), kv: '.voltage-sidebar-toggle',
    label: `js:[...document.querySelectorAll('[data-testid="branch-label-layer"] g.branch-label')].find(g => g.getClientRects().length)`,
  };
  await snap(p, m, 's03_network', { marks });
  await p.click(seg('flow-metric-toggle-n', 1));
  await sleep(2500);
  await snap(p, m, 's03_network_loading', { marks: { metric: tid('flow-metric-toggle-n') } });
  await p.click(tid('diagram-legend-pill-n'));
  await sleep(800);
  const lg = await p.box(tid('diagram-legend-n'));
  if (lg) await snap(p, m, 's03_legend', { clip: { x: lg.x - 10, y: lg.y - 10, width: lg.width + 20, height: lg.height + 20 } });
  await p.click(`[aria-label="Hide diagram legend"]`);
  await p.click(seg('flow-metric-toggle-n', 0));
  await sleep(1500);
  // hover name of a voltage level once the names are hidden
  await p.click(vis(tid('toggle-vl-names')));
  await sleep(1200);
  const disk = await p.evalJs(`(() => { const cs = [...document.querySelectorAll('#n-svg-container g.nad-vl-nodes > g > circle')].map(c => c.getBoundingClientRect()).filter(r => r.width > 6 && r.x > 700 && r.x < 1300 && r.y > 300 && r.y < 800);
    cs.sort((a, b) => b.width - a.width); const r = cs[0]; return r ? { x: r.x, y: r.y, width: r.width, height: r.height } : null; })()`);
  let tip = null;
  if (disk) {
    await p.mouse('mouseMoved', disk.x + disk.width / 2 - 3, disk.y + disk.height / 2, { button: 'none' });
    await sleep(250);
    await p.mouse('mouseMoved', disk.x + disk.width / 2, disk.y + disk.height / 2, { button: 'none' });
    await sleep(900);
    tip = await p.box('.cs4g-vl-hover-tooltip');
    if (tip) await snap(p, m, 's03_vl_hover', { clip: union([tip, disk], 60), marks: { tip: '.cs4g-vl-hover-tooltip', disk: `js:null` } });
    m.s03_vl_hover && (m.s03_vl_hover.marks.disk = disk);
  }
  await p.click(vis(tid('toggle-vl-names')));
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await sleep(800);
  await p.click('.voltage-sidebar-toggle');
  await sleep(1000);
  const kv = await p.box('.voltage-sidebar');
  if (kv) await snap(p, m, 's03_kv', { clip: { x: kv.x - 220, y: Math.max(0, kv.y), width: kv.width + 220, height: Math.min(1000 - kv.y, kv.height) } });
  await p.click('[title="Hide voltage filter"]');
  await sleep(800);
  const { saveManifest } = await import('../lib.mjs');
  await saveManifest(m);
  return { lg, kv, disk, tip, tipText: await p.evalJs(`document.querySelector('.cs4g-vl-hover-tooltip')?.textContent || null`) };
}
