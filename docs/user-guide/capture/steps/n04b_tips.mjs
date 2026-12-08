// Step 5 (bis) — the overloads popover and the hover card of the overloaded line.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const LBL = `js:[...document.querySelectorAll('[data-testid="branch-label-layer"] g.branch-label')].find(g => g.getClientRects().length && g.textContent.trim() === '1874')`;
export default async function (p, { sleep, args }) {
  const m = await loadManifest();
  const out = {};
  await p.hover(tid('sidebar-summary-overloads-bubble'));
  await sleep(1200);
  let pop = await p.box(tid('overload-info-popover'));
  if (!pop) { await p.click(tid('sidebar-summary-overloads-bubble')); await sleep(1200); pop = await p.box(tid('overload-info-popover')); }
  const sum = await p.box(tid('sticky-feed-summary'));
  if (pop) await snap(p, m, 's05_popover', { clip: union([pop, sum], 10), marks: { pop: tid('overload-info-popover'), bubble: tid('sidebar-summary-overloads-bubble') } });
  out.pop = pop;
  await p.mouse('mouseMoved', 1300, 950, { button: 'none' });
  await sleep(800);
  if (await p.box(tid('overload-info-popover'))) { await p.key('Escape'); await sleep(500); }
  const lbl = await p.box(LBL);
  out.lbl = lbl;
  const [ox, oy] = (args.length ? args : ['32', '-7']).map(Number);
  if (lbl) {
    const cx = lbl.x + lbl.width / 2, cy = lbl.y + lbl.height / 2;
    for (const k of [0.9, 1]) { await p.mouse('mouseMoved', cx + ox * k, cy + oy * k, { button: 'none' }); await sleep(350); }
    await sleep(900);
    const tip = await p.box(tid('branch-tooltip'));
    out.tip = tip;
    if (tip) await snap(p, m, 's05_branch_tip', { clip: union([tip, lbl], 24), marks: { tip: tid('branch-tooltip') } });
  }
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  return out;
}
