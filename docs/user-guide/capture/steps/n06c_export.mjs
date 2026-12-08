// Step 7c — from the WARANDE SLD, open MANDARINS 400kV by its feeder, then
// lower the export to Great Britain by 600 MW with the power editor (N-1)
// and simulate it: the expert's second manual action.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const OV = tid('sld-overlay');
const BODY = tid('sld-overlay-body');
const S = tid('sidebar');
const MANDA = 'VL_way_1271288345-400';
const XGB = `js:[...document.querySelectorAll('${BODY} svg [data-injection-equip="X_GB_way_1271288345-400"]')].find(e => e.textContent.trim())`;
const ready = (vl) => `!!document.querySelector('${OV}[data-vl-name="${vl}"] ${BODY} svg') && !/Generating diagram/.test(document.querySelector('${OV}')?.innerText || '')`;
export default async function (p, { sleep, args }) {
  const m = await loadManifest();
  const target = args[0] || '950';
  // feeder label of the far end → that substation's SLD
  const feeder = `js:[...document.querySelectorAll('${BODY} svg text')].find(t => t.textContent.trim() === 'MANDARINS 400kV')`;
  const fb = await p.box(feeder);
  await p.clickAt(fb.x + fb.width / 2, fb.y + fb.height / 2);
  await p.waitFor(ready(MANDA), 60000, 400);
  await sleep(1500);
  await p.click(tid('sld-tab-contingency'));
  await sleep(1000);
  await p.waitFor(ready(MANDA), 60000, 400);
  await sleep(2500);
  await p.click(XGB);
  await p.waitFor(`!!document.querySelector('${tid('sld-injection-popover')}')`, 10000, 300);
  await sleep(700);
  await p.click(tid('sld-injection-input'), 3);
  await sleep(150);
  await p.key('Backspace');
  await p.type(target);
  await sleep(700);
  await p.mouse('mouseMoved', 1590, 990, { button: 'none' });
  const pop = await p.box(tid('sld-injection-popover'));
  const inj = await p.box(XGB);
  await snap(p, m, 's07_export_pop', { clip: union([pop, inj], 14), marks: {
    pop: tid('sld-injection-popover'), input: tid('sld-injection-input'), apply: tid('sld-injection-apply'), inj: XGB,
  }});
  const popText = await p.evalJs(`document.querySelector('${tid('sld-injection-popover')}').innerText`);
  await p.click(tid('sld-injection-apply'));
  await p.waitFor(`!!document.querySelector('${tid('sld-edit-panel')}')`, 30000, 400);
  await sleep(3000);
  await p.mouse('mouseMoved', 1590, 990, { button: 'none' });
  const ov = await p.box(OV);
  const pan = await p.box(tid('sld-edit-panel'));
  await snap(p, m, 's07_export_edit', { clip: union([ov, pan], 12), marks: {
    title: tid('sld-overlay-title'), subN1: tid('sld-tab-contingency'), inj: XGB,
    row: `[data-testid^="sld-edit-injection-"]`, simulate: tid('sld-edit-simulate'), panel: tid('sld-edit-panel'),
  }});
  const before = await p.evalJs(`document.querySelectorAll('${S} div.action-card').length`);
  await p.click(tid('sld-edit-simulate'));
  await p.waitFor(`document.querySelectorAll('${S} div.action-card').length > ${before}`, 120000, 500);
  await p.waitFor(`!!document.querySelector('${BODY} svg') && !/Generating diagram/.test(document.querySelector('${OV}')?.innerText || '')`, 60000, 400);
  await sleep(3500);
  await p.mouse('mouseMoved', 1590, 990, { button: 'none' });
  const cards = await p.evalJs(`[...document.querySelectorAll('${S} div.action-card')].map(c => c.getAttribute('data-testid') + ' :: ' + c.innerText.replace(/\\n+/g, ' | ').slice(0, 200))`);
  await p.evalJs(`document.querySelector('${S}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await sleep(600);
  const sb = await p.box(S);
  const first = await p.box(`${S} div.action-card`);
  const last = await p.box(`js:[...document.querySelectorAll('${S} div.action-card')].pop()`);
  await snap(p, m, 's07_cards', { clip: { x: 0, y: first.y - 10, width: sb.width, height: Math.min(1000, last.y + last.height + 12) - (first.y - 10) }, marks: {
    card: `${S} div.action-card[data-testid^="action-card-user_topo_VL_way_85203486-400"]`,
    exportCard: `${S} div.action-card[data-testid^="action-card-user_topo_VL_way_1271288345-400"]`,
  }});
  return { popText, cards };
}
