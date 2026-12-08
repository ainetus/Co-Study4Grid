// Step 13 (bis) — the Selected Actions list once the choices are made.
import { loadManifest, snap, tid } from '../lib.mjs';
const S = tid('sidebar');
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.evalJs(`document.querySelector('${S}').querySelectorAll('*').forEach(e => { if (e.scrollTop) e.scrollTop = 0; }); true`);
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await sleep(1000);
  const sb = await p.box(S);
  const cards = await p.evalJs(`[...document.querySelectorAll('${S} div.action-card')].map(c => { const r = c.getBoundingClientRect(); return [c.getAttribute('data-testid').slice(12), Math.round(r.y), Math.round(r.height)]; })`);
  await snap(p, m, 's13_selected_list', { clip: { x: 0, y: sb.y, width: sb.width, height: 1000 - sb.y }, marks: {
    retained: `${S} div.action-card[data-testid="action-card-open_coupler_VL_way_1271288345-400"]`,
    pair: `${S} div.action-card[data-testid^="action-card-disco_relation_19874522-400+"]`,
    exp1: `${S} div.action-card[data-testid="action-card-disco_relation_19874522-400"]`,
    exp2: `${S} div.action-card[data-testid^="action-card-user_topo_VL_way_85203486-400"]`,
    exp3: `${S} div.action-card[data-testid^="action-card-user_topo_VL_way_1271288345-400"]`,
  }});
  return cards;
}
