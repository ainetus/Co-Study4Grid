// Step 12 — ++ Combine: the computed pairs, then the expert's MANDAL71PEUP5
// explored with an AI suggestion: estimate, then simulate.
import { loadManifest, snap, tid } from '../lib.mjs';
const S = tid('sidebar');
const C = tid('combine-modal-card');
const A1 = 'Branch - MANDAL71PEUP5';
const A2 = 'Exchange - with GB at Piquage MANDARINS / TUNNEL 400kV';
const clipC = async (p) => { const c = await p.box(C); return { x: c.x - 12, y: c.y - 12, width: c.width + 24, height: c.height + 24 }; };
export default async function (p, { sleep }) {
  const m = await loadManifest();
  if (!(await p.box(C))) {
    await p.evalJs(`[...document.querySelectorAll('${S} button')].find(b => /Combine/.test(b.textContent)).scrollIntoView({ block: 'center' }); true`);
    await sleep(500);
    await p.click(`js:[...document.querySelectorAll('${S} button')].find(b => /Combine/.test(b.textContent))`);
    await p.waitFor(`!!document.querySelector('${C}')`, 20000, 300);
    await sleep(1500);
  }
  await p.click(tid('tab-computed'));
  await sleep(1200);
  await p.mouse('mouseMoved', 20, 40, { button: 'none' });
  const pairRow = `js:[...document.querySelectorAll('${C} tr')].find(r => r.innerText.includes(${JSON.stringify(A1)}) && r.innerText.includes('Exchange - with GB at MANDARINS 400kV'))`;
  await snap(p, m, 's12_computed', { clip: await clipC(p), marks: {
    computed: tid('tab-computed'), explore: tid('tab-explore'),
    firstRow: `js:document.querySelectorAll('${C} tbody tr')[0]`,
    betas: `js:document.querySelectorAll('${C} tbody tr')[0]?.querySelectorAll('td')[2]`,
    est: `js:document.querySelectorAll('${C} tbody tr')[0]?.querySelectorAll('td')[3]`,
    simBtn: `js:[...document.querySelectorAll('${C} tbody tr')[0]?.querySelectorAll('button') || []].find(b => /Simulate/.test(b.textContent))`,
    pairRow,
  }});
  await p.click(tid('tab-explore'));
  await sleep(1500);
  const rowSel = (name) => `[...document.querySelectorAll('${C} tr')].find(r => r.innerText.includes(${JSON.stringify(name)}))?.querySelector('input[type="checkbox"]')`;
  for (const name of [A1, A2]) {
    if (!(await p.evalJs(`!!(${rowSel(name)})?.checked`))) {
      await p.evalJs(`(${rowSel(name)}).scrollIntoView({ block: 'center' }), true`);
      await sleep(400);
      await p.click('js:' + rowSel(name));
      await sleep(700);
    }
  }
  await sleep(1200);
  // the estimate shows on its own once two actions are ticked; n11b_simulate goes on from here
  return { picked: await p.evalJs(`document.querySelector('${C}').innerText.match(/Selected Actions \\(\\d\\/2\\)/)?.[0] || null`) };
}
