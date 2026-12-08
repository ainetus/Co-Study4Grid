import { loadManifest, snap } from '../lib.mjs';
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.click('[title="Reload a previously saved session"]');
  await sleep(2000);
  const dlg = await p.evalJs(`(() => { const d = [...document.querySelectorAll('[role="dialog"], [class*="modal"]')].find(e => /Reload Session/.test(e.innerText) && e.getClientRects().length); if (!d) return null; const r = d.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, text: d.innerText.slice(0, 500) }; })()`);
  await p.mouse('mouseMoved', 20, 40, { button: 'none' });
  if (dlg) await snap(p, m, 's14_reload', { clip: { x: dlg.x - 12, y: dlg.y - 12, width: dlg.width + 24, height: dlg.height + 24 } });
  await p.evalJs(`(() => { const b = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Cancel' && b.offsetParent); if (b) b.click(); return !!b; })()`);
  await sleep(800);
  return dlg;
}
