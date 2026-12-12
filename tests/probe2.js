const puppeteer = require('puppeteer-core');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  for (const [w, h, tool] of [[320, 640, 'watermark'], [320, 640, 'numbers'], [320, 640, 'crop'], [320, 640, 'sign'], [320, 640, 'compare']]) {
    await p.setViewport({ width: w, height: h });
    await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });
    await p.evaluate(t => document.querySelector('.tab[data-tool="' + t + '"]').click(), tool);
    await new Promise(r => setTimeout(r, 400));
    const res = await p.evaluate(() => {
      const vw = document.documentElement.clientWidth;
      const wide = Array.from(document.querySelectorAll('body *')).filter(e => e.getBoundingClientRect().right > vw + 1)
        .map(e => e.tagName + '.' + String(e.className).slice(0, 20) + ':' + Math.round(e.getBoundingClientRect().right));
      return { vw, scrollW: document.documentElement.scrollWidth, wide: wide.slice(0, 5) };
    });
    console.log(tool, w + 'x' + h, JSON.stringify(res));
  }
  await b.close();
})();
