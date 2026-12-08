// Step 11 — the scored table (+ Manual Selection after the analysis), the
// parameters behind a score, and a volume set by hand (Target MW).
import { loadManifest, snap, tid, union } from '../lib.mjs';
const S = tid('sidebar');
const W = tid('manual-selection-wide');
const ROW = (name) => `js:[...document.querySelectorAll('${W} tr')].find(r => r.textContent.trim().startsWith(${JSON.stringify(name)}))`;
const I = (name) => `js:[...(${ROW(name).slice(3)}).querySelectorAll('span')].find(e => e.textContent.trim() === 'i' && e.children.length === 0)`;
const TIP = `js:(() => { const el = [...document.querySelectorAll('div')].filter(d => /^Parameters/.test(d.innerText || '') && d.getClientRects().length).pop(); return el ? el.parentElement : null; })()`;
const GB = 'Exchange - with GB at MANDARINS 400kV';
export default async function (p, { sleep, args }) {
  const m = await loadManifest();
  await p.evalJs(`[...document.querySelectorAll('${S} button')].find(b => /Manual Selection/.test(b.textContent)).scrollIntoView({ block: 'center' }); true`);
  await sleep(700);
  await p.click(`js:[...document.querySelectorAll('${S} button')].find(b => /Manual Selection/.test(b.textContent))`);
  await p.waitFor(`!!document.querySelector('${W}')`, 20000, 300);
  await sleep(2000);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  const wb = await p.box(W);
  const marks = {
    search: `js:document.querySelector('${W} input')`, rings: `${W} [data-testid="sidebar-action-filters"]`,
    lsHead: `js:[...document.querySelectorAll('${W} *')].find(e => e.textContent.trim() === 'LOAD SHEDDING' && e.children.length === 0)`,
    ocHead: `js:[...document.querySelectorAll('${W} *')].find(e => e.textContent.trim() === 'OPEN COUPLING' && e.children.length === 0)`,
    gbRow: ROW(GB), gbScore: `js:(${ROW(GB).slice(3)}).querySelector('[data-testid^="score-"]')`,
    gbStart: `js:(${ROW(GB).slice(3)}).querySelectorAll('td')[2]`, gbTarget: `js:(${ROW(GB).slice(3)}).querySelector('[data-testid^="target-mw-"]')`,
    gbRho: `js:(${ROW(GB).slice(3)}).querySelector('[data-testid^="sim-max-rho-"]')`,
    ocRow: ROW('Coupling - MANDARINS 400kV'), ocScore: `js:(${ROW('Coupling - MANDARINS 400kV').slice(3)}).querySelector('[data-testid^="score-"]')`,
    negRow: ROW('Coupling - ARGOEUVES 400kV'),
    computed: `js:(${ROW(GB).slice(3)}).querySelector('[data-testid^="badge-computed-"]')`,
    notSim: ROW('Load - Piquage MANDARINS / TUNNEL 400kV'),
    iGb: I(GB), iOc: I('Coupling - MANDARINS 400kV'), close: tid('manual-selection-close'),
  };
  await snap(p, m, 's11_scores', { clip: union([wb], 6), marks });
  // what a score rests on: hover its "i"
  for (const [name, shot] of [['Coupling - MANDARINS 400kV', 's11_params_oc'], [GB, 's11_params_ls']]) {
    const ib = await p.box(I(name));
    await p.mouse('mouseMoved', ib.x + ib.width / 2, ib.y + ib.height / 2, { button: 'none' });
    await sleep(800);
    const tb = await p.box(TIP);
    if (tb) await snap(p, m, shot, { clip: union([tb], 6) });
    await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
    await sleep(500);
  }
  // the rest of the tables
  await p.evalJs(`(() => { const t = [...document.querySelectorAll('${W} *')].find(e => e.textContent.trim() === 'RENEWABLE CURTAILMENT' && e.children.length === 0); t && t.scrollIntoView({ block: 'start' }); return !!t; })()`);
  await sleep(900);
  await snap(p, m, 's11_scores2', { clip: union([wb], 6), marks: {
    rcHead: `js:[...document.querySelectorAll('${W} *')].find(e => e.textContent.trim() === 'RENEWABLE CURTAILMENT' && e.children.length === 0)`,
    ldHead: `js:[...document.querySelectorAll('${W} *')].find(e => e.textContent.trim() === 'LINE DISCONNECTION' && e.children.length === 0)`,
    peup: ROW('Branch - MANDAL71PEUP5'), waran: ROW('Branch - MANDAL71WARAN'),
  }});
  // a volume set by hand: reduce the export to GB by 300 MW only
  const vol = args[0] || '300';
  await p.evalJs(`(() => { const t = [...document.querySelectorAll('${W} *')].find(e => e.textContent.trim() === 'LOAD SHEDDING' && e.children.length === 0); t && t.scrollIntoView({ block: 'start' }); return !!t; })()`);
  await sleep(800);
  await p.click(`js:(${ROW(GB).slice(3)}).querySelector('[data-testid^="target-mw-"]')`, 3);
  await sleep(200);
  await p.key('Backspace');
  await p.type(vol);
  await sleep(500);
  await p.click(`js:(${ROW(GB).slice(3)}).querySelectorAll('td')[0]`);
  await sleep(1500);
  await p.waitFor(`!/…|\\.\\.\\./.test((${ROW(GB).slice(3)}).querySelector('[data-testid^="sim-max-rho-"]')?.textContent || '')`, 120000, 600);
  await sleep(3500);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  const rb = await p.box(ROW(GB));
  const lh = await p.box(marks.lsHead);
  await snap(p, m, 's11_target', { clip: union([lh, rb, { x: wb.x, y: rb.y, width: wb.width, height: rb.height }], 8), marks: {
    gbTarget: marks.gbTarget, gbRho: marks.gbRho, gbRow: ROW(GB),
  }});
  const out = { rho: await p.evalJs(`(${ROW(GB).slice(3)}).innerText`), cards: await p.evalJs(`[...document.querySelectorAll('${S} div.action-card')].slice(0, 4).map(c => c.getAttribute('data-testid'))`) };
  await p.click(tid('manual-selection-close'));
  await sleep(1000);
  return out;
}
