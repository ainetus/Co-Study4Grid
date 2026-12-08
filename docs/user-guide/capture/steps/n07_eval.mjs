// Step 8 — evaluate the manoeuvre on the Remedial action tab: halos, Loading %,
// Impacts, then zoom on the line a card names.
import { loadManifest, snap, tid } from '../lib.mjs';
import { frameTo } from '../frame.mjs';
import { N1_FRAME } from './n04_n1.mjs';
const C = '#action-svg-container';
const S = tid('sidebar');
const vis = (sel) => `js:[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.getClientRects().length && e.offsetParent !== null)`;
const seg = (t, i) => `js:document.querySelector('[data-testid="${t}"]').querySelectorAll('button')[${i}]`;
const CARD = `js:[...document.querySelectorAll('${S} div.action-card')].find(c => /user_topo_VL_way_85203486-400/.test(c.getAttribute('data-testid') || ''))`;
const LINK = `js:[...(${CARD.slice(3)}).querySelectorAll('[data-testid$="-loading"] button, [data-testid$="-loading"] [role="button"], [data-testid$="-loading"] span')].find(e => e.textContent.trim() === 'ATTAQL61MANDA' && e.children.length === 0)`;
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.evalJs(`(() => { const b = document.querySelector('[data-testid="sld-overlay"] [title="Close"]'); if (b) b.click(); return !!b; })()`);
  await sleep(800);
  // view the Warande manoeuvre (the export cut was simulated last, so it is the one shown)
  await p.evalJs(`(${CARD.slice(3)}).scrollIntoView({ block: 'center' }); true`);
  await sleep(500);
  if (!(await p.evalJs(`(${CARD.slice(3)}).className.includes('is-viewing')`))) {
    await p.click(`js:(${CARD.slice(3)}).querySelector('[data-testid$="-description"], [data-testid$="-how"]')`);
    await sleep(3500);
  }
  await p.click(tid('tab-button-action'));
  await p.waitFor(`!!document.querySelector('${C} svg')`, 60000, 400);
  await sleep(3000);
  await p.evalJs(`document.querySelector('${S}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await sleep(500);
  if (await p.evalJs(`document.querySelector('${C}').className.includes('nad-hide-vl-labels')`)) {
    await p.click(vis(tid('toggle-vl-names')));
    await sleep(1200);
  }
  const vb = await frameTo(p, sleep, C, ...N1_FRAME);
  const marks = {
    tab: tid('tab-button-action'), card: CARD, link: LINK,
    sev: `js:(${CARD.slice(3)}).querySelector('[data-testid$="-severity"]')`,
    chip: `js:(${CARD.slice(3)}).querySelector('[data-testid*="-location-"]')`,
    openEnd: `js:[...(${CARD.slice(3)}).querySelectorAll('*')].find(e => /open one end/.test(e.textContent) && e.children.length <= 2)`,
    origin: `js:(${CARD.slice(3)}).querySelector('[data-testid$="-origin"]')`,
    target: `${C} .nad-action-target`, cont: `${C} .nad-contingency-highlight`, over: `${C} .nad-overloaded`,
    metric: tid('flow-metric-toggle-action'), mode: tid('view-mode-toggle-action'), values: tid('values-switch-action'),
    inspect: vis('input[placeholder$="Inspect..."]'),
  };
  await snap(p, m, 's08_action', { marks });
  await p.click(seg('flow-metric-toggle-action', 1));
  await sleep(2500);
  await snap(p, m, 's08_action_loading', { marks });
  await p.click(seg('flow-metric-toggle-action', 0));
  await p.click(seg('view-mode-toggle-action', 1));
  await sleep(2500);
  await snap(p, m, 's08_action_impacts', { marks });
  await p.click(seg('view-mode-toggle-action', 0));
  await sleep(1500);
  // zoom from the card: click the line it names
  await p.hover(LINK);
  await sleep(700);
  const linkBox = await p.box(LINK);
  await p.click(LINK);
  await sleep(4000);
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await sleep(600);
  await snap(p, m, 's08_zoom', { marks: { ...marks } });
  m.s08_zoom.marks.linkBefore = linkBox;
  const { saveManifest } = await import('../lib.mjs');
  await saveManifest(m);
  return { vb, linkBox, vb2: await p.evalJs(`document.querySelector('${C} svg').getAttribute('viewBox')`), inspect: await p.evalJs(`[...document.querySelectorAll('input[placeholder$="Inspect..."]')].map(i => i.value)`) };
}
