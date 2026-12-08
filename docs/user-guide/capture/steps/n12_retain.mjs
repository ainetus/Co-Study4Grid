// Step 13 — retain (star) the best suggestion, reject (cross) a red one,
// and find it again under "Rejected Actions".
import { loadManifest, snap, tid, union } from '../lib.mjs';
const S = tid('sidebar');
const C = tid('combine-modal-card');
const CARD = (id) => `${S} div.action-card[data-testid="action-card-${id}"]`;
const BEST = 'open_coupler_VL_way_1271288345-400';
const RED = 'open_coupler_VL_way_85203486-400';
const tab = (re) => `js:[...document.querySelectorAll('${S} button')].find(b => ${re}.test(b.textContent.trim()) && b.offsetParent)`;
const sbClip = async (p, boxes, pad = 12) => { const sb = await p.box(S); const u = union(boxes, pad); return { x: 0, y: Math.max(sb.y, u.y), width: sb.width, height: Math.min(1000, u.y + u.height) - Math.max(sb.y, u.y) }; };
export default async function (p, { sleep }) {
  const m = await loadManifest();
  if (await p.box(C)) { await p.click(`js:[...document.querySelectorAll('${C} button')].find(b => b.textContent.trim() === 'Close')`); await sleep(1000); }
  await p.evalJs(`document.querySelector('${CARD(BEST)}').scrollIntoView({ block: 'center' }); true`);
  await sleep(800);
  await p.hover(CARD(BEST));
  await sleep(900);
  const cb = await p.box(CARD(BEST));
  const fav = await p.box(`[data-testid="favorite-${BEST}"]`);
  await snap(p, m, 's13_hover', { clip: union([cb], 12), marks: { fav: `[data-testid="favorite-${BEST}"]`, rej: `[data-testid="reject-${BEST}"]`, card: CARD(BEST) } });
  // retain
  await p.click(`[data-testid="favorite-${BEST}"]`);
  await sleep(2500);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await p.evalJs(`document.querySelector('${CARD(BEST)}').scrollIntoView({ block: 'center' }); true`);
  await sleep(900);
  const selHead = `js:[...document.querySelectorAll('${S} *')].find(e => e.textContent.trim() === 'Selected Actions' && e.children.length === 0)`;
  const nb = await p.box(CARD(BEST));
  await snap(p, m, 's13_selected', { clip: await sbClip(p, [nb, await p.box(selHead)].filter(Boolean)), marks: { card: CARD(BEST), head: selHead } });
  // reject a red suggestion
  await p.evalJs(`document.querySelector('${CARD(RED)}').scrollIntoView({ block: 'center' }); true`);
  await sleep(800);
  await p.hover(CARD(RED));
  await sleep(900);
  const rb = await p.box(CARD(RED));
  await snap(p, m, 's13_hover_red', { clip: union([rb], 12), marks: { rej: `[data-testid="reject-${RED}"]`, card: CARD(RED) } });
  await p.click(`[data-testid="reject-${RED}"]`);
  await sleep(2000);
  await p.evalJs(`(${tab('/^Rejected Actions/').slice(3)}).scrollIntoView({ block: 'center' }); true`);
  await sleep(600);
  await p.click(tab('/^Rejected Actions/'));
  await sleep(1500);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await sleep(400);
  const rt = await p.box(tab('/^Rejected Actions/'));
  const rc = await p.box(CARD(RED));
  await snap(p, m, 's13_rejected', { clip: await sbClip(p, [rt, rc].filter(Boolean)), marks: {
    tab: tab('/^Rejected Actions/'), card: CARD(RED), fav: `[data-testid="favorite-${RED}"]`,
  }});
  await p.click(tab('/^Suggested Actions/'));
  await sleep(1000);
  return { fav, rc, cards: await p.evalJs(`[...document.querySelectorAll('${S} div.action-card')].slice(0, 5).map(c => c.getAttribute('data-testid'))`) };
}
