// Step 10c — the pins on the overflow graph (framed on Mandarins–Warande) and
// the card a pin opens.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const G = tid('overflow-geo-view');
const PIN = (id) => `${G} g.nad-action-overview-pin[data-action-id="${id}"]`;
const HEAD = (id) => `${PIN(id)} g.cs4g-pin-offset`;
const BEST = 'open_coupler_VL_way_1271288345-400';
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.mouse('mouseMoved', 1590, 995, { button: 'none' });
  await sleep(600);
  const marks = {
    best: HEAD(BEST), expert1: HEAD('disco_relation_19874522-400'),
    expert2: `${G} g.nad-action-overview-pin[data-action-id^="user_topo_VL_way_85203486-400"] g.cs4g-pin-offset`,
    expert3: `${G} g.nad-action-overview-pin[data-action-id^="user_topo_VL_way_1271288345-400"] g.cs4g-pin-offset`,
    overflowCut: `${G} g.nad-action-overview-pin[data-action-id^="disco_relation_5674501"] g.cs4g-pin-offset`,
    gb: HEAD('load_shedding_X_GB_way_1271288345-400'),
    layers: tid('overflow-geo-layers'), counter: tid('overview-pin-counter'), pinsToggle: tid('overflow-geo-pins-toggle'),
  };
  await snap(p, m, 's10_geo_pins', { marks });
  const h = await p.box(HEAD(BEST));
  await p.clickAt(h.x + h.width / 2, h.y + h.height * 0.4);
  await sleep(1800);
  const found = await p.evalJs(`[...document.querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid')).filter(t => /popover|overview-card|pin-card/i.test(t))`);
  const sel = found.length ? tid(found[0]) : null;
  const pop = sel ? await p.box(sel) : null;
  if (pop) await snap(p, m, 's10_pin_popover', { clip: union([pop, h], 14), marks: { pop: sel, pin: HEAD(BEST) } });
  await p.key('Escape');
  await sleep(800);
  return { h, found, pop };
}
