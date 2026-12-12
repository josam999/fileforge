// Layout checks (390 px, English UI) and the parts of the tools card the earlier pass never exercised.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/ffrt2';
fs.mkdirSync(OUT, { recursive: true });

async function pick(page, tool, files) {
  await page.evaluate(async (tool, files) => {
    document.querySelector('.tab[data-tool="' + tool + '"]').click();
    const inp = document.getElementById('toolFile');
    inp.setAttribute('data-for', tool);
    const dt = new DataTransfer();
    for (const f of files) {
      const b = await (await fetch('/out-real/' + f)).blob();
      dt.items.add(new File([b], f, { type: f.endsWith('.pdf') ? 'application/pdf' : 'image/png' }));
    }
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  }, tool, files);
}

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  p.on('console', m => { if (m.type() === 'error') console.log('CONSOLE', m.text()); });
  const log = (...a) => console.log(...a);

  // ---------- 390 px: every tool panel open ----------
  await p.setViewport({ width: 390, height: 844, isMobile: true, hasTouch: true });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });
  const tools = await p.$$eval('#pdfTools .tab[data-tool]', els => els.map(e => e.getAttribute('data-tool')));
  log('tools:', tools.join(','));
  const overflow = await p.evaluate(async (tools) => {
    const bad = [];
    for (const t of tools) {
      document.querySelector('.tab[data-tool="' + t + '"]').click();
      await new Promise(r => setTimeout(r, 60));
      const panel = document.querySelector('[data-panel="' + t + '"]');
      const vw = document.documentElement.clientWidth;
      const r = panel.getBoundingClientRect();
      const wide = Array.from(panel.querySelectorAll('*')).filter(e => e.getBoundingClientRect().right > vw + 1).map(e => e.tagName + '.' + e.className);
      if (r.right > vw + 1 || wide.length) bad.push({ t, right: Math.round(r.right), vw, wide: wide.slice(0, 3) });
    }
    return bad;
  }, tools);
  log('panels overflowing 390px:', JSON.stringify(overflow));
  await p.evaluate(() => { document.querySelector('.tab[data-tool="numbers"]').click(); });
  await new Promise(r => setTimeout(r, 200));
  await p.screenshot({ path: '/downloads/ui-390-numbers.png' });
  await p.evaluate(() => { document.querySelector('.tab[data-tool="forms"]').click(); });
  await new Promise(r => setTimeout(r, 200));
  await p.screenshot({ path: '/downloads/ui-390-forms.png' });

  // ---------- English UI past the hero ----------
  await p.setViewport({ width: 1000, height: 900 });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });
  await p.click('#langBtn');
  await new Promise(r => setTimeout(r, 300));
  const lang = await p.evaluate(() => document.documentElement.lang + '|' + document.documentElement.dir);
  log('after switch:', lang);
  await p.evaluate(() => { document.querySelector('.tab[data-tool="watermark"]').click(); });
  await new Promise(r => setTimeout(r, 200));
  await p.evaluate(() => window.scrollTo(0, 900));
  await new Promise(r => setTimeout(r, 200));
  await p.screenshot({ path: '/downloads/ui-en-watermark.png' });
  const enText = await p.evaluate(() => {
    const panel = document.querySelector('[data-panel="watermark"]');
    const arabic = (panel.innerText.match(/[\u0600-\u06FF]/g) || []).length;
    return { arabicCharsInPanel: arabic, help: panel.querySelector('.muted') ? panel.querySelector('.muted').textContent.slice(0, 80) : '' };
  });
  log('english panel:', JSON.stringify(enText));

  // ---------- sign by typing ----------
  await p.evaluate(() => { document.querySelector('.tab[data-tool="sign"]').click(); });
  await pick(p, 'sign', ['arwiki.pdf']);
  await new Promise(r => setTimeout(r, 1200));
  const signUi = await p.evaluate(() => {
    const btns = Array.from(document.querySelectorAll('#pdfTools [data-sign-mode], .sigmode, button'));
    return btns.filter(b => /type|اكتب/i.test(b.textContent)).map(b => b.outerHTML.slice(0, 120));
  });
  log('sign type buttons:', JSON.stringify(signUi).slice(0, 300));
  await p.screenshot({ path: '/downloads/ui-sign.png' });

  await b.close();
})();
