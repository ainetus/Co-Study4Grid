// Step 9a — Analyze & Suggest from the sidebar: before, running, done.
import { loadManifest, snap, tid, union } from '../lib.mjs';
const S = tid('sidebar');
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  // scroll the feed so the analysis block is in view
  await p.evalJs(`document.querySelector('${tid('analyze-suggest')}').scrollIntoView({ block: 'center' }); true`);
  await sleep(800);
  const sb = await p.box(S);
  const a = await p.box(tid('analyze-suggest'));
  const tabs = await p.box(`js:[...document.querySelectorAll('${S} button')].find(b => /^Suggested Actions/.test(b.textContent.trim()))`);
  const clip = { x: 0, y: Math.max(sb.y, tabs.y - 14), width: sb.width, height: a.y + a.height + 64 - Math.max(sb.y, tabs.y - 14) };
  const marks = {
    tabs: `js:[...document.querySelectorAll('${S} button')].find(b => /^Suggested Actions/.test(b.textContent.trim()))`,
    rejected: `js:[...document.querySelectorAll('${S} button')].find(b => /^Rejected Actions/.test(b.textContent.trim()))`,
    lines: `js:document.querySelector('input[placeholder="Add line ID…"]')`,
    linesHelp: `js:document.querySelector('input[placeholder="Add line ID…"]')?.closest('div')?.parentElement?.querySelector('[title], span')`,
    model: '#analyzeRecommenderModel', analyze: tid('analyze-suggest'),
  };
  await snap(p, m, 's09_before', { clip, marks });
  await p.click(tid('analyze-suggest'));
  await sleep(700);
  await snap(p, m, 's09_running', { clip, marks: { analyze: tid('analyze-suggest'), cancel: tid('cancel-analysis') } });
  await p.waitFor(`!!document.querySelector('${tid('display-prioritized-actions')}')`, 900000, 500);
  await sleep(2500);
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await p.evalJs(`document.querySelector('${tid('display-prioritized-actions')}').scrollIntoView({ block: 'center' }); true`);
  await sleep(800);
  const d = await p.box(tid('display-prioritized-actions'));
  const clip2 = { x: 0, y: Math.max(sb.y, d.y - 260), width: sb.width, height: Math.min(1000, d.y + d.height + 80) - Math.max(sb.y, d.y - 260) };
  await snap(p, m, 's09_done', { clip: clip2, marks: { show: tid('display-prioritized-actions'), found: tid('prioritized-actions-found') } });
  await snap(p, m, 's09_done_full', { marks: { show: tid('display-prioritized-actions'), tab: tid('tab-button-overflow') } });
  return {
    active: await p.evalJs(`[...document.querySelectorAll('[data-testid^="tab-button-"]')].filter(b => b.getAttribute('data-tab-active') === 'true').map(b => b.getAttribute('data-testid'))`),
    found: await p.evalJs(`document.querySelector('${tid('prioritized-actions-found')}')?.textContent`),
  };
}
