const puppeteer = require('puppeteer-core');
const fs = require('fs');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/tests/harness.html');
  const out = await p.evaluate(async () => {
    const f = new File([await (await fetch('/out-real/masr.pdf')).blob()], 'masr.pdf');
    const r = await FF.tools.extractImages(f, { minSide: 0 });
    const ab = new Uint8Array(await r.blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
    return { count: r.count, skipped: r.skipped, size: r.blob.size, b64: btoa(s) };
  });
  fs.writeFileSync('/tmp/masr-images.zip', Buffer.from(out.b64, 'base64'));
  delete out.b64;
  console.log(JSON.stringify(out));
  await b.close();
})();
