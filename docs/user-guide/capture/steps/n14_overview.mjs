// Overview — the retained suggestion on the Remedial action tab, the
// MANDARINS 400kV SLD opened from its card, every zone the guide numbers.
import { loadManifest, snap, byText, tid } from '../lib.mjs';
import { frameTo } from '../frame.mjs';
import { N1_FRAME } from './n04_n1.mjs';
const S = tid('sidebar');
const C = '#action-svg-container';
const ID = 'open_coupler_VL_way_1271288345-400';
const CARD = `${S} div.action-card[data-testid="action-card-${ID}"]`;
const CHIP = `[data-testid="action-card-${ID}-location-VL_way_1271288345-400"]`;
const vis = (sel) => `js:[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.getClientRects().length && e.offsetParent !== null)`;
export default async function (p, { sleep, args }) {
  const m = await loadManifest();
  const [rw, rh] = (args.length ? args : ['470', '560']).map(Number);
  await p.evalJs(`(() => { const b = document.querySelector('[data-testid="sld-overlay"] [title="Close"]'); if (b) b.click(); return !!b; })()`);
  await p.evalJs(`document.querySelector('${CARD}').scrollIntoView({ block: 'center' }); true`);
  await sleep(600);
  if (!(await p.evalJs(`document.querySelector('${CARD}').getAttribute('data-viewing') === 'true' || document.querySelector('${CARD}').className.includes('is-viewing')`))) {
    await p.click(`${CARD} [data-testid$="-how"], ${CARD} [data-testid$="-description"]`);
    await sleep(3500);
  }
  await p.waitFor(`!!document.querySelector('${C} svg')`, 60000, 400);
  await frameTo(p, sleep, C, ...N1_FRAME);
  // open the substation's SLD from the card's chip (double-click)
  await p.evalJs(`document.querySelector('${CHIP}').scrollIntoView({ block: 'center' }); true`);
  await sleep(600);
  const ch = await p.box(CHIP);
  const x = ch.x + ch.width / 2, y = ch.y + ch.height / 2;
  await p.mouse('mouseMoved', x, y, { button: 'none' });
  await p.mouse('mousePressed', x, y, { clickCount: 1 });
  await p.mouse('mouseReleased', x, y, { clickCount: 1 });
  await sleep(60);
  await p.mouse('mousePressed', x, y, { clickCount: 2 });
  await p.mouse('mouseReleased', x, y, { clickCount: 2 });
  await p.waitFor(`!!document.querySelector('${tid('sld-overlay')} ${tid('sld-overlay-body')} svg') && !/Generating diagram/.test(document.querySelector('${tid('sld-overlay')}')?.innerText || '')`, 60000, 400);
  await sleep(2500);
  // shrink the floating SLD window from its bottom-right corner
  const ov = await p.box(tid('sld-overlay'));
  const sx = ov.x + ov.width - 3, sy = ov.y + ov.height - 3;
  const ex = ov.x + rw, ey = ov.y + rh;
  await p.mouse('mouseMoved', sx, sy, { button: 'none' });
  await p.mouse('mousePressed', sx, sy, { clickCount: 1 });
  for (let i = 1; i <= 12; i++) await p.mouse('mouseMoved', sx + (ex - sx) * i / 12, sy + (ey - sy) * i / 12, { buttons: 1 });
  await p.mouse('mouseReleased', ex, ey, { clickCount: 1 });
  await sleep(2000);
  await p.evalJs(`document.querySelector('${S}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await sleep(1500);
  const firstSuggested = `js:(() => { const t = [...document.querySelectorAll('${S} button')].find(b => /^Suggested Actions/.test(b.textContent.trim())); if (!t) return null; return [...document.querySelectorAll('${S} div.action-card')].find(c => c.getBoundingClientRect().y > t.getBoundingClientRect().y); })()`;
  await snap(p, m, 's00_overview', { marks: {
    load: byText('button', 'Load Study'), settings: '[title="Settings"]', save: '[title="Save session results to JSON"]',
    reload: '[title="Reload a previously saved session"]', notices: tid('notices-pill'),
    summary: tid('sticky-feed-summary'), rings: tid('sidebar-action-filters'),
    manual: `js:[...document.querySelectorAll('${S} button')].find(b => /Manual Selection/.test(b.textContent))`,
    combine: `js:[...document.querySelectorAll('${S} button')].find(b => /Combine/.test(b.textContent))`,
    selected: `js:[...document.querySelectorAll('${S} *')].find(e => /^Selected Actions/.test(e.textContent.trim()) && e.children.length <= 2 && e.getBoundingClientRect().height < 40)`,
    retained: CARD,
    suggested: `js:[...document.querySelectorAll('${S} button')].find(b => /^Suggested Actions/.test(b.textContent.trim()))`,
    firstSuggested,
    tabContext: tid('tab-button-context'), tabN: tid('tab-button-n'), tabN1: tid('tab-button-contingency'),
    tabOverflow: tid('tab-button-overflow'), tabAction: tid('tab-button-action'),
    sld: tid('sld-overlay'), toggles: tid('flow-metric-toggle-action'),
    target: `${C} .nad-action-target`, legend: tid('diagram-legend-pill-action'),
  }});
  return { ov, after: await p.box(tid('sld-overlay')), cards: await p.evalJs(`[...document.querySelectorAll('${S} div.action-card')].slice(0, 6).map(c => { const r = c.getBoundingClientRect(); return c.getAttribute('data-testid').slice(12, 50) + ' @' + Math.round(r.y); })`) };
}
