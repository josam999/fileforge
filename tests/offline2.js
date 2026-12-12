// Offline: what works with a warm cache, and what a cold cache does when the network is gone.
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
const ARXIV = fs.readFileSync('/tmp/ff/out-real/arxiv.pdf').toString('base64');

async function withBrowser(profile, fn) {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', userDataDir: profile, args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  try { await fn(p); } finally { await b.close(); }
}

const inPage = (p, label, fn, arg) => p.evaluate(fn, arg).then(r => console.log(label, JSON.stringify(r))).catch(e => console.log(label, 'THREW', String(e.message).slice(0, 100)));

(async () => {
  await serve('/tmp/ff');

  // ---------- warm profile ----------
  await withBrowser('/tmp/ffprofile2', async (p) => {
    await p.goto('http://localhost:' + PORT + '/index.html', { waitUntil: 'networkidle2' });
    await sleep(1500);
    const warm = await p.evaluate(async (b64) => {
      const bin = atob(b64); const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
      try { const r = await FF.tools.addPageNumbers(f, { style: 'n', arabicDigits: true }); return { numbers: r.blob.size }; }
      catch (e) { return { numbers: 'ERR ' + String(e.message).slice(0, 60) }; }
    }, ARXIV);
    console.log('warm-up online:', JSON.stringify(warm));
    await new Promise(r => { try { srv.kill('SIGKILL'); } catch (e) {} setTimeout(r, 700); });
    await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(1200);
    console.log('offline reload:', JSON.stringify(await p.evaluate(() => ({ title: document.title, panels: document.querySelectorAll('.panel').length })).catch(() => 'DEAD')));
    await inPage(p, 'offline numbers:', async (b64) => {
      const bin = atob(b64); const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
      try { const r = await FF.tools.addPageNumbers(f, { style: 'n-of-total', arabicDigits: true }); return { ok: true, size: r.blob.size }; }
      catch (e) { return { ok: false, err: String(e.message).slice(0, 120) }; }
    }, ARXIV);
    await inPage(p, 'offline merge:', async (b64) => {
      const bin = atob(b64); const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const f = new File([arr], 'a.pdf', { type: 'application/pdf' });
      const g = new File([arr], 'b.pdf', { type: 'application/pdf' });
      try { const r = await FF.tools.mergePdfs([f, g]); return { ok: true, pages: r.pages }; }
      catch (e) { return { ok: false, err: String(e.message).slice(0, 120) }; }
    }, ARXIV);
    await inPage(p, 'offline txt:', async (b64) => {
      const bin = atob(b64); const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
      try { const r = await FF.convert(f, 'txt'); return { ok: true, size: r.blob.size }; }
      catch (e) { return { ok: false, err: String(e.message).slice(0, 120) }; }
    }, ARXIV);
    await inPage(p, 'offline extract:', async (b64) => {
      const bin = atob(b64); const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
      try { const r = await FF.tools.extractImages(f, { minSide: 0 }); return { ok: true, count: r.count }; }
      catch (e) { return { ok: false, err: String(e.message).slice(0, 120) }; }
    }, ARXIV);
  });

  // ---------- cold profile: shell cached, OCR and fonts never fetched ----------
  await serve('/tmp/ff');
  await withBrowser('/tmp/ffprofile3', async (p) => {
    await p.goto('http://localhost:' + PORT + '/index.html', { waitUntil: 'networkidle2' });
    await sleep(2000);
    await new Promise(r => { try { srv.kill('SIGKILL'); } catch (e) {} setTimeout(r, 700); });
    await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(1200);
    await inPage(p, 'cold offline numbers (fonts not cached):', async (b64) => {
      const bin = atob(b64); const arr = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
      const f = new File([arr], 'arxiv.pdf', { type: 'application/pdf' });
      const t0 = performance.now();
      try { const r = await FF.tools.addPageNumbers(f, { style: 'n', arabicDigits: true }); return { ok: true, size: r.blob.size, ms: Math.round(performance.now() - t0) }; }
      catch (e) { return { ok: false, err: String(e.message).slice(0, 140), ms: Math.round(performance.now() - t0) }; }
    }, ARXIV);
    await inPage(p, 'cold offline ocr:', async () => {
      const blob = await (await fetch('/out-real/scan-notext.pdf')).blob();
      const f = new File([blob], 'scan.pdf', { type: 'application/pdf' });
      const t0 = performance.now();
      try { const r = await FF.convert(f, 'ocr-txt', { ocrDim: 1200 }); const t = await r.blob.text(); return { ok: true, chars: t.length, ms: Math.round(performance.now() - t0) }; }
      catch (e) { return { ok: false, err: String(e.message).slice(0, 160), ms: Math.round(performance.now() - t0) }; }
    });
  });

  try { srv.kill('SIGKILL'); } catch (e) {}
})();
