// Step 4 — pick ATTAQL72MANDA, trigger it, the Context map frames it.
import { loadManifest, snap, tid } from '../lib.mjs';
const OPT = `js:[...document.querySelectorAll('.cs4g-contingency__option')].find(o => o.textContent.includes('relation_5674508-400'))`;
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.click(tid('tab-button-context'));
  await sleep(1500);
  await p.click('.cs4g-contingency__input');
  await p.type('ATTAQL72');
  await p.waitFor(`document.querySelectorAll('.cs4g-contingency__option').length > 0`, 10000);
  await sleep(600);
  // hover the wanted option so it reads as the highlighted one
  await p.hover(OPT);
  await sleep(400);
  const sb = await p.box(tid('sidebar'));
  const menu = await p.box('.cs4g-contingency__menu');
  await snap(p, m, 's04_picker', { clip: { x: 0, y: 64, width: sb.width, height: Math.max(menu.y + menu.height + 24, 300) - 64 }, marks: {
    input: '.cs4g-contingency__control', menu: '.cs4g-contingency__menu', trigger: tid('contingency-trigger'), opt: OPT,
  }});
  await p.click(OPT);
  await sleep(800);
  await p.mouse('mouseMoved', 300, 600, { button: 'none' });
  await snap(p, m, 's04_picked', { clip: { x: 0, y: 64, width: sb.width, height: 190 }, marks: {
    input: '.cs4g-contingency__control', trigger: tid('contingency-trigger'),
  }});
  await p.click(tid('contingency-trigger'));
  await p.waitFor(`!!document.querySelector('${tid('analyze-suggest')}') && !!document.querySelector('#contingency-svg-container svg') && !!document.querySelector('${tid('context-map-highlight-legend')}')`, 180000, 500);
  await sleep(3500);
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await snap(p, m, 's04_context_contingency', { marks: {
    card: tid('context-map-highlight-legend'), focus: tid('context-map-focus'),
    rho: `[data-testid^="context-map-rho-"]`, hl: tid('context-map-highlights'),
    n1tab: tid('tab-button-contingency'), summary: tid('sticky-feed-summary'),
    guess: tid('make-first-guess-button'),
  }});
  return p.evalJs(`document.querySelector('${tid('sticky-feed-summary')}')?.innerText`);
}
