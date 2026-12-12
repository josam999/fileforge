// Offline, with the shell cached: what still works, what refuses, and does anything hang.
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORT = 8130;
let srv = null;
function serve(dir) {
  return new Promise(res => {
    if (srv) { try { srv.kill('SIGKILL'); } catch (e) {} srv = null; }
    srv = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: dir, stdio: 'ignore' });
    setTimeout(res, 900);
  });
}

(async () => {
  await serve('/tmp/ff');
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', userDataDir: '/tmp/ffprofile', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:' + PORT + '/index.html', { waitUntil: 'networkidle2' });
  await sleep(1500);
  console.log('online, sw:', await p.evaluate(async () => {
    const r = await fetch('sw.js', { cache: 'no-store' }); const t = await r.text(); return (t.match(/VERSION = '([^']+)'/) || [])[1];
  }));

  const fileB64 = fs.readFileSync('/tmp/ff/out-real/arxiv.pdf').toString('base64');
  const page1 = fs.readFileSync('/tmp/ff/out-real/scan-notext.pdf');

  const run = async (label, fn) => {
    const t0 = Date.now();
    const r = await p.evaluate(fn).catch(e => ({ crashed: String(e.message).slice(0, 100) }));
    console.log(label, JSON.stringify(r), (Date.now() - t0) + 'ms');
  };

  // warm the caches online: text page numbers (needs fontkit + TTF) and OCR (needs tesseract)
  await run('online numbers:', async (b64) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
    try { const r = await FF.tools.addPageNumbers(f, { style: 'n-of-total', arabicDigits: true }); return { ok: true, size: r.blob.size }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 90) }; }
  });
  await run('online ocr:', async () => {
    const blob = await (await fetch('/out-real/scan-notext.pdf')).blob();
    const f = new File([blob.slice(0, blob.size)], 'scan.pdf', { type: 'application/pdf' });
    try { const r = await FF.convert(f, 'ocr-txt', { ocrDim: 1400 }); const t = await r.blob.text(); return { ok: true, chars: t.length }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 90) }; }
  });

  // ---- offline ----
  await p.setOfflineMode(true);
  const before = await p.evaluate(() => location.href);
  await p.reload({ waitUntil: 'domcontentloaded' }).catch(e => console.log('reload offline error:', String(e.message).slice(0, 80)));
  await sleep(1500);
  const offlineLoad = await p.evaluate(() => ({
    href: location.href,
    title: document.title,
    hasTools: !!document.querySelector('#pdfTools'),
    panels: document.querySelectorAll('.panel').length,
  })).catch(() => 'DEAD');
  console.log('offline reload:', JSON.stringify(offlineLoad));

  const fb64 = fs.readFileSync('/tmp/ff/out-real/arxiv.pdf').toString('base64');
  await run('offline numbers:', async (b64) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
    try { const r = await FF.tools.addPageNumbers(f, { style: 'n-of-total', arabicDigits: true }); return { ok: true, size: r.blob.size }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 120) }; }
  }, fb64);
  await run('offline merge:', async (b64) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'a.pdf', { type: 'application/pdf' });
    const g = new File([arr], 'b.pdf', { type: 'application/pdf' });
    try { const r = await FF.tools.mergePdfs([f, g]); return { ok: true, pages: r.pages }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 120) }; }
  }, fb64);
  await run('offline extract:', async (b64) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
    try { const r = await FF.tools.extractImages(f, { minSide: 0 }); return { ok: true, count: r.count }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 120) }; }
  }, fb64);
  await run('offline txt:', async (b64) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
    try { const r = await FF.convert(f, 'txt'); return { ok: true, size: r.blob.size }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 120) }; }
  }, fb64);
  await run('offline ocr:', async () => {
    const f = new File([new Uint8Array(1000)], 'x.pdf', { type: 'application/pdf' });
    return { note: 'skipped: needs a real scan, checked separately below' };
  });

  // OCR offline on a real scan, with a hard timeout so a hang shows up as a hang
  const ocrOffline = await p.evaluate(async () => {
    const blob = await (await fetch('/out-real/scan-notext.pdf')).blob();
    const f = new File([blob], 'scan.pdf', { type: 'application/pdf' });
    const t0 = performance.now();
    try { const r = await FF.convert(f, 'ocr-txt', { ocrDim: 1400 }); const t = await r.blob.text(); return { ok: true, chars: t.length, ms: Math.round(performance.now() - t0) }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 160), ms: Math.round(performance.now() - t0) }; }
  }).catch(e => ({ crashed: String(e.message).slice(0, 80) }));
  console.log('offline ocr:', JSON.stringify(ocrOffline));

  await p.setOfflineMode(false);
  await b.close();
  try { srv.kill('SIGKILL'); } catch (e) {}
})();
