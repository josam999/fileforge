const puppeteer = require('puppeteer-core');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('console', m => console.log('LOG', m.text()));
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/tests/harness.html');
  const out = await p.evaluate(async () => {
    const f = new File([await (await fetch('/out-real/masr.pdf')).blob()], 'masr.pdf');
    try { const r = await FF.tools.extractImages(f, { minSide: 0 }); return { count: r.count, skipped: r.skipped, name: r.name, size: r.blob.size }; }
    catch (e) { return { err: String(e.message) }; }
  });
  console.log(JSON.stringify(out));
  await b.close();
})();
