// Organize with real HTML5 drag events (the page uses dragstart/drop, not pointer moves).
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/ffrt2';
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1100, height: 1400 });
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.setDragInterception(true);
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });
  await p.evaluate(async () => {
    document.querySelector('.tab[data-tool="organize"]').click();
    const inp = document.getElementById('toolFile');
    inp.setAttribute('data-for', 'organize');
    const blob = await (await fetch('/out-real/arxiv.pdf')).blob();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'arxiv.pdf', { type: 'application/pdf' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForFunction(() => document.querySelectorAll('#orgGrid > *').length > 3, { timeout: 40000 });
  await sleep(1500);
  const order = () => p.$$eval('#orgGrid > *', els => els.map(e => e.getAttribute('data-src')).slice(0, 5));
  console.log('before', JSON.stringify(await order()));
  const items = await p.$$('#orgGrid > *');
  await items[0].dragAndDrop(items[3]);
  await sleep(800);
  console.log('after', JSON.stringify(await order()));
  await p.screenshot({ path: '/downloads/ui-organize.png' });
  await p.evaluate(() => document.querySelector('[data-run="organize"]').click());
  for (let i = 0; i < 20; i++) { await sleep(1000); const ok = await p.evaluate(() => !!document.querySelector('[data-res="organize"] a[download]')); if (ok) break; }
  const res = await p.evaluate(async () => {
    const a = document.querySelector('[data-res="organize"] a[download]');
    if (!a) return { err: document.querySelector('[data-res="organize"]').innerText.slice(0, 200) };
    const blob = await (await fetch(a.href)).blob();
    const ab = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
    return { b64: btoa(s), label: a.getAttribute('download'), text: document.querySelector('[data-res="organize"]').innerText.replace(/\n/g, ' ') };
  });
  if (res.b64) { fs.writeFileSync(path.join(OUT, 'organize-dragged.pdf'), Buffer.from(res.b64, 'base64')); console.log('organize:', res.label, '|', res.text.slice(0, 140)); }
  else console.log('organize err:', res.err);
  await b.close();
})();
