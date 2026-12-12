/* Re-audit driver. Runs the in-page suite plus the UI checks against one build.
   Usage: node tests/audit.js local|live [outfile]
   Local expects `python3 -m http.server 8123` in the repo root. */
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const fixtures = require('./audit-fixtures');

const env = process.argv[2] || 'local';
const BASE = env === 'live' ? 'https://josam999.github.io/fileforge/' : 'http://localhost:8123/';
const OUT = process.argv[3] || ('/tmp/ff-audit/out-' + env + '.json');
const S = path.join(__dirname, 'samples');
const sleep = ms => new Promise(r => setTimeout(r, ms));
/* The whole browser suite: 162 conversion and tool cases, 6 OCR cases, 28 UI cases.
   A run that does not add up to this prints MISMATCH and fails, so a case cannot go
   missing without the count saying so. The fast run (NOOCR=1) records its ten OCR cases
   as SKIP and still adds up. */
const EXPECTED = 196;
const R = [];
function rec(group, name, input, expect, status, detail) { R.push({ group, name, input, expect, status, detail: String(detail == null ? '' : detail).slice(0, 700) }); }
async function check(group, name, input, expect, fn) {
  const t0 = Date.now();
  try { const d = await fn(); rec(group, name, input, expect, 'PASS', (d || '') + ' [' + (Date.now() - t0) + 'ms]'); }
  catch (e) { rec(group, name, input, expect, 'FAIL', String((e && e.message) || e)); }
}

