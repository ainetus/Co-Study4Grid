// Step 1 — boot on the situation network, header + the three Settings tabs.
import { loadManifest, snap, byText, tid } from '../lib.mjs';
const APP = process.env.GUIDE_APP_URL || 'http://127.0.0.1:8011/';
const DLG = tid('settings-dialog');
const dlgClip = async (p) => { const d = await p.box(DLG); return { x: d.x - 12, y: d.y - 12, width: d.width + 24, height: d.height + 24 }; };
export default async function (p, { sleep }) {
  const m = await loadManifest();
  await p.navigate(APP);
  // the guide is in the light theme, whatever the theme of the machine
  await p.evalJs(`localStorage.clear(); sessionStorage.clear(); localStorage.setItem('cs4g-theme', 'light'); true`);
  await p.navigate(APP);
  await p.waitFor(`document.querySelector('${tid('header-network-path-input')}')?.value?.length > 0`, 30000);
  await sleep(1500);
  await p.mouse('mouseMoved', 700, 600, { button: 'none' });
  await snap(p, m, 's01_boot', { marks: {
    path: tid('header-network-path-input'),
    picker: `js:document.querySelector('${tid('header-network-path-input')}').parentElement.querySelector('button')`,
    load: byText('button', 'Load Study'),
    save: `[title="Save session results to JSON"]`,
    reload: `[title="Reload a previously saved session"]`,
    theme: tid('header-theme-toggle'),
    settings: `[title="Settings"]`,
    notices: tid('notices-pill'),
  }});
  await p.click('[title="Settings"]');
  await p.waitFor(`!!document.querySelector('${DLG}')`, 10000);
  await sleep(800);
  await snap(p, m, 's01_settings_paths', { clip: await dlgClip(p), marks: {
    tabs: byText(`${DLG} button`, 'Paths', true),
    net: '#networkPathInput', act: '#actionPathInput', lay: '#layoutPathInput',
    out: `js:[...document.querySelectorAll('${DLG} input')].find(i => /sessions/.test(i.value))`,
    apply: byText(`${DLG} button`, 'Apply', true),
  }});
  await p.click(byText(`${DLG} button`, 'Recommender', true));
  await sleep(800);
  await snap(p, m, 's01_settings_reco', { clip: await dlgClip(p), marks: {
    model: '#recommenderModelSelect',
    first: `js:document.querySelector('#requireFirstGuess').parentElement.parentElement`,
  }});
  await p.click(byText(`${DLG} button`, 'Configurations', true));
  await sleep(800);
  await snap(p, m, 's01_settings_conf', { clip: await dlgClip(p), marks: { mf: '#monitoringFactor' } });
  await p.key('Escape');
  await sleep(500);
  return 'boot ok';
}
