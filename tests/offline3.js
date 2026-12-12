// Proof that the network is really gone, then what still works.
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORT = 8131;
let srv = null;
function serve(dir) {
  return new Promise(res => {
    if (srv) { try { srv.kill('SIGKILL'); } catch (e) {} srv = null; }
    srv = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: dir, stdio: 'ignore' });
    setTimeout(res, 900);
  });
}
const ARXIV = fs.readFileSync('/tmp/ff/out-real/arxiv.pdf').toString('base64');
const SCAN = fs.readFileSync('/tmp/ff/out-real/scan-notext.pdf').toString('base64');

(async () => {
  await serve('/tmp/ff');
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', userDataDir: '/tmp/ffprofile5', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:' + PORT + '/index.html', { waitUntil: 'networkidle2' });
  await sleep(2500);

  const cached = await p.evaluate(async () => {
    const keys = await caches.keys();
    const c = await caches.open(keys[0]);
    const reqs = await c.keys();
    return { keys, count: reqs.length, hasFontkit: reqs.some(r => /fontkit/.test(r.url)), hasTess: reqs.some(r => /tesseract/.test(r.url)), sample: reqs.slice(0, 5).map(r => r.url.split('/').pop()) };
  });
  console.log('cache before going offline:', JSON.stringify(cached));

  // stop the server for real
  srv.kill('SIGKILL');
  await sleep(1000);
  const probe = await p.evaluate(async () => {
    try { const r = await fetch('/index.html?probe=' + Date.now()); return 'fetched ' + r.status; } catch (e) { return 'network down: ' + e.message; }
  });
  console.log('probe with server stopped:', probe);

  await p.reload({ waitUntil: 'domcontentloaded' }).catch(e => console.log('reload failed:', String(e.message).slice(0, 60)));
  await sleep(1500);
  const loaded = await p.evaluate(() => ({ title: document.title, panels: document.querySelectorAll('.panel').length })).catch(() => 'DEAD');
  console.log('reload with no server:', JSON.stringify(loaded));

  const run = (label, fn, arg) => p.evaluate(fn, arg).then(r => console.log(label, JSON.stringify(r))).catch(e => console.log(label, 'THREW', String(e.message).slice(0, 90)));

  await run('offline numbers (fontkit not cached):', async (b64) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
    const t0 = performance.now();
    try { const r = await FF.tools.addPageNumbers(f, { style: 'n', arabicDigits: true }); return { ok: true, size: r.blob.size, ms: Math.round(performance.now() - t0) }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 150), ms: Math.round(performance.now() - t0) }; }
  }, ARXIV);

  await run('offline merge:', async (b64) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'a.pdf', { type: 'application/pdf' });
    const g = new File([arr], 'b.pdf', { type: 'application/pdf' });
    try { const r = await FF.tools.mergePdfs([f, g]); return { ok: true, pages: r.pages }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 120) }; }
  }, ARXIV);

  await run('offline ocr (tesseract never fetched):', async (b64) => {
    const bin = atob(b64); const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'scan.pdf', { type: 'application/pdf' });
    const t0 = performance.now();
    try { const r = await FF.convert(f, 'ocr-txt', { ocrDim: 1200 }); const t = await r.blob.text(); return { ok: true, chars: t.length, ms: Math.round(performance.now() - t0) }; }
    catch (e) { return { ok: false, err: String(e.message).slice(0, 150), ms: Math.round(performance.now() - t0) }; }
  }, SCAN);

  await b.close();
})();
