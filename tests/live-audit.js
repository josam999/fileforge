// Live-site checks with real documents: extract images, text page numbers, text watermark, XFA notice.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/fflive';
fs.mkdirSync(OUT, { recursive: true });
const LIVE = 'https://josam999.github.io/fileforge/';
const b64 = p => fs.readFileSync(p).toString('base64');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1100, height: 1000 });
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto(LIVE, { waitUntil: 'networkidle2' });
  console.log('sw version:', await p.evaluate(async () => {
    const r = await fetch('sw.js'); const t = await r.text();
    const m = t.match(/VERSION = '([^']+)'/); return m ? m[1] : '?';
  }));

  const files = {
    arxiv: b64('/downloads/real/arxiv.pdf'),
    arwiki: b64('/downloads/real/arwiki.pdf'),
    w9: b64('/downloads/real/w9.pdf'),
  };

  const res = await p.evaluate(async (files) => {
    const mk = (b64, name) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new File([arr], name, { type: 'application/pdf' });
    };
    const T = FF.tools;
    const out = {};
    for (const name of Object.keys(files)) {
      const f = mk(files[name], name + '.pdf');
      try {
        const r = await T.extractImages(f, { minSide: 0 });
        out[name] = { count: r.count, skipped: r.skipped, name: r.name, size: r.blob.size };
      } catch (e) { out[name] = { err: String(e.message || e) }; }
    }
    return out;
  }, files);
  console.log('extract:', JSON.stringify(res, null, 1));

  // pull one image set out of the live page for inspection
  const zip = await p.evaluate(async (b64data) => {
    const bin = atob(b64data);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
    const r = await FF.tools.extractImages(f, { minSide: 0 });
    const ab = new Uint8Array(await r.blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
    return btoa(s);
  }, files.arxiv);
  fs.writeFileSync(path.join(OUT, 'live-arxiv-images.zip'), Buffer.from(zip, 'base64'));

  // page numbers + watermark on the real Arabic article
  const outs = await p.evaluate(async (files) => {
    const mk = (b64, name) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new File([arr], name, { type: 'application/pdf' });
    };
    const T = FF.tools;
    const toB64 = async blob => {
      const ab = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
      return btoa(s);
    };
    const ar = mk(files.arwiki, 'arwiki.pdf');
    const a = await T.addPageNumbers(ar, { style: 'n-of-total', arabicDigits: true, position: 'bottom-center' });
    const w = await T.addWatermark(ar, { text: 'مسودة - نسخة غير نهائية', opacity: 0.2, size: 56 });
    return { numbers: await toB64(a.blob), watermark: await toB64(w.blob) };
  }, files);
  fs.writeFileSync(path.join(OUT, 'live-numbers.pdf'), Buffer.from(outs.numbers, 'base64'));
  fs.writeFileSync(path.join(OUT, 'live-watermark.pdf'), Buffer.from(outs.watermark, 'base64'));

  // forms panel on the IRS W-9, through the real UI
  await p.evaluate(async (data) => {
    document.querySelector('.tab[data-tool="forms"]').click();
    const inp = document.getElementById('toolFile');
    inp.setAttribute('data-for', 'forms');
    const bin = atob(data);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([arr], 'w9.pdf', { type: 'application/pdf' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }, files.w9);
  await p.waitForFunction(() => document.querySelectorAll('#formFields .fld').length > 0, { timeout: 40000 }).catch(() => {});
  await sleep(800);
  const forms = await p.evaluate(() => {
    const box = document.querySelector('[data-res="forms"]');
    return {
      fields: document.querySelectorAll('#formFields .fld').length,
      notice: box ? box.innerText.trim().slice(0, 220) : '',
      labels: Array.from(document.querySelectorAll('#formFields .fld label')).slice(0, 5).map(l => l.textContent.trim()),
    };
  });
  console.log('forms:', JSON.stringify(forms, null, 1));
  await p.screenshot({ path: '/downloads/live-forms.png' });

  // and the extract panel message through the UI, for the W-9
  const msg = await p.evaluate(async (data) => {
    document.querySelector('.tab[data-tool="extract"]').click();
    const inp = document.getElementById('toolFile');
    inp.setAttribute('data-for', 'extract');
    const bin = atob(data);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const dt = new DataTransfer();
    dt.items.add(new File([arr], 'w9.pdf', { type: 'application/pdf' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
    await new Promise(r => setTimeout(r, 600));
    document.querySelector('[data-run="extract"]').click();
    await new Promise(r => setTimeout(r, 4000));
    const box = document.querySelector('[data-res="extract"]');
    return box ? box.innerText.trim().slice(0, 240) : '';
  }, files.w9);
  console.log('extract UI on w9:', JSON.stringify(msg));
  await b.close();
})();
