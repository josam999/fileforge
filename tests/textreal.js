// Real-file checks for the text page numbers, the text watermark and image extraction.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/ffrt';
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  p.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
  await p.goto('http://localhost:8123/tests/harness.html');

  const res = await p.evaluate(async () => {
    const out = [];
    const get = async n => new File([await (await fetch('/out-real/' + n)).blob()], n);
    const b64 = async blob => {
      const ab = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
      return btoa(s);
    };
    const T = FF.tools;
    async function run(label, fn) {
      const t0 = performance.now();
      try {
        const r = await fn();
        const o = { label, ok: true, name: r && r.name, size: r && r.blob ? r.blob.size : null, note: r && r.note, count: r && r.count, pages: r && r.pages, skipped: r && r.skipped, ms: Math.round(performance.now() - t0) };
        if (r && r.blob) o.b64 = await b64(r.blob);
        out.push(o);
      } catch (e) { out.push({ label, ok: false, err: String(e.message || e) }); }
    }
    const ar = await get('arwiki.pdf');
    const arx = await get('arxiv.pdf');
    await run('numbers-ar-n-of-total', () => T.addPageNumbers(ar, { style: 'n-of-total', arabicDigits: true, position: 'bottom-center' }));
    await run('numbers-en-n', () => T.addPageNumbers(ar, { style: 'n', arabicDigits: false, position: 'bottom-right', size: 14 }));
    await run('numbers-dash-top', () => T.addPageNumbers(arx, { style: 'dash', position: 'top-left' }));
    await run('watermark-ar', () => T.addWatermark(ar, { text: 'مسودة - نسخة غير نهائية', opacity: 0.2, size: 56 }));
    await run('watermark-en', () => T.addWatermark(arx, { text: 'DRAFT', opacity: 0.25, size: 90 }));
    await run('extract-arxiv', () => T.extractImages(arx, { minSide: 0 }));
    await run('extract-arwiki', () => T.extractImages(ar, { minSide: 0 }));
    return out;
  });

  for (const r of res) {
    if (r.b64) {
      fs.writeFileSync(path.join(OUT, r.label + (r.name && /\.(zip|png|jpg|jpeg)$/i.test(r.name) ? path.extname(r.name) : '.pdf')), Buffer.from(r.b64, 'base64'));
      delete r.b64;
    }
    console.log(JSON.stringify(r));
  }
  await b.close();
})();
