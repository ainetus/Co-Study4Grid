// Step 2 — Load Study, the Context map: overview, border exchanges, the
// interactive legend (types shown on demand, load slider, network layers).
import { loadManifest, snap, byText, tid, union } from '../lib.mjs';
const lab = (re) => `js:[...document.querySelectorAll('${tid('context-map-flow-labels')} text, ${tid('context-map-flow-labels')} *')].find(t => ${re}.test(t.textContent) && t.children.length === 0)`;
async function setRange(p, sel, v) {
  return p.evalJs(`(() => { const i = document.querySelector(${JSON.stringify(sel)}); if (!i) return false;
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(i, ${JSON.stringify(String(v))});
    i.dispatchEvent(new Event('input', { bubbles: true })); i.dispatchEvent(new Event('change', { bubbles: true })); return i.value; })()`);
}
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.click(byText('button', 'Load Study'));
  await p.waitFor(`!!document.querySelector('${tid('contingency-trigger')}') && !!document.querySelector('#n-svg-container svg') && !!document.querySelector('${tid('context-map-zones')}')`, 240000, 500);
  await sleep(3000);
  await p.mouse('mouseMoved', 5, 995, { button: 'none' });
  const marks = {
    tab: tid('tab-button-context'), card: tid('context-map-situation-info'), date: tid('context-map-date'),
    mix: tid('context-map-mix-bar'), paris: tid('context-map-zone-PARIS'), lille: tid('context-map-zone-LILLE'),
    nantes: tid('context-map-zone-NANTES'),
    gb: tid('context-map-badge-GB'), de: tid('context-map-badge-DE'), it: tid('context-map-badge-IT'),
    lblGB: lab('/^2\\D?325/'), lblTransfer: lab('/^2\\D?346/'),
    legend: tid('context-map-legend'), selAll: tid('context-map-filieres-select-all'),
    nuclear: tid('context-map-filiere-nuclear'), hint: tid('context-map-filieres-hint'),
    exportRow: byText(`${tid('context-map-legend')} *`, 'Export'),
    net400: tid('context-map-network-400-toggle'), net225: tid('context-map-network-225-toggle'),
    consign: tid('context-map-consignation-toggle'),
    zoom: '[title="Zoom in"]',
  };
  await snap(p, m, 's02_context', { marks });
  // hover cards: a zone, then a border badge
  for (const [name, sel] of [['s02_tip_zone', tid('context-map-zone-PARIS')], ['s02_tip_badge', tid('context-map-badge-GB')]]) {
    const b = await p.box(sel);
    await p.mouse('mouseMoved', b.x + b.width / 2, b.y + b.height / 2 + (name === 's02_tip_zone' ? 8 : 0), { button: 'none' });
    await sleep(900);
    const t = await p.box(tid('context-map-tooltip'));
    if (t) await snap(p, m, name, { clip: union([t], 8), marks: { tip: tid('context-map-tooltip') } });
    await p.mouse('mouseMoved', 5, 995, { button: 'none' });
    await sleep(400);
  }
  // legend: show the nuclear plants, then keep the loaded sites only
  await p.click(tid('context-map-filiere-nuclear'));
  await sleep(1200);
  await p.waitFor(`!!document.querySelector('${tid('context-map-min-load')}')`, 10000);
  await snap(p, m, 's02_units_all', { marks: { ...marks, slider: tid('context-map-min-load'), count: tid('context-map-sites-count') } });
  await setRange(p, tid('context-map-min-load'), 80);
  await sleep(1500);
  const lg = await p.box(tid('context-map-legend'));
  await snap(p, m, 's02_units', { marks: { ...marks, slider: tid('context-map-min-load'), count: tid('context-map-sites-count'),
    level: tid('context-map-level-key'), minv: tid('context-map-min-load-value') } });
  await snap(p, m, 's02_legend', { clip: { x: lg.x - 8, y: lg.y - 8, width: lg.width + 16, height: lg.height + 16 }, marks: {
    selAll: tid('context-map-filieres-select-all'), unsel: tid('context-map-filieres-unselect-all'),
    nuclear: tid('context-map-filiere-nuclear'), solar: tid('context-map-filiere-solar'),
    slider: tid('context-map-min-load'), count: tid('context-map-sites-count'), level: tid('context-map-level-key'),
    exportRow: byText(`${tid('context-map-legend')} *`, 'Export'),
    net400: tid('context-map-network-400-toggle'), consign: tid('context-map-consignation-toggle'),
  } });
  // network outline
  await p.click(tid('context-map-network-400-toggle'));
  await sleep(2500);
  await snap(p, m, 's02_network', { marks });
  await p.click(tid('context-map-network-400-toggle'));
  await setRange(p, tid('context-map-min-load'), 0);
  await sleep(500);
  await p.click(tid('context-map-filieres-unselect-all'));
  await sleep(1200);
  return { lg, count: await p.evalJs(`document.querySelector('${tid('context-map-sites-count')}')?.textContent || null`) };
}
