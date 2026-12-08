// Run one step module against the running Chrome: node run.mjs steps/foo.mjs
import { connect, sleep } from './cdp.mjs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const page = await connect(+(process.env.CDP_PORT || 9361));
const mod = await import(pathToFileURL(resolve(process.argv[2])).href + '?t=' + Date.now());
try {
  const out = await mod.default(page, { sleep, args: process.argv.slice(3) });
  if (out !== undefined) console.log(typeof out === 'string' ? out : JSON.stringify(out, null, 1));
} finally {
  page.close();
}
