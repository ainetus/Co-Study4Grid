// Step 11 (bis) — re-simulate the export reduction with another Target MW.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const S = tid('sidebar');
const W = tid('manual-selection-wide');
const GB = 'Exchange - with GB at MANDARINS 400kV';
const ROW = `js:[...document.querySelectorAll('${W} tr')].find(r => r.textContent.trim().startsWith(${JSON.stringify(GB)}))`;
export default async function (p, { sleep, args }) {
  const m = await loadManifest();
  const vol = args[0] || '600';
  const shot = args[1];
  if (!(await p.box(W))) {
    await p.evalJs(`[...document.querySelectorAll('${S} button')].find(b => /Manual Selection/.test(b.textContent)).scrollIntoView({ block: 'center' }); true`);
    await sleep(600);
    await p.click(`js:[...document.querySelectorAll('${S} button')].find(b => /Manual Selection/.test(b.textContent))`);
    await p.waitFor(`!!document.querySelector('${W}')`, 20000, 300);
    await sleep(1500);
  }
  const before = await p.evalJs(`(${ROW.slice(3)}).querySelector('[data-testid^="sim-max-rho-"]').textContent`);
  await p.click(`js:(${ROW.slice(3)}).querySelector('[data-testid^="target-mw-"]')`, 3);
  await sleep(200);
  await p.key('Backspace');
  await p.type(vol);
  await sleep(400);
  await p.click(`js:(${ROW.slice(3)}).querySelectorAll('td')[0]`);
  await sleep(1500);
  const t0 = Date.now();
  await p.waitFor(`(${ROW.slice(3)}).querySelector('[data-testid^="sim-max-rho-"]').textContent !== ${JSON.stringify(before)} || ${Date.now()} + 25000 < Date.now()`, 60000, 500);
  await sleep(3000);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  if (shot) {
    const wb = await p.box(W);
    const rb = await p.box(ROW);
    const lh = await p.box(`js:[...document.querySelectorAll('${W} *')].find(e => e.textContent.trim() === 'LOAD SHEDDING' && e.children.length === 0)`);
    await snap(p, m, shot, { clip: union([lh, { x: wb.x, y: rb.y, width: wb.width, height: rb.height }], 8), marks: {
      gbTarget: `js:(${ROW.slice(3)}).querySelector('[data-testid^="target-mw-"]')`, gbRho: `js:(${ROW.slice(3)}).querySelector('[data-testid^="sim-max-rho-"]')`,
    }});
  }
  return { vol, before, after: await p.evalJs(`(${ROW.slice(3)}).innerText`), ms: Date.now() - t0 };
}
