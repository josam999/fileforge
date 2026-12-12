const puppeteer = require('puppeteer-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 320, height: 640 });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });
  const wide = await p.evaluate(() => {
    const vw = document.documentElement.clientWidth;
    return Array.from(document.querySelectorAll('body *')).filter(e => e.getBoundingClientRect().right > vw + 1)
      .map(e => ({ tag: e.tagName, cls: String(e.className).slice(0, 30), right: Math.round(e.getBoundingClientRect().right), w: Math.round(e.getBoundingClientRect().width), text: (e.textContent || '').trim().slice(0, 30) })).slice(0, 8);
  });
  console.log('320 overflow:', JSON.stringify(wide));

  // keyboard only: tab through the page and count focusable stops in the tools card
  await p.setViewport({ width: 1200, height: 1000 });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });
  const kb = await p.evaluate(async () => {
    const seq = [];
    for (let i = 0; i < 25; i++) {
      document.activeElement && document.activeElement.blur && document.activeElement.blur();
      break;
    }
    return seq;
  });
  const stops = [];
  await p.keyboard.press('Tab');
  for (let i = 0; i < 30; i++) {
    const info = await p.evaluate(() => {
      const a = document.activeElement;
      if (!a) return null;
      const r = a.getBoundingClientRect();
      return { tag: a.tagName, id: a.id || '', cls: String(a.className).slice(0, 20), label: (a.getAttribute('aria-label') || a.textContent || '').trim().slice(0, 30), visible: r.width > 0 && r.height > 0 };
    });
    stops.push(info);
    await p.keyboard.press('Tab');
  }
  console.log('tab stops:', JSON.stringify(stops.filter(Boolean).slice(0, 18)));

  // aria/label audit on the tool panels
  const a11y = await p.evaluate(() => {
    const inputs = Array.from(document.querySelectorAll('#pdfTools input, #pdfTools select, #pdfTools textarea'));
    const unlabelled = inputs.filter(el => {
      if (el.id && document.querySelector('label[for="' + el.id + '"]')) return false;
      if (el.getAttribute('aria-label') || el.getAttribute('aria-labelledby')) return false;
      return !el.closest('label');
    }).map(el => el.tagName + '#' + (el.id || '') + '.' + String(el.className).slice(0, 16));
    const buttons = Array.from(document.querySelectorAll('#pdfTools button'));
    const emptyBtns = buttons.filter(b => !b.textContent.trim() && !b.getAttribute('aria-label') && !b.getAttribute('title')).map(b => b.id || b.className);
    return { inputs: inputs.length, unlabelled: unlabelled.slice(0, 10), unlabelledCount: unlabelled.length, emptyButtons: emptyBtns.slice(0, 6) };
  });
  console.log('a11y:', JSON.stringify(a11y));
  await b.close();
})();
