// Extract images across the real documents and the two shapes the other agent used.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const OUT = '/tmp/ffext';
fs.mkdirSync(OUT, { recursive: true });

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/tests/harness.html');
  const names = ['synth-icc-jpeg.pdf', 'synth-a85-flate.pdf'];
  const real = { 'arxiv.pdf': '/downloads/real/arxiv.pdf', 'arwiki.pdf': '/downloads/real/arwiki.pdf', 'w9.pdf': '/downloads/real/w9.pdf', 'f1040.pdf': '/downloads/real/f1040.pdf', 'scan-notext.pdf': '/downloads/real/scan-notext.pdf' };
  const payload = {};
  for (const n of names) payload[n] = fs.readFileSync('/tmp/ff/tests/samples/' + n).toString('base64');
  for (const n of Object.keys(real)) payload[n] = fs.readFileSync(real[n]).toString('base64');

  const res = await p.evaluate(async (payload) => {
    const mk = (b64, name) => {
      const bin = atob(b64);
      const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      return new File([arr], name, { type: 'application/pdf' });
    };
    const toB64 = async blob => {
      const ab = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
      return btoa(s);
    };
    const out = {};
    for (const name of Object.keys(payload)) {
      try {
        const r = await FF.tools.extractImages(mk(payload[name], name), { minSide: 0 });
        out[name] = { count: r.count, skipped: r.skipped, out: r.name, size: r.blob.size, b64: await toB64(r.blob) };
      } catch (e) { out[name] = { err: String(e.message || e) }; }
    }
    return out;
  }, payload);

  for (const k of Object.keys(res)) {
    const r = res[k];
    if (r.err) { console.log(k, '->', r.err.slice(0, 90)); continue; }
    const ext = /\.zip$/.test(r.out) ? '.zip' : (/\.png$/.test(r.out) ? '.png' : '.jpg');
    fs.writeFileSync(path.join(OUT, k.replace(/\.pdf$/, '') + '-images' + ext), Buffer.from(r.b64, 'base64'));
    console.log(k, '->', r.count, 'images', JSON.stringify(r.skipped || {}), r.size, 'bytes');
  }
  await b.close();
})();
