// A real 206 MB PDF: does the app take it, and does it fail or die?
const puppeteer = require('puppeteer-core');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu', '--js-flags=--max-old-space-size=4096'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  p.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text().slice(0, 100)); });
  await p.goto('http://localhost:8123/tests/harness.html');
  const res = await p.evaluate(async () => {
    const t0 = performance.now();
    const blob = await (await fetch('/out-real/huge200.pdf')).blob();
    const f = new File([blob], 'huge200.pdf', { type: 'application/pdf' });
    const out = { size: f.size, fetchMs: Math.round(performance.now() - t0) };
    try {
      const r = await FF.convert(f, 'txt');
      out.ok = true; out.name = r.name; out.out = r.blob.size;
    } catch (e) { out.ok = false; out.err = String(e.message || e).slice(0, 160); }
    out.totalMs = Math.round(performance.now() - t0);
    return out;
  }).catch(e => ({ crashed: String(e.message).slice(0, 120) }));
  console.log(JSON.stringify(res));
  // is the page still alive?
  const alive = await p.evaluate(() => document.title).catch(() => 'DEAD');
  console.log('page alive:', alive);
  await b.close();
})();
