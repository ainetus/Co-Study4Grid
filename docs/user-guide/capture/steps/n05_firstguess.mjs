// Step 6 — the expert's first guess from the catalogue: "Make a first guess",
// search "MANDA", simulate the opening of MANDAL71PEUP5.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const S = tid('sidebar');
const ROW = `js:[...document.querySelectorAll('${tid('manual-selection-dropdown')} [data-testid^="action-card-"], ${tid('manual-selection-dropdown')} [data-testid^="action-name-"]')].map(e => e.closest('[data-testid^="action-card-"]') || e).find(e => /Branch - MANDAL71PEUP5/.test(e.textContent))`;
const CARD = `js:[...document.querySelectorAll('${S} div.action-card')].find(c => /MANDAL71PEUP5/.test(c.textContent))`;
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  const sb = await p.box(S);
  const a = await p.box(tid('analyze-suggest'));
  const sideMarks = {
    guess: tid('make-first-guess-button'),
    manual: `js:[...document.querySelectorAll('${S} button')].find(b => /Manual Selection/.test(b.textContent))`,
    combine: `js:[...document.querySelectorAll('${S} button')].find(b => /Combine/.test(b.textContent))`,
    selected: `js:[...document.querySelectorAll('${S} *')].find(e => e.textContent.trim() === 'Selected Actions' && e.children.length === 0)`,
    tabs: `js:[...document.querySelectorAll('${S} button')].find(b => /^Suggested Actions/.test(b.textContent.trim()))`,
    lines: `js:document.querySelector('input[placeholder="Add line ID…"]')?.closest('div')`,
    model: '#analyzeRecommenderModel', analyze: tid('analyze-suggest'), summary: tid('sticky-feed-summary'),
  };
  await snap(p, m, 's06_side_before', { clip: { x: 0, y: sb.y, width: sb.width, height: a.y + a.height + 70 - sb.y }, marks: sideMarks });
  await p.click(tid('make-first-guess-button'));
  await p.waitFor(`!!document.querySelector('${tid('manual-selection-dropdown')}')`, 15000);
  await sleep(1200);
  await p.type('MANDA');
  await sleep(1500);
  const dd = await p.box(tid('manual-selection-dropdown'));
  await p.hover(ROW);
  await sleep(500);
  await snap(p, m, 's06_search', { clip: union([dd, { x: 0, y: sb.y, width: sb.width, height: 10 }], 0), marks: {
    input: `js:document.querySelector('${tid('manual-selection-dropdown')} input')`,
    rings: `js:document.querySelector('${tid('manual-selection-dropdown')} [data-testid="sidebar-action-filters"]') || document.querySelector('${tid('manual-selection-dropdown')}').querySelector('div')`,
    typeRing: `js:document.querySelector('${tid('manual-selection-dropdown')} [data-testid="sidebar-filter-type-disco"]')`,
    manualId: `js:[...document.querySelectorAll('${tid('manual-selection-dropdown')} *')].find(e => /Simulate manual ID/.test(e.textContent) && e.children.length <= 2)`,
    row: ROW,
  }});
  await p.click(ROW);
  await p.waitFor(`!!(${CARD.slice(3)})`, 120000, 500);
  await sleep(2500);
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await sleep(500);
  const card = await p.box(CARD);
  await snap(p, m, 's06_card', { clip: { x: 0, y: sb.y, width: sb.width, height: Math.max(card.y + card.height + 30 - sb.y, 360) }, marks: {
    card: CARD, selected: sideMarks.selected,
    sev: `js:(${CARD.slice(3)}).querySelector('[data-testid$="-severity"]')`,
    loading: `js:(${CARD.slice(3)}).querySelector('[data-testid$="-loading"]')`,
  }});
  return { dd, card, id: await p.evalJs(`(${CARD.slice(3)}).getAttribute('data-testid')`), text: await p.evalJs(`(${CARD.slice(3)}).innerText`) };
}
