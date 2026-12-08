// Exploration of the new scenario (no screenshot): node run.mjs steps/x_probe.mjs <stage>
import { byText, tid } from '../lib.mjs';
const APP = process.env.GUIDE_APP_URL || 'http://127.0.0.1:8011/';
export default async function (p, { sleep, args }) {
  const stage = args[0];
  if (stage === 'boot') {
    await p.navigate(APP);
    await p.evalJs(`localStorage.clear(); sessionStorage.clear(); true`);
    await p.navigate(APP);
    await p.waitFor(`document.querySelector('${tid('header-network-path-input')}')?.value?.length > 0`, 30000);
    await sleep(1000);
    const path = await p.evalJs(`document.querySelector('${tid('header-network-path-input')}').value`);
    const t0 = Date.now();
    await p.click(byText('button', 'Load Study'));
    await p.waitFor(`!!document.querySelector('${tid('contingency-trigger')}') && !!document.querySelector('#n-svg-container svg') && !!document.querySelector('${tid('context-map-zones')}')`, 240000, 500);
    await sleep(2500);
    return { path, loadMs: Date.now() - t0, vp: await p.evalJs(`[innerWidth, innerHeight]`),
      ctx: await p.evalJs(`[...document.querySelectorAll('${tid('context-map')} [data-testid]')].map(e => e.getAttribute('data-testid')).filter((v, i, a) => a.indexOf(v) === i).slice(0, 120)`) };
  }
  if (stage === 'cont') {
    await p.click('.cs4g-contingency__input');
    await p.type('ATTAQL72');
    await p.waitFor(`document.querySelectorAll('.cs4g-contingency__option').length > 0`, 10000);
    await sleep(500);
    const opts = await p.evalJs(`[...document.querySelectorAll('.cs4g-contingency__option')].map(o => o.textContent)`);
    await p.click(`js:[...document.querySelectorAll('.cs4g-contingency__option')].find(o => o.textContent.includes('relation_5674508-400'))`);
    await sleep(500);
    const t0 = Date.now();
    await p.click(tid('contingency-trigger'));
    await p.waitFor(`!!document.querySelector('${tid('analyze-suggest')}') && !!document.querySelector('#contingency-svg-container svg')`, 180000, 500);
    await sleep(2500);
    return { opts, n1Ms: Date.now() - t0, summary: await p.evalJs(`document.querySelector('${tid('sticky-feed-summary')}')?.innerText`),
      firstGuess: await p.evalJs(`!!document.querySelector('${tid('make-first-guess-button')}')`) };
  }
  if (stage === 'manual') {
    await p.click(tid('make-first-guess-button'));
    await sleep(1500);
    const info = await p.evalJs(`(() => { const d = document.querySelector('${tid('manual-selection-wide')}') || document.querySelector('[data-testid*="manual"]');
      return { tids: [...document.querySelectorAll('[data-testid]')].map(e => e.getAttribute('data-testid')).filter(t => /manual|search|score|chip|filter/i.test(t)).slice(0, 60),
               text: d ? d.innerText.slice(0, 2500) : document.body.innerText.slice(0, 1500) }; })()`);
    return info;
  }
  if (stage === 'search') {
    // args[1] = query
    const q = args[1];
    const inp = await p.evalJs(`(() => { const i = [...document.querySelectorAll('input')].find(i => /search|Search/.test(i.placeholder || '')); if (!i) return null; i.focus(); return i.placeholder; })()`);
    await p.evalJs(`(() => { const i = document.activeElement; const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ''); i.dispatchEvent(new Event('input', { bubbles: true })); return true; })()`);
    await p.type(q);
    await sleep(1200);
    return { inp, text: await p.evalJs(`(document.querySelector('${tid('manual-selection-wide')}') || document.body).innerText.slice(0, 3000)`) };
  }
  if (stage === 'analyze') {
    await p.key('Escape');
    const t0 = Date.now();
    await p.click(tid('analyze-suggest'));
    await p.waitFor(`!!document.querySelector('${tid('display-prioritized-actions')}')`, 900000, 1000);
    const t1 = Date.now() - t0;
    await sleep(1500);
    await p.click(tid('display-prioritized-actions'));
    await sleep(3000);
    return { analysisMs: t1, cards: await p.evalJs(`[...document.querySelectorAll('[data-testid^="action-card-"]')].filter(c => /^action-card-[^]*$/.test(c.getAttribute('data-testid')) && c.querySelector('[data-testid$="-loading"]')).map(c => c.getAttribute('data-testid').slice(12) + ' :: ' + c.innerText.replace(/\\n+/g, ' | ').slice(0, 260))`) };
  }
  if (stage === 'eval') return p.evalJs(args[1]);
  if (stage === 'shot') { await p.shot(args[1]); return args[1]; }
  if (stage === 'click') { await p.click(args[1], +(args[2] || 1)); await sleep(+(args[3] || 800)); return 'ok'; }
  throw new Error('unknown stage ' + stage);
}
