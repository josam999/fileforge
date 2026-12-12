const puppeteer = require('puppeteer-core');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/tests/harness.html');
  const r = await p.evaluate(async () => {
    const blob = await (await fetch('/out-real/huge200.pdf')).blob();
    const f = new File([blob], 'huge200.pdf', { type: 'application/pdf' });
    const t0 = performance.now();
    try {
      const pv = await FF.tools.pagePreview(f, 0, 300);
      return { ok: true, w: pv.width, h: pv.height, ms: Math.round(performance.now() - t0) };
    } catch (e) { return { ok: false, err: String(e.message).slice(0, 120), ms: Math.round(performance.now() - t0) }; }
  }).catch(e => ({ crashed: String(e.message).slice(0, 100) }));
  console.log('pagePreview on 206MB:', JSON.stringify(r));
  const alive = await p.evaluate(() => document.title).catch(() => 'DEAD');
  console.log('alive:', alive);
  await b.close();
})();
