// Step 10b — the suggestions next to the expert's cards: feed, pins, a pin's
// card, card anatomy, the "Overflow analysis" card.
import { loadManifest, snap, tid, union } from '../lib.mjs';
import { frameTo } from '../frame.mjs';
const S = tid('sidebar');
const G = tid('overflow-geo-view');
const PIN = (id) => `${G} g.nad-action-overview-pin[data-action-id="${id}"]`;
const CARD = (id) => `${S} div.action-card[data-testid="action-card-${id}"]`;
const BEST = 'open_coupler_VL_way_1271288345-400';
const btnTxt = (re) => `js:[...document.querySelectorAll('${S} button')].find(b => ${re}.test(b.textContent.trim()) && b.offsetParent)`;
export default async function (p, { sleep, args }) {
  const m = await loadManifest();
  await p.evalJs(`(() => { const b = document.querySelector('[data-testid="sld-overlay"] [title="Close"]'); if (b) b.click(); return !!b; })()`);
  await sleep(800);
  const [cx, cy, w] = (args.length ? args : ['12000', '-668000', '90000']).map(Number);
  const vb = await frameTo(p, sleep, G, cx, cy, w);
  await p.evalJs(`document.querySelector('${S}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await sleep(1200);
  const pins = await p.evalJs(`[...document.querySelectorAll('${G} g.nad-action-overview-pin')].map(g => { const r = g.getBoundingClientRect(); return [g.getAttribute('data-action-id'), Math.round(r.x), Math.round(r.y), g.getAttribute('class')]; })`);
  await snap(p, m, 's10_geo_pins', { marks: {
    best: PIN(BEST), expert1: PIN('disco_relation_19874522-400'),
    expert2: `${G} g.nad-action-overview-pin[data-action-id^="user_topo_"]`,
    overflowCut: `${G} g.nad-action-overview-pin[data-action-id^="disco_relation_5674501"]`,
    gb: PIN('load_shedding_X_GB_way_1271288345-400'),
    layers: tid('overflow-geo-layers'), counter: tid('overview-pin-counter'),
  }});
  // a pin's card
  const pb = await p.box(PIN(BEST));
  await p.click(PIN(BEST));
  await sleep(1500);
  const pop = await p.box(tid('action-overview-popover'));
  if (pop) await snap(p, m, 's10_pin_popover', { clip: union([pop, pb], 14), marks: { pop: tid('action-overview-popover'), pin: PIN(BEST) } });
  await p.key('Escape');
  await sleep(800);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await sleep(600);
  // the feed, top of the sidebar: close the card being viewed, then scroll the column back up
  await p.evalJs(`(() => { const c = document.querySelector('${S} div.action-card.is-viewing'); if (!c) return false; c.scrollIntoView({ block: 'center' }); return true; })()`);
  await sleep(500);
  if (await p.box(`${S} div.action-card.is-viewing`)) {
    await p.click(`js:document.querySelector('${S} div.action-card.is-viewing [data-testid$="-description"], ${S} div.action-card.is-viewing [data-testid$="-how"]')`);
    await sleep(2500);
  }
  await p.evalJs(`(() => { const s = document.querySelector('${S}'); [s, ...s.querySelectorAll('*')].forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); return true; })()`);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await sleep(1200);
  const sb = await p.box(S);
  await snap(p, m, 's10_feed', { clip: { x: 0, y: sb.y, width: sb.width, height: 1000 - sb.y }, marks: {
    rings: tid('sidebar-action-filters'), green: tid('sidebar-filter-category-green'), types: tid('sidebar-filter-type-open'),
    threshold: tid('sidebar-filter-threshold-input'),
    also: `js:[...document.querySelectorAll('${S} *')].filter(e => /^Also recommended/.test(e.textContent.trim()) && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().height < 70).pop()`,
    selected: `js:[...document.querySelectorAll('${S} *')].find(e => e.textContent.trim() === 'Selected Actions' && e.children.length === 0)`,
    exp1: CARD('disco_relation_19874522-400'), exp2: `${S} div.action-card[data-testid^="action-card-user_topo_VL_way_85203486-400"]`, exp3: `${S} div.action-card[data-testid^="action-card-user_topo_VL_way_1271288345-400"]`,
    suggested: btnTxt('/^Suggested Actions/'), modelLine: `js:[...document.querySelectorAll('${S} *')].find(e => /Suggestions produced by/.test(e.textContent) && e.children.length <= 3)`,
    best: CARD(BEST), gb: CARD('load_shedding_X_GB_way_1271288345-400'),
  }});
  // anatomy of the best card, hovered so its star / reject show
  await p.evalJs(`document.querySelector('${CARD(BEST)}').scrollIntoView({ block: 'center' }); true`);
  await sleep(700);
  await p.hover(CARD(BEST));
  await sleep(900);
  const cb = await p.box(CARD(BEST));
  await snap(p, m, 's10_card', { clip: union([cb], 10), marks: {
    sev: `${CARD(BEST)} [data-testid$="-severity"]`, type: `${CARD(BEST)} [data-testid*="-type-"]`,
    title: `${CARD(BEST)} button.action-card-name`, loading: `${CARD(BEST)} [data-testid$="-loading"]`,
    fav: `[data-testid="favorite-${BEST}"]`, rej: `[data-testid="reject-${BEST}"]`,
  }});
  // every suggestion, down to the "Overflow analysis" card
  const all = btnTxt('/^Show all/');
  if (await p.box(all)) { await p.click(all); await sleep(2500); }
  const OVC = `js:[...document.querySelectorAll('${S} div.action-card')].find(c => /Overflow analysis/.test(c.textContent))`;
  await p.evalJs(`(${OVC.slice(3)})?.scrollIntoView({ block: 'center' }); true`);
  await sleep(900);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await sleep(500);
  const oc = await p.box(OVC);
  if (oc) await snap(p, m, 's10_ovcard', { clip: union([oc], 10), marks: { card: OVC } });
  return { vb, pins, pop, oc, ovText: await p.evalJs(`(${OVC.slice(3)})?.innerText`) };
}
