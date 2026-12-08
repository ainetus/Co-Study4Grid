// Step 7b — in the WARANDE 400kV SLD (N-1): stage the opening of the
// MANDAL71WARAN breaker, show the injection editor, simulate the manoeuvre.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const OV = tid('sld-overlay');
const BODY = tid('sld-overlay-body');
const BK = `js:[...document.querySelectorAll('${BODY} svg .sld-breaker')].find(b => b.id.includes('relation_95_5674501'))`;
const FEEDER = `js:[...document.querySelectorAll('${BODY} svg text')].find(t => t.textContent.trim() === 'MANDARINS 400kV')`;
const INJ = `js:[...document.querySelectorAll('${BODY} svg [data-injection-equip="G_way_85203486-400"]')].find(e => e.textContent.trim())`;
const S = tid('sidebar');
const NEWCARD = `js:[...document.querySelectorAll('${S} div.action-card')].find(c => /user_topo_/.test(c.getAttribute('data-testid') || ''))`;
const sub = (k) => tid('sld-tab-' + k);
const clipOf = async (p, extra = []) => union([await p.box(OV), ...extra], 12);
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.mouse('mouseMoved', 1590, 990, { button: 'none' });
  await sleep(500);
  const marks = {
    title: tid('sld-overlay-title'), copy: tid('sld-overlay-copy-id'),
    metric: tid('sld-flow-metric-p'), mode: tid('sld-view-mode-network'),
    subN: sub('n'), subN1: sub('contingency'), subAction: sub('action'),
    close: `${OV} [title="Close"]`, feeder: FEEDER, bk: BK, inj: INJ,
    halo: `js:document.querySelector('${BODY} svg .sld-overloaded, ${BODY} svg [class*="overload"]')`,
  };
  await snap(p, m, 's07_sld_n1', { clip: await clipOf(p), marks });
  // stage the opening of the line breaker
  await p.click(BK);
  await p.waitFor(`!!document.querySelector('${tid('sld-edit-panel')}')`, 30000, 400);
  await sleep(3500);
  await p.mouse('mouseMoved', 1590, 990, { button: 'none' });
  const pan = await p.box(tid('sld-edit-panel'));
  await snap(p, m, 's07_sld_edit', { clip: await clipOf(p, [pan]), marks: {
    ...marks, panel: tid('sld-edit-panel'), simulate: tid('sld-edit-simulate'), reset: tid('sld-edit-reset'),
    change: `[data-testid^="sld-edit-change-"]`, preview: tid('sld-preview-loading'),
  }});
  // the injection editor (looked at, not applied)
  await p.click(INJ);
  await p.waitFor(`!!document.querySelector('${tid('sld-injection-popover')}')`, 10000, 300);
  await sleep(900);
  const pop = await p.box(tid('sld-injection-popover'));
  const inj = await p.box(INJ);
  await snap(p, m, 's07_injection', { clip: union([pop, inj], 14), marks: {
    pop: tid('sld-injection-popover'), input: tid('sld-injection-input'), apply: tid('sld-injection-apply'),
    cancel: tid('sld-injection-cancel'), inj: INJ,
  }});
  await p.click(tid('sld-injection-cancel'));
  await sleep(800);
  // simulate the manoeuvre
  await p.click(tid('sld-edit-simulate'));
  await p.waitFor(`!!(${NEWCARD.slice(3)})`, 120000, 500);
  await p.waitFor(`!!document.querySelector('${BODY} svg') && !/Generating diagram/.test(document.querySelector('${OV}')?.innerText || '')`, 60000, 400);
  await sleep(3500);
  await p.mouse('mouseMoved', 1590, 990, { button: 'none' });
  await sleep(500);
  await snap(p, m, 's07_sld_action', { clip: await clipOf(p), marks: { ...marks, target: `js:document.querySelector('${BODY} svg .sld-highlight-action')` } });
  const sb = await p.box(S);
  const card = await p.box(NEWCARD);
  await snap(p, m, 's07_cards', { clip: { x: 0, y: sb.y, width: sb.width, height: Math.min(1000 - sb.y, Math.max(card.y + card.height + 20 - sb.y, 400)) }, marks: {
    card: NEWCARD, first: `js:[...document.querySelectorAll('${S} div.action-card')].find(c => /MANDAL71PEUP5/.test(c.textContent))`,
  }});
  return { pan, pop, card, id: await p.evalJs(`(${NEWCARD.slice(3)}).getAttribute('data-testid')`), text: await p.evalJs(`(${NEWCARD.slice(3)}).innerText`) };
}
