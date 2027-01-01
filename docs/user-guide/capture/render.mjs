// Render out/<page>.html to out/<page>.pdf (A4 landscape) through the second Chrome
// (port 9362): node render.mjs guide_print | guide_en_print | guide | guide_en
import { connect, sleep } from './cdp.mjs';
import { writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
const ROOT = fileURLToPath(new URL('..', import.meta.url));   // docs/user-guide/
const page = process.argv[2] || 'guide';   // guide | guide_en
const p = await connect(9362);
await p.navigate('file://' + ROOT + 'out/' + page + '.html');
await p.waitFor(`document.fonts.status === 'loaded' && [...document.images].every(i => i.complete && i.naturalWidth > 0)`, 60000, 300);
await sleep(800);
const fonts = await p.evalJs(`['Barlow Condensed','Source Sans 3','JetBrains Mono'].map(f => f + ':' + document.fonts.check('16px "' + f + '"'))`);
// overflow check: any element inside .notes / .figs sticking out of its page
const over = await p.evalJs(`(() => { const bad = [];
  document.querySelectorAll('.page').forEach((pg, i) => { const r = pg.getBoundingClientRect();
    pg.querySelectorAll('.notes, .shot, .ov-notes, .tree, .agrid, .gloss, .gi, .endnote, .bus').forEach(el => { const b = el.getBoundingClientRect();
      if (b.bottom > r.bottom - 0.5 || b.right > r.right + 0.5) bad.push({ page: i + 1, cls: el.className, over: Math.round(b.bottom - r.bottom) }); });
    pg.querySelectorAll('.notes').forEach(n => { if (n.scrollHeight > n.clientHeight + 1) bad.push({ page: i + 1, cls: 'notes-overflow', by: n.scrollHeight - n.clientHeight }); });
    pg.querySelectorAll('.acard, .xcol').forEach(n => { if (n.scrollHeight > n.clientHeight + 1) bad.push({ page: i + 1, cls: n.className + '-overflow', by: n.scrollHeight - n.clientHeight }); });
    pg.querySelectorAll('.pinned, .farrow, .xbody').forEach(el => { const b = el.getBoundingClientRect(); const f = pg.querySelector('.foot').getBoundingClientRect();
      if (b.bottom > f.top + 0.5) bad.push({ page: i + 1, cls: el.className, overFooter: Math.round(b.bottom - f.top) }); });
  }); return bad; })()`);
// Read in parts: the whole PDF is more than Node's WebSocket takes in one message.
const { stream } = await p.send('Page.printToPDF', { landscape: true, printBackground: true, preferCSSPageSize: true, marginTop: 0, marginBottom: 0, marginLeft: 0, marginRight: 0, transferMode: 'ReturnAsStream' });
const parts = [];
for (let eof = false; !eof;) {
  const part = await p.send('IO.read', { handle: stream, size: 1 << 20 });
  parts.push(Buffer.from(part.data, part.base64Encoded ? 'base64' : 'utf8'));
  eof = part.eof;
}
await p.send('IO.close', { handle: stream });
await writeFile(ROOT + 'out/' + page + '.pdf', Buffer.concat(parts));
console.log(JSON.stringify({ fonts, over }, null, 1));
p.close();
