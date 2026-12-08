// Minimal Chrome DevTools Protocol client (Node >= 22: global WebSocket +
// fetch, no npm dependency). Connects to an already running Chrome started
// with --remote-debugging-port and drives its first page target.
import { writeFile } from 'node:fs/promises';

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function connect(port = 9361) {
  let target;
  for (let i = 0; i < 60 && !target; i++) {
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page' && t.webSocketDebuggerUrl);
    } catch { /* chrome not up yet */ }
    if (!target) await sleep(500);
  }
  if (!target) throw new Error(`no page target on port ${port}`);

  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.addEventListener('open', res, { once: true });
    ws.addEventListener('error', () => rej(new Error('ws error')), { once: true });
  });
  let id = 0;
  const pending = new Map();
  const listeners = new Map();
  ws.addEventListener('message', (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { resolve, reject } = pending.get(msg.id);
      pending.delete(msg.id);
      if (msg.error) reject(new Error(JSON.stringify(msg.error)));
      else resolve(msg.result);
    } else if (msg.method && listeners.has(msg.method)) {
      for (const fn of listeners.get(msg.method)) fn(msg.params);
    }
  });
  const send = (method, params = {}) => new Promise((resolve, reject) => {
    const mid = ++id;
    pending.set(mid, { resolve, reject });
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const on = (method, fn) => {
    if (!listeners.has(method)) listeners.set(method, []);
    listeners.get(method).push(fn);
  };

  await send('Runtime.enable');
  await send('Page.enable');

  const evalJs = async (expr, awaitPromise = true) => {
    const res = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise });
    if (res.exceptionDetails) {
      const d = res.exceptionDetails;
      throw new Error('eval: ' + (d.exception?.description || d.text));
    }
    return res.result.value;
  };

  // Bounding box (CSS px) of the first element matching a selector, or of
  // an element found by a JS expression returning it.
  const box = async (sel) => {
    const finder = sel.startsWith('js:') ? sel.slice(3) : `document.querySelector(${JSON.stringify(sel)})`;
    return evalJs(`(() => { const el = ${finder}; if (!el) return null;
      const r = el.getBoundingClientRect(); return { x: r.x, y: r.y, width: r.width, height: r.height }; })()`);
  };

  const waitFor = async (expr, timeout = 60000, every = 250) => {
    const t0 = Date.now();
    for (;;) {
      let ok = false;
      try { ok = await evalJs(expr); } catch { ok = false; }
      if (ok) return ok;
      if (Date.now() - t0 > timeout) throw new Error(`timeout waiting for: ${expr.slice(0, 160)}`);
      await sleep(every);
    }
  };

  const mouse = async (type, x, y, extra = {}) =>
    send('Input.dispatchMouseEvent', { type, x, y, button: 'left', ...extra });

  const clickAt = async (x, y, clickCount = 1) => {
    await mouse('mouseMoved', x, y, { button: 'none' });
    for (let c = 1; c <= clickCount; c++) {
      await mouse('mousePressed', x, y, { clickCount: c });
      await mouse('mouseReleased', x, y, { clickCount: c });
    }
  };

  const center = async (sel) => {
    const b = await box(sel);
    if (!b) throw new Error(`no element for ${sel}`);
    return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
  };

  const click = async (sel, clickCount = 1) => {
    const { x, y } = await center(sel);
    await clickAt(x, y, clickCount);
  };
  const hover = async (sel) => {
    const { x, y } = await center(sel);
    await mouse('mouseMoved', x, y, { button: 'none' });
  };
  const wheel = async (x, y, deltaY) =>
    send('Input.dispatchMouseEvent', { type: 'mouseWheel', x, y, deltaX: 0, deltaY });

  const type = async (text) => send('Input.insertText', { text });
  const KEYS = {
    Enter: { code: 'Enter', windowsVirtualKeyCode: 13, text: '\r' },
    Escape: { code: 'Escape', windowsVirtualKeyCode: 27 },
    Tab: { code: 'Tab', windowsVirtualKeyCode: 9 },
    ArrowDown: { code: 'ArrowDown', windowsVirtualKeyCode: 40 },
    ArrowUp: { code: 'ArrowUp', windowsVirtualKeyCode: 38 },
    Backspace: { code: 'Backspace', windowsVirtualKeyCode: 8 },
  };
  const key = async (name) => {
    const k = KEYS[name] || { code: name };
    await send('Input.dispatchKeyEvent', { type: 'keyDown', key: name, ...k });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: name, ...k });
  };

  // Screenshot of the viewport, or of a CSS-px clip; saved as PNG.
  const shot = async (file, clip) => {
    const params = { format: 'png' };
    if (clip) params.clip = { ...clip, scale: 1 };
    const { data } = await send('Page.captureScreenshot', params);
    await writeFile(file, Buffer.from(data, 'base64'));
    return file;
  };

  const navigate = async (url) => {
    const loaded = new Promise((r) => on('Page.loadEventFired', r));
    await send('Page.navigate', { url });
    await loaded;
  };

  const close = () => ws.close();

  return { send, on, evalJs, box, waitFor, clickAt, click, hover, wheel, type, key, shot, navigate, mouse, close };
}
