// Keyboard-only job, English across every panel, and contrast on the text that matters.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1200, height: 1000 });
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });

  // ---- English across every panel ----
  await p.click('#langBtn');
  await sleep(300);
  const lang = await p.evaluate(() => document.documentElement.lang + '/' + document.documentElement.dir);
  const tools = await p.$$eval('#pdfTools .tab[data-tool]', els => els.map(e => e.getAttribute('data-tool')));
  const arabicLeft = await p.evaluate(async (tools) => {
    const bad = [];
    for (const t of tools) {
      document.querySelector('.tab[data-tool="' + t + '"]').click();
      await new Promise(r => setTimeout(r, 60));
      const panel = document.querySelector('[data-panel="' + t + '"]');
      const txt = panel.innerText;
      const ar = (txt.match(/[\u0600-\u06FF]+/g) || []);
      if (ar.length) bad.push({ t, words: Array.from(new Set(ar)).slice(0, 6) });
    }
    // main page areas too
    const areas = { hero: '.hero', opts: '#opts', matrix: '#matrix', foot: '.foot', header: '.top' };
    for (const k of Object.keys(areas)) {
      const el = document.querySelector(areas[k]);
      if (!el) continue;
      const ar = (el.innerText.match(/[\u0600-\u06FF]+/g) || []);
      if (ar.length) bad.push({ t: k, words: Array.from(new Set(ar)).slice(0, 6) });
    }
    return bad;
  }, tools);
  console.log('lang:', lang);
  console.log('arabic left in English UI:', JSON.stringify(arabicLeft));

  // ---- contrast ----
  const contrast = await p.evaluate(() => {
    const lum = (c) => {
      const m = c.match(/rgba?\(([^)]+)\)/);
      if (!m) return null;
      const [r, g, b, a] = m[1].split(',').map(Number);
      if (a === 0) return null;
      const f = v => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); };
      return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b);
    };
    const bgOf = (el) => {
      let e = el;
      while (e && e !== document.documentElement) {
        const c = getComputedStyle(e).backgroundColor;
        if (c && !/rgba\(0, 0, 0, 0\)/.test(c) && lum(c) !== null) return c;
        e = e.parentElement;
      }
      return 'rgb(255,255,255)';
    };
    const ratio = (a, b) => { const l1 = lum(a), l2 = lum(b); if (l1 === null || l2 === null) return null; const hi = Math.max(l1, l2), lo = Math.min(l1, l2); return +((hi + 0.05) / (lo + 0.05)).toFixed(2); };
    const samples = [
      ['body text', document.querySelector('.hero p')],
      ['muted help', document.querySelector('.panel .muted')],
      ['limit line', document.querySelector('.lim') || document.querySelector('.sizes')],
      ['primary button', document.querySelector('.btn.primary')],
      ['tab', document.querySelector('.tab')],
      ['footer', document.querySelector('.foot')],
      ['badge', document.querySelector('.badge') || document.querySelector('.chip')],
    ];
    return samples.filter(s => s[1]).map(([name, el]) => {
      const cs = getComputedStyle(el);
      return { name, size: cs.fontSize, weight: cs.fontWeight, ratio: ratio(cs.color, bgOf(el)) };
    });
  });
  console.log('contrast:', JSON.stringify(contrast));

  // ---- keyboard-only job: pick via the keyboard, run, and download ----
  await p.evaluate(() => { document.querySelector('.tab[data-tool="numbers"]').click(); });
  const data = fs.readFileSync('/tmp/ff/out-real/arxiv.pdf').toString('base64');
  await p.evaluate(async (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const inp = document.getElementById('toolFile');
    inp.setAttribute('data-for', 'numbers');
    const dt = new DataTransfer();
    dt.items.add(new File([arr], 'arxiv.pdf', { type: 'application/pdf' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }, data);
  await sleep(800);
  // focus the run button the way a keyboard user would reach it, then press Enter
  const focused = await p.evaluate(() => {
    const btn = document.querySelector('[data-run="numbers"]');
    btn.focus();
    return document.activeElement === btn;
  });
  await p.keyboard.press('Enter');
  let ok = false;
  for (let i = 0; i < 40; i++) {
    await sleep(400);
    ok = await p.evaluate(() => !!document.querySelector('[data-res="numbers"] a[download]'));
    if (ok) break;
  }
  const focusable = await p.evaluate(() => {
    const a = document.querySelector('[data-res="numbers"] a[download]');
    if (!a) return null;
    a.focus();
    return { focused: document.activeElement === a, hasText: !!a.textContent.trim(), href: !!a.getAttribute('href') };
  });
  console.log('keyboard job:', JSON.stringify({ runFocused: focused, produced: ok, link: focusable }));

  // ---- screen reader sanity: names of the main controls ----
  const names = await p.evaluate(() => {
    const out = [];
    document.querySelectorAll('button, a[href], input, select').forEach(el => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 && r.height === 0) return;
      const name = el.getAttribute('aria-label') || (el.labels && el.labels[0] && el.labels[0].textContent) || el.textContent.trim() || el.value || el.id;
      if (!name) out.push(el.tagName + '#' + el.id);
    });
    return out.slice(0, 10);
  });
  console.log('controls with no name:', JSON.stringify(names));
  await b.close();
})();
