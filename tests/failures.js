// Failure paths, storage, two tabs, viewports, keyboard, English, and the reload behaviour.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/fail';
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const files = {
  userpw: '/downloads/real/arwiki-userpw.pdf',
  ownerpw: '/downloads/real/scan-protected.pdf',
  truncated: '/downloads/real/damaged.pdf',
  huge: '/tmp/fail-big.pdf',
  many: '/tmp/fail-510.pdf',
  fake: '/tmp/fake-image.pdf',
  scan2: '/tmp/scan-of-scan.pdf',
};

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1200, height: 1200 });
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });

  async function convert(name, to, opts = {}, waitMs = 60000) {
    const url = '/out-real/' + path.basename(name);
    const t0 = Date.now();
    const res = await p.evaluate(async (url, fname, to, opts) => {
      const blob = await (await fetch(url)).blob();
      const f = new File([blob], fname);
      try {
        const r = await FF.convert(f, to, opts);
        const ab = new Uint8Array(await r.blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
        return { ok: true, name: r.name, size: r.blob.size, b64: btoa(s) };
      } catch (e) { return { ok: false, err: String(e.message || e) }; }
    }, url, path.basename(name), to, opts);
    res.ms = Date.now() - t0;
    if (res.b64) { fs.writeFileSync(path.join(OUT, path.basename(name) + '.' + to), Buffer.from(res.b64, 'base64')); delete res.b64; }
    console.log(JSON.stringify({ case: path.basename(name) + ' -> ' + to, ...res }));
    return res;
  }

  // failure paths
  await convert(files.userpw, 'txt');
  await convert(files.ownerpw, 'txt');
  await convert(files.truncated, 'txt');
  await convert(files.truncated, 'pdf');
  await convert(files.fake, 'txt');
  await convert(files.fake, 'pdf');
  await convert(files.scan2, 'ocr-txt', { ocrDim: 1800 });
  await convert(files.many, 'txt', {}, 90000);

  // two tabs converting at once
  const p2 = await b.newPage();
  await p2.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });
  const data = fs.readFileSync('/downloads/real/arxiv.pdf').toString('base64');
  const both = await Promise.all([p, p2].map(page => page.evaluate(async (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'arxiv.pdf');
    const t0 = performance.now();
    try { const r = await FF.convert(f, 'txt'); return { ok: true, size: r.blob.size, ms: Math.round(performance.now() - t0) }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 80) }; }
  }, data)));
  console.log('two tabs:', JSON.stringify(both));
  await p2.close();

  // storage blocked, then quota full
  const storage = await p.evaluate(async () => {
    const out = {};
    try { localStorage.setItem('ff-probe', '1'); out.localStorage = 'ok'; localStorage.removeItem('ff-probe'); } catch (e) { out.localStorage = String(e.name); }
    try { out.quota = (await navigator.storage.estimate()).quota; } catch (e) { out.quota = String(e.message); }
    return out;
  });
  console.log('storage:', JSON.stringify(storage));

  // refresh mid-conversion: start a job, reload, see what survives
  const midReload = await (async () => {
    await p.evaluate(async (b64) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      window.__f = new File([arr], 'arxiv.pdf');
      const inp = document.getElementById('toolFile');
      inp.setAttribute('data-for', 'img2pdf');
      const dt = new DataTransfer(); dt.items.add(window.__f); inp.files = dt.files;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
    }, data);
    await sleep(500);
    const before = await p.evaluate(() => document.querySelectorAll('#files li').length);
    await p.reload({ waitUntil: 'networkidle2' });
    const after = await p.evaluate(() => ({ items: document.querySelectorAll('#files li').length, note: document.body.innerText.includes('استئناف') }));
    return { before, after };
  })();
  console.log('reload mid-work:', JSON.stringify(midReload));

  // viewports with a tool panel open
  for (const [w, h] of [[320, 640], [768, 1024], [1024, 768], [740, 360]]) {
    await p.setViewport({ width: w, height: h });
    await p.evaluate(() => document.querySelector('.tab[data-tool="watermark"]').click());
    await sleep(300);
    const bad = await p.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const panel = document.querySelector('[data-panel="watermark"]');
      const wide = Array.from(document.querySelectorAll('body *')).filter(e => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.right > vw + 2;
      }).map(e => e.tagName + '.' + String(e.className).slice(0, 24));
      return { vw, wide: Array.from(new Set(wide)).slice(0, 6), scrollW: document.documentElement.scrollWidth };
    });
    console.log('viewport ' + w + 'x' + h + ':', JSON.stringify(bad));
  }
  await p.setViewport({ width: 1200, height: 1000 });
  await b.close();
})();
