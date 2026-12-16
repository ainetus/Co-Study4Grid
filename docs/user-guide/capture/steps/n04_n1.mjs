// Step 5 — Contingency (N-1): framing on Mandarins–Warande, MW / Loading % /
// Impacts, the overloads popover and the branch hover card.
import { loadManifest, snap, tid, union } from '../lib.mjs';
import { frameTo } from '../frame.mjs';
export const N1_FRAME = [70000, -622000, 180000];
const vis = (sel) => `js:[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.getClientRects().length && e.offsetParent !== null)`;
const seg = (t, i) => `js:document.querySelector('[data-testid="${t}"]').querySelectorAll('button')[${i}]`;
const OVER = `js:[...document.querySelectorAll('${tid('sticky-feed-summary')} *')].find(e => e.textContent.trim() === 'MANDAL71WARAN' && e.children.length === 0)`;
export async function frameN1(p, sleep, cont = '#contingency-svg-container') {
  const drag = async (x0, y0, x1, y1) => {
    await p.mouse('mouseMoved', x0, y0, { button: 'none' });
    await p.mouse('mousePressed', x0, y0, { clickCount: 1 });
    for (let i = 1; i <= 12; i++) await p.mouse('mouseMoved', x0 + (x1 - x0) * i / 12, y0 + (y1 - y0) * i / 12, { buttons: 1 });
    await p.mouse('mouseReleased', x1, y1, { clickCount: 1 });
    await sleep(900);
  };
  const wheel = async (x, y, dy, k) => { for (let i = 0; i < k; i++) { await p.wheel(x, y, dy); await sleep(350); } await sleep(900); };
  await wheel(880, 345, -100, 2);
  await drag(900, 400, 1000, 640);
  await wheel(960, 640, -200, 2);
  await drag(1000, 600, 960, 480);
  await drag(1000, 600, 870, 560);
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await sleep(1200);
  return p.evalJs(`document.querySelector('${cont} svg')?.getAttribute('viewBox')`);
}
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.click(tid('tab-button-contingency'));
  await sleep(3000);
  const vb = await frameTo(p, sleep, '#contingency-svg-container', ...N1_FRAME);
  const marks = {
    tab: tid('tab-button-contingency'),
    cont: '#contingency-svg-container .nad-contingency-highlight',
    over: '#contingency-svg-container .nad-overloaded',
    metric: tid('flow-metric-toggle-contingency'), mode: tid('view-mode-toggle-contingency'),
    values: tid('values-switch-contingency'),
    summary: tid('sticky-feed-summary'), clear: tid('sidebar-summary-clear'),
    bubble: tid('sidebar-summary-overloads-bubble'), overloads: tid('sidebar-summary-overloads'),
    contName: `js:[...document.querySelectorAll('${tid('sticky-feed-summary')} *')].find(e => e.textContent.trim() === 'ATTAQL72MANDA' && e.children.length === 0)`,
    overName: OVER,
    inspect: vis('input[placeholder$="Inspect..."]'), vl: vis(tid('toggle-vl-names')), legend: tid('diagram-legend-pill-contingency'),
    guess: tid('make-first-guess-button'),
    lbl1874: `js:[...document.querySelectorAll('[data-testid="branch-label-layer"] g.branch-label')].find(g => g.getClientRects().length && g.textContent.trim() === '1874')`,
  };
  await snap(p, m, 's05_n1', { marks });
  await p.click(seg('flow-metric-toggle-contingency', 1));
  await sleep(2500);
  await snap(p, m, 's05_n1_loading', { marks });
  await p.click(seg('flow-metric-toggle-contingency', 0));
  await p.click(seg('view-mode-toggle-contingency', 1));
  await sleep(2500);
  await snap(p, m, 's05_n1_impacts', { marks });
  await p.click(seg('view-mode-toggle-contingency', 0));
  await sleep(1500);
  await p.click(tid('sidebar-summary-overloads-bubble'));
  await sleep(900);
  const pop = await p.box(tid('overload-info-popover'));
  const sum = await p.box(tid('sticky-feed-summary'));
  if (pop) await snap(p, m, 's05_popover', { clip: union([pop, sum], 10), marks: { pop: tid('overload-info-popover') } });
  await p.key('Escape');
  await p.mouse('mouseMoved', 1300, 950, { button: 'none' });
  await sleep(600);
  if (await p.box(tid('overload-info-popover'))) { await p.click(tid('sidebar-summary-overloads-bubble')); await sleep(600); }
  // hover the overloaded line itself — a point along its halo — until the tooltip names it
  const lbl = await p.box(marks.lbl1874);
  const along = await p.evalJs(`(() => { const ls = [...document.querySelectorAll('#contingency-svg-container .nad-overloaded polyline, #contingency-svg-container .nad-overloaded path')]
      .filter(e => e.getTotalLength && e.getTotalLength() > 0).sort((a, b) => b.getTotalLength() - a.getTotalLength());
    const el = ls[0]; if (!el) return [];
    const mt = el.getScreenCTM(), len = el.getTotalLength();
    return [0.5, 0.35, 0.65, 0.25, 0.75].map(f => { const q = el.getPointAtLength(len * f); return { x: mt.a * q.x + mt.c * q.y + mt.e, y: mt.b * q.x + mt.d * q.y + mt.f }; }); })()`);
  let tip = null, at = null;
  for (const pt of along) {
    await p.mouse('mouseMoved', pt.x - 4, pt.y - 1, { button: 'none' });
    await sleep(300);
    await p.mouse('mouseMoved', pt.x, pt.y, { button: 'none' });
    await sleep(1000);
    const t = await p.evalJs(`document.querySelector('${tid('branch-tooltip')}')?.innerText || ''`);
    if (t.trim().startsWith('MANDAL71WARAN')) { tip = await p.box(tid('branch-tooltip')); at = pt; break; }
  }
  if (tip) await snap(p, m, 's05_branch_tip', { clip: union([tip, { x: at.x - 12, y: at.y - 12, width: 24, height: 24 }], 24), marks: { tip: tid('branch-tooltip') } });
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  return { vb, pop, lbl, tip };
}
