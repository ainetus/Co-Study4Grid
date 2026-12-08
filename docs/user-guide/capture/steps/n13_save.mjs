import { loadManifest, snap, tid, union } from '../lib.mjs';
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.click('[title="Save session results to JSON"]');
  await p.waitFor(`!!document.querySelector('${tid('notification-success')}') || !!document.querySelector('${tid('notification-error')}')`, 60000, 400);
  await sleep(600);
  const t = await p.box(`js:document.querySelector('${tid('notification-success')}') || document.querySelector('${tid('notification-error')}')`);
  const toastText = await p.evalJs(`(document.querySelector('${tid('notification-success')}') || document.querySelector('${tid('notification-error')}')).innerText`);
  const save = await p.box('[title="Save session results to JSON"]');
  await p.mouse('mouseMoved', 20, 40, { button: 'none' });
  // the toast prints the session's absolute path: it is read, never captured
  await sleep(4500);
  await p.click('[title="Reload a previously saved session"]');
  await sleep(2000);
  const dlg = await p.evalJs(`(() => { const d = [...document.querySelectorAll('[role="dialog"], [class*="modal"]')].find(e => /Reload Session/.test(e.innerText) && e.getClientRects().length); if (!d) return null; const r = d.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height, text: d.innerText.slice(0, 500) }; })()`);
  if (dlg) await snap(p, m, 's14_reload', { clip: { x: dlg.x - 12, y: dlg.y - 12, width: dlg.width + 24, height: dlg.height + 24 } });
  return { toastText, dlg, save };
}
