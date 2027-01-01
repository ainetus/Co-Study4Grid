// Step 12 (bis) — the actions are picked: their estimate shows at once; simulate them.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const C = tid('combine-modal-card');
const CMP = tid('comparison-card');
const RUN = tid('simulate-combined-button');
const clipC = async (p) => { const c = await p.box(C); return { x: c.x - 12, y: c.y - 12, width: c.width + 24, height: c.height + 24 }; };
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.mouse('mouseMoved', 20, 40, { button: 'none' });
  await p.evalJs(`document.querySelector('${C}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await sleep(600);
  await snap(p, m, 's12_explore_pick', { clip: await clipC(p), marks: {
    chips: tid('selection-chips'), simulate: RUN,
    row1: `js:document.querySelector('${tid('explore-name-disco_relation_19874522-400')}')?.closest('tr')`,
  }});
  await p.evalJs(`document.querySelector('${CMP}').scrollIntoView({ block: 'end' }); true`);
  await sleep(700);
  const est = await p.box(CMP);
  await snap(p, m, 's12_estimate', { clip: union([est], 10), marks: { cmp: CMP, simulate: RUN } });
  await p.evalJs(`document.querySelector('${C}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await sleep(500);
  await p.click(RUN);
  await p.waitFor(`!!document.querySelector('${CMP} ${tid('simulation-feedback')}')`, 180000, 600);
  await sleep(2500);
  await p.mouse('mouseMoved', 20, 40, { button: 'none' });
  await p.evalJs(`document.querySelector('${CMP}').scrollIntoView({ block: 'end' }); true`);
  await sleep(800);
  const cb = await p.box(CMP);
  await snap(p, m, 's12_result', { clip: union([cb], 10), marks: { cmp: CMP } });
  await snap(p, m, 's12_explore', { clip: await clipC(p), marks: { cmp: CMP } });
  return { cmp: await p.evalJs(`document.querySelector('${CMP}').innerText`),
    cards: await p.evalJs(`[...document.querySelectorAll('${tid('sidebar')} div.action-card')].slice(0, 4).map(c => c.getAttribute('data-testid'))`) };
}
