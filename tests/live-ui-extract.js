const puppeteer = require('puppeteer-core');
const fs = require('fs');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1100, height: 1000 });
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('https://josam999.github.io/fileforge/', { waitUntil: 'networkidle2' });
  const data = fs.readFileSync('/tmp/masr.pdf').toString('base64');
  await p.evaluate(async (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    document.querySelector('.tab[data-tool="extract"]').click();
    const inp = document.getElementById('toolFile');
    inp.setAttribute('data-for', 'extract');
    const dt = new DataTransfer();
    dt.items.add(new File([arr], 'masr.pdf', { type: 'application/pdf' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }, data);
  await new Promise(r => setTimeout(r, 1500));
  await p.evaluate(() => document.querySelector('[data-run="extract"]').click());
  await p.waitForFunction(() => {
    const box = document.querySelector('[data-res="extract"]');
    return box && (box.querySelector('a[download]') || /صورة|image/.test(box.innerText));
  }, { timeout: 90000 }).catch(() => {});
  await new Promise(r => setTimeout(r, 1500));
  const res = await p.evaluate(async () => {
    const box = document.querySelector('[data-res="extract"]');
    const a = box.querySelector('a[download]');
    const out = { text: box.innerText.replace(/\n/g, ' ').slice(0, 200) };
    if (a) {
      const blob = await (await fetch(a.href)).blob();
      out.zipSize = blob.size;
      const buf = new Uint8Array(await blob.arrayBuffer());
      // count zip entries by reading the central directory count field
      let count = 0;
      for (let i = 0; i < buf.length - 4; i++) {
        if (buf[i] === 0x50 && buf[i+1] === 0x4b && buf[i+2] === 0x05 && buf[i+3] === 0x06) {
          count = buf[i+10] | (buf[i+11] << 8); break;
        }
      }
      out.entries = count;
      let s = '';
      for (let i = 0; i < buf.length; i += 8192) s += String.fromCharCode.apply(null, buf.subarray(i, i + 8192));
      out.b64 = btoa(s);
    }
    return out;
  });
  if (res.b64) fs.writeFileSync('/tmp/live-masr-images.zip', Buffer.from(res.b64, 'base64'));
  delete res.b64;
  console.log(JSON.stringify(res, null, 1));
  await p.screenshot({ path: '/downloads/live-extract.png' });
  await b.close();
})();
