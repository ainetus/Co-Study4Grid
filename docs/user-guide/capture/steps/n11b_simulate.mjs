// Step 12 (bis) — the pair is picked: its estimate shows at once; simulate it.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const C = tid('combine-modal-card');
const CMP = tid('comparison-card');
const clipC = async (p) => { const c = await p.box(C); return { x: c.x - 12, y: c.y - 12, width: c.width + 24, height: c.height + 24 }; };
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.mouse('mouseMoved', 20, 40, { button: 'none' });
  await p.evalJs(`document.querySelector('${C}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await sleep(600);
  await snap(p, m, 's12_explore_pick', { clip: await clipC(p), marks: {
    chips: tid('selection-chips'), simulate: tid('simulate-combined-top-button'),
    row1: `js:document.querySelector('${tid('explore-name-disco_relation_19874522-400')}')?.closest('tr')`,
  }});
  await p.evalJs(`document.querySelector('${CMP}').scrollIntoView({ block: 'end' }); true`);
  await sleep(700);
  const est = await p.box(CMP);
  await snap(p, m, 's12_estimate', { clip: union([est], 10), marks: { cmp: CMP } });
  await p.evalJs(`document.querySelector('${C}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await sleep(500);
  await p.click(tid('simulate-combined-top-button'));
  await p.waitFor(`!/Click "Simulate Combined" above to run/.test(document.querySelector('${CMP}').innerText) && !/Simulating/i.test(document.querySelector('${CMP}').innerText)`, 180000, 600);
  await sleep(2500);
  await p.mouse('mouseMoved', 20, 40, { button: 'none' });
  await p.evalJs(`document.querySelector('${CMP}').scrollIntoView({ block: 'end' }); true`);
  await sleep(800);
  const cb = await p.box(CMP);
  await snap(p, m, 's12_result', { clip: union([cb], 10), marks: { cmp: CMP } });
  await snap(p, m, 's12_explore', { clip: await clipC(p), marks: { cmp: CMP, simulate: tid('simulate-combined-top-button') } });
  return { cmp: await p.evalJs(`document.querySelector('${CMP}').innerText`),
    cards: await p.evalJs(`[...document.querySelectorAll('${tid('sidebar')} div.action-card')].slice(0, 4).map(c => c.getAttribute('data-testid'))`) };
}
