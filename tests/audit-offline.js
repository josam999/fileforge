/* Offline and install checks. One fresh profile per run so the cache starts empty.
   Usage: node tests/audit-offline.js local|live [outfile] */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const env = process.argv[2] || 'local';
const BASE = env === 'live' ? 'https://josam999.github.io/fileforge/' : 'http://localhost:8123/';
const OUT = process.argv[3] || ('/tmp/ff-audit/offline-' + env + '.json');
const fixtures = require('./audit-fixtures');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const R = [];
const EXPECTED = 11;
async function check(name, expect, fn) {
  const t0 = Date.now();
  try { const d = await fn(); R.push({ group: 'offline', name, expect, status: 'PASS', detail: String(d || '') + ' [' + (Date.now() - t0) + 'ms]' }); }
  catch (e) { R.push({ group: 'offline', name, expect, status: 'FAIL', detail: String((e && e.message) || e) }); }
}
let FX = {};

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', userDataDir: '/tmp/ffoff-' + env + '-' + Date.now(), args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  await p.goto(BASE, { waitUntil: 'networkidle2' });
  await sleep(2500);
  const suite = fs.readFileSync(path.join(__dirname, 'audit-suite.js'), 'utf8');
  await p.evaluate(suite + '\n;0');
  FX = (await fixtures.build(p)).fx;
  const sw = await p.evaluate(async () => {
    const reg = await navigator.serviceWorker.getRegistration();
    const keys = await caches.keys();
    const c = keys.length ? await caches.open(keys[0]) : null;
    const reqs = c ? await c.keys() : [];
    return { controlled: !!navigator.serviceWorker.controller || !!(reg && reg.active), keys, count: reqs.length, fontkit: reqs.some(r => /fontkit/.test(r.url)), font: reqs.some(r => /tajawal-400\.ttf/.test(r.url)), help: reqs.some(r => /help\.html/.test(r.url)) };
  });
  const inject = () => p.evaluate(fx => { window.__FX = fx; }, FX);
  const offlineFile = async (name, to, opts) => {
    return p.evaluate(async (name, to, opts) => {
      const s = atob(window.__FX[name]); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      const f = new File([u], name);
      try { const r = await FF.convert(f, to, opts || {}); const b = new Uint8Array(await r.blob.arrayBuffer()); return { ok: true, size: b.length, name: r.name }; }
      catch (e) { return { ok: false, err: String(e.message || e) }; }
    }, name, to, opts);
  };
  const tool = async (fn, arg) => p.evaluate(async (fn, arg) => {
    const s = atob(window.__FX[arg.file]); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    const f = new File([u], arg.file);
    try { const r = await FF.tools[fn](f, arg.opts || {}); return { ok: true, size: r.blob.size, name: r.name }; }
    catch (e) { return { ok: false, err: String(e.message || e) }; }
  }, fn, arg);

  await check('Service worker controls the page and the shell is cached', 'controller + shell entries', async () => {
    if (!sw.controlled) throw new Error('no active service worker');
    if (sw.count < 15) throw new Error('cache holds only ' + sw.count + ' entries');
    return sw.count + ' cached entries; fontkit=' + sw.fontkit + ' font=' + sw.font;
  });

  await check('First visit offline: the home page still opens the converter', 'the converter, not Help', async () => {
    await p.setOfflineMode(true);
    await p.reload({ waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(800);
    const v = await p.evaluate(() => ({ drop: !!document.querySelector('#drop'), title: document.title, h1: (document.querySelector('h1') || {}).textContent || '' }));
    if (!v.drop) throw new Error('no drop zone offline: ' + JSON.stringify(v));
    return 'drop zone present, title "' + v.title.slice(0, 40) + '"';
  });
  await check('Offline conversion works after the first visit', 'sample.txt -> md', async () => {
    await inject();
    const r = await offlineFile('sample.txt', 'md');
    if (!r.ok || !r.size) throw new Error(JSON.stringify(r));
    return r.name + ' ' + r.size + ' B';
  });
  await check('Offline page numbers work (the text font is cached)', 'ar-chrome.pdf numbered', async () => {
    const r = await tool('addPageNumbers', { file: 'ar-chrome.pdf', opts: { style: 'n-of-total', start: 1 } });
    if (!r.ok) throw new Error(r.err);
    return r.name + ' ' + r.size + ' B';
  });
  await check('Offline watermark works', 'crop-sentinel.pdf watermarked', async () => {
    const r = await tool('addWatermark', { file: 'crop-sentinel.pdf', opts: { text: 'OFFLINE', opacity: 0.2, size: 40 } });
    if (!r.ok) throw new Error(r.err);
    return r.name + ' ' + r.size + ' B';
  });
  await check('Offline TIFF decoding works', 'multi.tiff -> png', async () => {
    const r = await offlineFile('multi.tiff', 'png');
    if (!r.ok || !r.size) throw new Error(JSON.stringify(r));
    return r.name + ' ' + r.size + ' B';
  });
  await check('Offline Help opens from the cache', 'help.html served offline', async () => {
    const v = await p.evaluate(async () => {
      const r = await fetch('help.html');
      const t = await r.text();
      return { status: r.status, crop: /قص الصفحات|Crop pages/.test(t) };
    });
    if (!v.crop) throw new Error('help text missing: ' + JSON.stringify(v));
    return 'help.html served with its content';
  });
  await check('Opening Help offline still leaves the home page as the app', 'home opens the converter', async () => {
    await p.goto(BASE, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(600);
    const v = await p.evaluate(() => ({ drop: !!document.querySelector('#drop'), title: document.title }));
    if (!v.drop) throw new Error('home came back as something else: ' + JSON.stringify(v));
    return 'converter, title "' + v.title.slice(0, 40) + '"';
  });

  // back online: visit Help first, then go offline and open home
  await p.setOfflineMode(false);
  await check('Visiting Help online does not replace the cached home page', 'home is still the converter offline', async () => {
    await p.goto(BASE + 'help.html', { waitUntil: 'networkidle2' }).catch(() => {});
    await sleep(1200);
    await p.setOfflineMode(true);
    await p.goto(BASE, { waitUntil: 'domcontentloaded' }).catch(() => {});
    await sleep(800);
    const v = await p.evaluate(() => ({ drop: !!document.querySelector('#drop'), title: document.title, help: /المساعدة|Help/.test((document.querySelector('h1') || {}).textContent || '') }));
    if (!v.drop || v.help) throw new Error('home opened as Help: ' + JSON.stringify(v));
    return 'home still the converter after a Help visit';
  });
  await check('OCR offline before its first download says what to do', 'a clear message, no crash', async () => {
    await p.setOfflineMode(false);
    await p.goto(BASE, { waitUntil: 'networkidle2' });
    await sleep(1500);
    await inject();
    await p.evaluate(async () => { const k = await caches.keys(); for (const c of k) { const cc = await caches.open(c); const reqs = await cc.keys(); for (const r of reqs) { if (/tesseract|tessdata/.test(r.url)) await cc.delete(r); } } });
    await p.setOfflineMode(true);
    const r = await p.evaluate(async () => {
      const s = atob(window.__FX['crop-sentinel.pdf']); const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
      try { await FF.convert(new File([u], 'x.pdf'), 'ocr-txt', {}); return { ok: true }; }
      catch (e) { return { ok: false, err: String(e.message || e) }; }
    });
    if (r.ok) return 'the engine was already available offline, so OCR ran';
    if (!/اتصل|connect|OCR/i.test(r.err)) throw new Error('unhelpful error: ' + r.err);
    return JSON.stringify(r.err.slice(0, 140));
  });
  await check('Install metadata is present for the install prompt', 'manifest + icons reachable', async () => {
    await p.setOfflineMode(false);
    const v = await p.evaluate(async () => {
      const m = await (await fetch('manifest.webmanifest')).json();
      return { display: m.display, icons: m.icons.length, start: m.start_url, scope: m.scope };
    });
    if (v.display !== 'standalone' || v.icons < 3) throw new Error(JSON.stringify(v));
    return JSON.stringify(v);
  });

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ env, base: BASE, when: new Date().toISOString(), sw, errors: errs, results: R }, null, 1));
  const counts = R.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {});
  console.log('OFFLINE TOTAL', R.length, JSON.stringify(counts));
  for (const r of R.filter(x => x.status === 'FAIL')) console.log('FAIL ' + r.name + ' | ' + r.detail);
  const mismatch = R.length !== EXPECTED;
  if (mismatch) console.log('MISMATCH: expected ' + EXPECTED + ' offline cases, produced ' + R.length);
  const failures = R.filter(x => x.status === 'FAIL').length + errs.length + (mismatch ? 1 : 0);
  console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
  console.log('written', OUT);
  await b.close();
  process.exitCode = failures ? 1 : 0;
})();
