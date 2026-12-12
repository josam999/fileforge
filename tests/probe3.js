const puppeteer = require('puppeteer-core');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 320, height: 640 });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });
  const r = await p.evaluate(() => {
    const all = Array.from(document.querySelectorAll('body *')).map(e => {
      const b = e.getBoundingClientRect();
      return { t: e.tagName + '.' + String(e.className).slice(0, 18), l: Math.round(b.left), r: Math.round(b.right), w: Math.round(b.width), sw: e.scrollWidth };
    });
    all.sort((a, b) => (b.r - b.l) - (a.r - a.l));
    return { docSW: document.documentElement.scrollWidth, bodySW: document.body.scrollWidth, bodyW: document.body.getBoundingClientRect().width, top: all.slice(0, 6), minLeft: Math.min(...all.map(x => x.l)) };
  });
  console.log(JSON.stringify(r, null, 1));
  await b.close();
})();
