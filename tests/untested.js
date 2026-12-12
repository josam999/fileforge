// The flows the earlier pass never ran: sign by typing, redaction by drawing,
// organize, compress to a target size, OCR on a real Arabic scan.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/ffrt2';
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

async function pickTool(page, tool, files) {
  await page.evaluate(async (tool, files) => {
    document.querySelector('.tab[data-tool="' + tool + '"]').click();
    const inp = document.getElementById('toolFile');
    inp.setAttribute('data-for', tool);
    const dt = new DataTransfer();
    for (const f of files) {
      const b = await (await fetch('/out-real/' + f)).blob();
      dt.items.add(new File([b], f, { type: 'application/pdf' }));
    }
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }, tool, files);
}

async function saveResult(page, tool, name) {
  const b64 = await page.evaluate(async (tool) => {
    const a = document.querySelector('[data-res="' + tool + '"] a[download]');
    if (!a) {
      const box = document.querySelector('[data-res="' + tool + '"]');
      return { err: box ? box.innerText.slice(0, 200) : 'no result box' };
    }
    const blob = await (await fetch(a.href)).blob();
    const ab = new Uint8Array(await blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
    return { b64: btoa(s), label: a.getAttribute('download'), text: document.querySelector('[data-res="' + tool + '"]').innerText };
  }, tool);
  if (b64.err) return b64;
  fs.writeFileSync(path.join(OUT, name), Buffer.from(b64.b64, 'base64'));
  return b64;
}

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1100, height: 1400 });
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  p.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });

  // ---------- sign by typing ----------
  await pickTool(p, 'sign', ['arwiki.pdf']);
  await p.waitForSelector('#signUI:not([hidden])', { timeout: 30000 });
  await sleep(800);
  await p.click('#sigModeType');
  await p.type('#sigText', 'سامي جو', { delay: 20 });
  await sleep(300);
  await p.evaluate(() => document.getElementById('signRun').click());
  await sleep(3000);
  let r = await saveResult(p, 'sign', 'sign-typed.pdf');
  console.log('sign-typed:', r.err || r.label, '|', (r.text || '').replace(/\n/g, ' ').slice(0, 120));

  // ---------- redaction by drawing ----------
  await pickTool(p, 'redact', ['arwiki.pdf']);
  await p.waitForFunction(() => {
    const img = document.getElementById('redactPageImg');
    return img && img.src && img.complete && img.naturalWidth > 0;
  }, { timeout: 30000 }).catch(() => console.log('redact preview timeout'));
  await sleep(800);
  await p.$eval('#redactLayer', e => e.scrollIntoView({ block: 'center' }));
  await sleep(300);
  const box = await p.$eval('#redactLayer', e => { const r = e.getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; });
  await p.mouse.move(box.x + box.w * 0.3, box.y + box.h * 0.25);
  await p.mouse.down();
  for (let i = 1; i <= 12; i++) { await p.mouse.move(box.x + box.w * 0.3 + i * 6, box.y + box.h * 0.25 + i * 4); await sleep(12); }
  await p.mouse.up();
  await sleep(300);
  await p.screenshot({ path: '/downloads/ui-redact.png' });
  await p.evaluate(() => document.getElementById('redactRun').click());
  await sleep(4000);
  r = await saveResult(p, 'redact', 'redact-drawn.pdf');
  console.log('redact-drawn:', r.err || r.label, '|', (r.text || '').replace(/\n/g, ' ').slice(0, 140));

  // ---------- organize ----------
  await pickTool(p, 'organize', ['arwiki.pdf']);
  await sleep(1500);
  const rows = await p.$$('#pdfTools [data-list="organize"] li');
  console.log('organize rows:', rows.length);
  if (rows.length > 2) {
    const a = await rows[0].boundingBox(), c = await rows[2].boundingBox();
    await p.mouse.move(a.x + 20, a.y + a.height / 2);
    await p.mouse.down();
    await p.mouse.move(c.x + 20, c.y + c.height / 2, { steps: 10 });
    await p.mouse.up();
    await sleep(400);
    const first = await p.$eval('#pdfTools [data-list="organize"] li .oname', e => e.textContent);
    console.log('after drag, first row is page:', first);
    await p.evaluate(() => document.querySelector('[data-run="organize"]').click());
    await sleep(4000);
    r = await saveResult(p, 'organize', 'organize-moved.pdf');
    console.log('organize:', r.err || r.label, '|', (r.text || '').replace(/\n/g, ' ').slice(0, 120));
  }

  // ---------- compress to a target ----------
  await pickTool(p, 'compress', ['big.pdf']);
  await sleep(1200);
  await p.type('#tPdfTarget', '1.5');
  await p.evaluate(() => document.querySelector('[data-run="compress"]').click());
  await sleep(20000);
  r = await saveResult(p, 'compress', 'compress-target.pdf');
  console.log('compress-target:', r.err || r.label, '|', (r.text || '').replace(/\n/g, ' ').slice(0, 160));

  // ---------- OCR on a real Arabic scan ----------
  const ocr = await p.evaluate(async () => {
    const blob = await (await fetch('/out-real/scan-notext.pdf')).blob();
    const f = new File([blob], 'scan-notext.pdf', { type: 'application/pdf' });
    try {
      const r = await FF.convert(f, 'ocr-txt', { ocrDim: 1800 });
      const text = await r.blob.text();
      return { name: r.name, chars: text.length, sample: text.slice(0, 300) };
    } catch (e) { return { err: String(e.message || e) }; }
  });
  console.log('ocr:', JSON.stringify(ocr).slice(0, 500));
  if (ocr.sample) fs.writeFileSync(path.join(OUT, 'ocr-sample.txt'), ocr.sample);

  await b.close();
})();
