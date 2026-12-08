// Deterministic framing of a NAD view: Unzoom (full extent), one drag that
// brings the wanted centre to the middle, then "+" clicks (fixed 0.8 factor
// around the centre) until the width is reached.
const vis = (sel) => `js:[...document.querySelectorAll(${JSON.stringify(sel)})].find(e => e.getClientRects().length && e.offsetParent !== null)`;
export async function frameTo(p, sleep, cont, cx, cy, width) {
  const read = () => p.evalJs(`(() => { const s = document.querySelector('${cont} svg'); const vb = s.getAttribute('viewBox').split(/\\s+/).map(Number);
    const r = document.querySelector('${cont}').getBoundingClientRect(); return { vb, r: { x: r.x, y: r.y, w: r.width, h: r.height } }; })()`);
  await p.click(`js:[...document.querySelectorAll('button')].find(b => /Unzoom/.test(b.textContent) && b.offsetParent)`);
  await sleep(1800);
  let { vb, r } = await read();
  const scale = Math.min(r.w / vb[2], r.h / vb[3]);
  const cur = { x: vb[0] + vb[2] / 2, y: vb[1] + vb[3] / 2 };
  const dx = (cur.x - cx) * scale, dy = (cur.y - cy) * scale;
  const x0 = r.x + r.w / 2, y0 = r.y + r.h / 2;
  // drag in pieces so none leaves the container
  const steps = Math.ceil(Math.max(Math.abs(dx) / (r.w * 0.4), Math.abs(dy) / (r.h * 0.4), 1));
  for (let s = 0; s < steps; s++) {
    const ex = x0 + dx / steps, ey = y0 + dy / steps;
    await p.mouse('mouseMoved', x0, y0, { button: 'none' });
    await p.mouse('mousePressed', x0, y0, { clickCount: 1 });
    for (let i = 1; i <= 14; i++) await p.mouse('mouseMoved', x0 + (ex - x0) * i / 14, y0 + (ey - y0) * i / 14, { buttons: 1 });
    await p.mouse('mouseReleased', ex, ey, { clickCount: 1 });
    await sleep(1200);
  }
  ({ vb } = await read());
  let w = vb[2];
  while (w * 0.8 >= width * 0.98) {
    await p.click(vis('button[title="Zoom In"]'));
    await sleep(1300);
    w *= 0.8;
  }
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  await sleep(1200);
  return (await read()).vb;
}