(async () => {
  const suite = ['audit-suite.js', 'audit-matrix.js', 'audit-tools.js', 'audit-ocr.js']
    .map(f => fs.readFileSync(path.join(__dirname, f), 'utf8')).join('\n');

  const profile = '/tmp/ffprof-' + env + '-' + Date.now();
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', userDataDir: profile, args: ['--no-sandbox', '--disable-gpu', '--window-size=1280,1000'] });
  const p = await b.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  await p.setViewport({ width: 1280, height: 1000 });
  const t0 = Date.now();
  await p.goto(BASE, { waitUntil: 'networkidle2' });
  console.log('loaded', BASE, (Date.now() - t0) + 'ms');
  const build = await p.evaluate(async () => {
    const r = await fetch('sw.js', { cache: 'no-store' }).catch(() => null);
    const txt = r ? await r.text() : '';
    return { cache: (txt.match(/VERSION = '([^']+)'/) || [])[1] || '?', title: document.title };
  });
  console.log('build:', JSON.stringify(build));

  // The suite source goes in first so the page can build its own fixtures with pdf-lib,
  // a canvas and the site's font; the bulky files never touch the repo.
  await p.evaluate(suite + '\n;0');
  const { fx: FX, dir: FIXDIR } = await fixtures.build(p);
  console.log('fixtures built in', FIXDIR, Object.keys(FX).length, 'files');
  await p.evaluate(fx => { window.__FX = fx; }, FX);
  await p.evaluate(no => { window.__NOOCR = no; }, process.env.NOOCR === '1');
  // A throw inside the page must not truncate the run silently: it becomes a failure and
  // the count check below says the suite came up short.
  let api = [];
  try {
    api = await p.evaluate('window.__auditSuite(window.__FX)');
    for (const r of api) R.push(r);
    console.log('api suite:', api.length, 'cases');
  } catch (e) {
    console.log('SUITE ABORTED:', String((e && e.message) || e).split('\n')[0]);
    rec('suite', 'The in-page suite ran to the end', 'window.__auditSuite', 'every case recorded', 'FAIL', 'aborted: ' + String((e && e.message) || e).split('\n')[0]);
  }

  const pickLocal = async (files) => {
    await p.evaluate(async (files, FX) => {
      const dt = new DataTransfer();
      for (const n of files) {
        const s = atob(FX[n]); const buf = new Uint8Array(s.length);
        for (let i = 0; i < s.length; i++) buf[i] = s.charCodeAt(i);
        dt.items.add(new File([buf], n));
      }
      const el = document.querySelector('#file');
      el.files = dt.files;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, files, FX);
  };
  const rows = () => p.evaluate(() => Array.from(document.querySelectorAll('#list > li')).map(li => ({ id: li.dataset.id, name: li.querySelector('.fname').textContent, st: (li.querySelector('.st') || {}).textContent || '', dl: !!li.querySelector('a[download]'), err: (li.querySelector('.st.bad') || {}).textContent || '' })));
  const clear = async () => { await p.evaluate(() => { const c = document.querySelector('#clearAll'); if (c) c.click(); }); await sleep(150); };

  await check('ui', 'Language: Arabic by default, switch to English and back', 'index.html', 'ar/rtl -> en/ltr -> ar/rtl', async () => {
    const a = await p.evaluate(() => [document.documentElement.lang, document.documentElement.dir]);
    if (a[0] !== 'ar' || a[1] !== 'rtl') throw new Error('start: ' + a);
    await p.click('#langBtn'); await sleep(200);
    const e1 = await p.evaluate(() => [document.documentElement.lang, document.documentElement.dir, document.querySelector('#langBtn').textContent.trim()]);
    if (e1[0] !== 'en' || e1[1] !== 'ltr') throw new Error('after switch: ' + e1);
    await p.reload({ waitUntil: 'networkidle2' }); await sleep(300);
    const e2 = await p.evaluate(() => [document.documentElement.lang, localStorage.getItem('ff-lang')]);
    if (e2[0] !== 'en') throw new Error('reload lost the language: ' + e2);
    await p.click('#langBtn'); await sleep(200);
    const a2 = await p.evaluate(() => document.documentElement.lang);
    if (a2 !== 'ar') throw new Error('back to Arabic failed: ' + a2);
    return 'ar -> en -> reload en -> ar';
  });

  await check('ui', 'Idle options are hidden when nothing needs them', 'empty queue', 'all four controls display:none', async () => {
    await clear();
    const v = await p.evaluate(() => ['#opts', '#optQ', '#optW', '#optS'].map(s => { const e = document.querySelector(s); return e ? s + '=' + getComputedStyle(e).display : s + '=missing'; }));
    if (v.some(x => !/none$/.test(x))) throw new Error(v.join(' '));
    return v.join(' ');
  });
  await check('ui', 'Options follow the target: PNG -> BMP shows only the size', 'photo.png', 'quality hidden', async () => {
    await pickLocal(['photo.png']);
    await p.evaluate(() => { const sel = document.querySelector('#list select'); sel.value = 'bmp'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await sleep(150);
    const v = await p.evaluate(() => ['#optQ', '#optW', '#optS'].map(s => s + '=' + getComputedStyle(document.querySelector(s)).display));
    if (v[0] !== '#optQ=none') throw new Error('quality shown for BMP: ' + v.join(' '));
    if (v[1] === '#optW=none') throw new Error('the size control is hidden for an image: ' + v.join(' '));
    return v.join(' ');
  });
  await check('ui', 'Options follow the target: PNG -> JPG shows quality and size', 'photo.png', 'quality + width', async () => {
    await p.evaluate(() => { const sel = document.querySelector('#list select'); sel.value = 'jpg'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await sleep(150);
    const v = await p.evaluate(() => ['#optQ', '#optW', '#optS'].map(s => s + '=' + getComputedStyle(document.querySelector(s)).display));
    if (v[0] === '#optQ=none' || v[1] === '#optW=none') throw new Error(v.join(' '));
    return v.join(' ');
  });
  await check('ui', 'Options for PDF -> PNG: scale and width, no quality', 'ar-chrome.pdf', 'width + scale', async () => {
    await clear(); await pickLocal(['ar-chrome.pdf']);
    await p.evaluate(() => { const sel = document.querySelector('#list select'); sel.value = 'png'; sel.dispatchEvent(new Event('change', { bubbles: true })); });
    await sleep(150);
    const v = await p.evaluate(() => ['#optQ', '#optW', '#optS'].map(s => s + '=' + getComputedStyle(document.querySelector(s)).display));
    if (v[2] === '#optS=none') throw new Error('scale hidden for PDF->PNG: ' + v.join(' '));
    if (v[0] !== '#optQ=none') throw new Error('quality shown for PDF->PNG: ' + v.join(' '));
    return v.join(' ');
  });

  await check('ui', 'ZIP button stays hidden until two results are ready', 'sample.txt+sample.md', 'hidden at 1, visible at 2', async () => {
    await clear(); await pickLocal(['sample.txt']);
    await p.evaluate(() => document.querySelector('#list .fctrl .btn.primary').click());
    for (let i = 0; i < 40; i++) { const r = await rows(); if (r[0] && r[0].dl) break; await sleep(150); }
    const one = await p.evaluate(() => document.querySelector('#zipAll').hidden);
    if (!one) throw new Error('ZIP visible with one result');
    await pickLocal(['sample.md']);
    await p.evaluate(() => document.querySelectorAll('#list .fctrl .btn.primary')[1].click());
    for (let i = 0; i < 60; i++) { const r = await rows(); if (r.length === 2 && r.every(x => x.dl)) break; await sleep(150); }
    const two = await p.evaluate(() => document.querySelector('#zipAll').hidden);
    if (two) throw new Error('ZIP still hidden with two results');
    return 'hidden at 1, visible at 2';
  });
  await check('ui', 'A file removed during a batch never converts', 'sample.txt + sample.md + sample.html', 'the removed row is gone and produced nothing', async () => {
    await clear(); await pickLocal(['sample.txt', 'sample.md', 'sample.html']);
    const before = await rows();
    if (before.length !== 3) throw new Error('rows before: ' + before.length);
    await p.evaluate(() => document.querySelector('#convertAll').click());
    await sleep(120);
    const removed = await p.evaluate(() => {
      const lis = Array.from(document.querySelectorAll('#list > li'));
      const target = lis.find(li => /sample\.md/.test(li.querySelector('.fname').textContent));
      if (!target) return null;
      target.querySelector('.x').click();
      return 'sample.md';
    });
    if (!removed) throw new Error('could not find the middle row to remove');
    for (let i = 0; i < 80; i++) { const r = await rows(); if (!r.some(x => /working/.test(x.st))) break; await sleep(200); }
    const after = await rows();
    if (after.some(x => /sample\.md/.test(x.name))) throw new Error('the removed row came back: ' + JSON.stringify(after));
    const done = after.filter(x => x.dl).length;
    if (done !== 2) throw new Error('finished rows: ' + done + ' ' + JSON.stringify(after));
    return 'removed row gone, the other 2 finished';
  });
  await check('ui', 'One pick makes one row', 'sample.txt', '1 row', async () => {
    await clear(); await pickLocal(['sample.txt']); await sleep(200);
    const r = await rows();
    if (r.length !== 1) throw new Error('rows: ' + r.length);
    return '1 row';
  });
  await check('ui', 'The file picker opens from the keyboard', '#drop', 'Enter and Space both click the input', async () => {
    await p.evaluate(() => { window.__clicks = 0; const inp = document.querySelector('#file'); inp.click = () => { window.__clicks++; }; document.querySelector('#drop').focus(); });
    await p.keyboard.press('Enter'); await p.keyboard.press('Space'); await sleep(150);
    const n = await p.evaluate(() => window.__clicks);
    if (n < 2) throw new Error('clicks: ' + n);
    return 'Enter + Space opened the picker';
  });
  await check('ui', 'Drag and drop adds the dropped file', '#drop', 'a row appears', async () => {
    await clear();
    const n = await p.evaluate(async (live, FX) => {
      const dt = new DataTransfer();
      let u;
      if (live) { const s = atob(FX['sample.txt']); u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); }
      else { u = new Uint8Array(await (await fetch('/tests/samples/sample.txt')).arrayBuffer()); }
      dt.items.add(new File([u], 'dropped.txt'));
      document.querySelector('#drop').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      await new Promise(r => setTimeout(r, 250));
      return document.querySelectorAll('#list > li').length;
    }, env === 'live', FX);
    if (n !== 1) throw new Error('rows after drop: ' + n);
    return '1 row from a drop';
  });
  await check('ui', 'An unsupported file says so instead of offering a conversion', 'clip.mp4', 'unsupported label, no select', async () => {
    await clear();
    await p.evaluate(() => {
      const dt = new DataTransfer();
      dt.items.add(new File([new Uint8Array(2048)], 'clip.mp4', { type: 'video/mp4' }));
      const el = document.querySelector('#file'); el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(250);
    const v = await p.evaluate(() => { const li = document.querySelector('#list > li'); return { sel: !!li.querySelector('select'), st: (li.querySelector('.st.bad') || {}).textContent || '' }; });
    if (v.sel) throw new Error('a select was offered for a video');
    if (!v.st.trim()) throw new Error('no unsupported message');
    return JSON.stringify(v.st.trim());
  });
  await check('ui', 'A 41 MB file gets the slow-phone warning', 'big.pdf', 'the size warning', async () => {
    await clear();
    await p.evaluate(() => {
      const dt = new DataTransfer();
      // The size is declared rather than allocated: the row only reads file.size, and a
      // real 41 MB buffer is enough to push a small box into swapping during a long run.
      const f = new File([new Uint8Array(8)], 'big.pdf', { type: 'application/pdf' });
      Object.defineProperty(f, 'size', { value: 41 * 1024 * 1024 });
      dt.items.add(f);
      const el = document.querySelector('#file'); el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(500);
    const txt = await p.evaluate(() => (document.querySelector('#list > li .fmeta') || {}).textContent || '');
    if (!/41\.0 MB/.test(txt)) throw new Error('meta: ' + txt);
    return txt.trim();
  });
  await check('ui', 'Every tool tab opens its own panel and hides the rest', '20 tabs', 'exactly one panel visible', async () => {
    const bad = await p.evaluate(async () => {
      const tabs = Array.from(document.querySelectorAll('.tab[data-tool]'));
      const problems = [];
      for (const tb of tabs) {
        tb.click();
        await new Promise(r => setTimeout(r, 40));
        const vis = Array.from(document.querySelectorAll('.ptools .panel')).filter(x => getComputedStyle(x).display !== 'none');
        const want = tb.getAttribute('data-tool');
        if (vis.length !== 1 || vis[0].getAttribute('data-panel') !== want) problems.push(want + ' -> ' + vis.map(v => v.getAttribute('data-panel')).join(','));
      }
      return { tabs: tabs.length, problems };
    });
    if (bad.problems.length) throw new Error(bad.problems.join(' | '));
    return bad.tabs + ' tabs, one panel each';
  });
  await check('ui', 'A tool with too few files refuses with a message', 'merge with one file', 'a visible refusal, no download', async () => {
    await p.evaluate(() => document.querySelector('.tab[data-tool="merge"]').click());
    await p.evaluate(async (live, FX) => {
      const dt = new DataTransfer();
      let u;
      if (live) { const s = atob(FX['ar-chrome.pdf']); u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i); }
      else { u = new Uint8Array(await (await fetch('/tests/samples/ar-chrome.pdf')).arrayBuffer()); }
      dt.items.add(new File([u], 'ar-chrome.pdf'));
      const el = document.querySelector('#toolFile'); el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
    }, env === 'live', FX);
    await sleep(400);
    await p.evaluate(() => document.querySelector('[data-run="merge"]').click());
    await sleep(500);
    const v = await p.evaluate(() => { const box = document.querySelector('[data-res="merge"]'); return box ? box.textContent.trim().slice(0, 140) : ''; });
    if (!v) throw new Error('no message shown');
    return JSON.stringify(v);
  });
  await check('ui', 'Mobile 390 px has no horizontal overflow', '390x844', 'scrollWidth <= 390', async () => {
    await p.setViewport({ width: 390, height: 844 });
    await p.reload({ waitUntil: 'networkidle2' }); await sleep(500);
    const v = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
    if (v.sw > v.cw + 1) throw new Error(JSON.stringify(v));
    await p.setViewport({ width: 1280, height: 1000 });
    return v.sw + ' <= ' + v.cw;
  });
  await check('ui', 'Help and About open, and Help is bilingual', 'help.html, about.html', 'both load, help has both languages', async () => {
    const v = await p.evaluate(async () => {
      const h = await (await fetch('help.html')).text();
      const a = await (await fetch('about.html')).text();
      return {
        helpAr: /قص الصفحات/.test(h), helpEn: /Crop pages/.test(h), about: /FileForge/.test(a),
        numeralAr: /الأرقام العربية المشرقية/.test(h), numeralEn: /Arabic-Indic numerals/.test(h),
        mdPdf: /Markdown[^<]{0,40}PDF|PDF[^<]{0,40}Markdown/i.test(h),
        cropHide: /يخفي ولا يحذف/.test(h) && /hides it and does not delete it/.test(h)
      };
    });
    if (!v.helpAr || !v.helpEn) throw new Error('help is not bilingual: ' + JSON.stringify(v));
    if (!v.numeralAr || !v.numeralEn) throw new Error('the numeral limit is missing from help: ' + JSON.stringify(v));
    if (v.mdPdf) throw new Error('help still claims a Markdown/PDF route');
    if (!v.cropHide) throw new Error('help does not say crop hides rather than deletes');
    return 'bilingual, numeral limit stated, crop wording fixed, no Markdown->PDF claim';
  });
  await check('ui', 'The manifest and icons are installable', 'manifest.webmanifest', 'name, start_url, standalone, 3 icons 200', async () => {
    const v = await p.evaluate(async () => {
      const m = await (await fetch('manifest.webmanifest')).json();
      const codes = [];
      for (const ic of m.icons) { const r = await fetch(ic.src); codes.push(ic.src + ':' + r.status + ':' + r.headers.get('content-type')); }
      return { name: m.name, start: m.start_url, display: m.display, icons: codes };
    });
    if (!v.name || !v.start) throw new Error(JSON.stringify(v));
    if (v.display !== 'standalone') throw new Error('display: ' + v.display);
    if (v.icons.length < 3 || v.icons.some(x => !/:200:/.test(x))) throw new Error(v.icons.join(' '));
    return v.name + ' · ' + v.icons.length + ' icons 200';
  });
  await require('./audit-ui-extra')({ p, env, FX, check, sleep });

  await check('ui', 'A conversion uploads nothing', 'sample.txt -> md', 'no request carries the file', async () => {
    await clear();
    const seen = [];
    const onReq = r => { const u = r.url(); if (!/^https?:\/\//.test(u)) return; if (/goatcounter|gc\.zgo\.at/.test(u)) return; seen.push(r.method() + ' ' + u.replace(/^https?:\/\/[^/]+/, '') + (r.postData() ? ' BODY' : '')); };
    p.on('request', onReq);
    await pickLocal(['sample.txt']);
    await p.evaluate(() => document.querySelector('#list .fctrl .btn.primary').click());
    for (let i = 0; i < 40; i++) { const r = await rows(); if (r[0] && r[0].dl) break; await sleep(150); }
    p.off('request', onReq);
    const withBody = seen.filter(s => / BODY$/.test(s));
    if (withBody.length) throw new Error('requests with a body: ' + withBody.join(', '));
    return seen.length + ' requests, none with a body';
  });

  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify({ env, base: BASE, build, when: new Date().toISOString(), errors: errs, results: R }, null, 1));
  const counts = R.reduce((a, r) => (a[r.status] = (a[r.status] || 0) + 1, a), {});
  const ran = R.filter(r => r.status !== 'SKIP').length;
  const skipped = R.filter(r => r.status === 'SKIP').length;
  const mismatch = (ran + skipped) !== EXPECTED;
  console.log('TOTAL', R.length, JSON.stringify(counts));
  console.log('CASES:', ran, 'run +', skipped, 'skipped =', ran + skipped, '(expected ' + EXPECTED + ')');
  if (mismatch) console.log('MISMATCH: the suite expected ' + EXPECTED + ' cases and produced ' + (ran + skipped));
  for (const r of R.filter(x => x.status === 'FAIL')) console.log('FAIL [' + r.group + '] ' + r.name + ' | ' + r.detail);
  if (errs.length) console.log('PAGE ERRORS:', errs.slice(0, 10).join(' | '));
  const failures = R.filter(x => x.status === 'FAIL').length + errs.length + (mismatch ? 1 : 0);
  console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
  console.log('written', OUT);
  await b.close();
  process.exitCode = failures ? 1 : 0;
})();
