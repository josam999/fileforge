// Does a real mouse drag on the crop corner grip resize the box?
const puppeteer = require('puppeteer-core');
const fs = require('fs');

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1000, height: 1400 });
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });

  // open the crop panel and hand it a real PDF through the real file input
  await p.evaluate(async () => {
    document.querySelector('.tab[data-tool="crop"]').click();
    const inp = document.getElementById('toolFile');
    inp.setAttribute('data-for', 'crop');
    const blob = await (await fetch('/out-real/arwiki.pdf')).blob();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'arwiki.pdf', { type: 'application/pdf' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForFunction(() => {
    const img = document.getElementById('cropPageImg');
    return img && img.src && img.complete && img.naturalWidth > 0 && !document.getElementById('cropBox').hidden;
  }, { timeout: 30000 });
  await new Promise(r => setTimeout(r, 500));
  await p.$eval('#cropStage', e => e.scrollIntoView({ block: 'center', inline: 'center' }));
  await new Promise(r => setTimeout(r, 400));

  await p.$eval('#cropGrip', e => e.scrollIntoView({ block: 'center' }));
  await new Promise(r => setTimeout(r, 300));
  const before = await p.$eval('#cropInfo', e => e.textContent);
  const grip = await p.$eval('#cropGrip', e => {
    const r = e.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width, h: r.height };
  });
  console.log('grip', JSON.stringify(grip), 'before', before);
  await p.mouse.move(grip.x, grip.y);
  await p.mouse.down();
  for (let i = 1; i <= 10; i++) { await p.mouse.move(grip.x + i * 4, grip.y + i * 3); await new Promise(r => setTimeout(r, 15)); }
  await p.mouse.up();
  await new Promise(r => setTimeout(r, 200));
  const after = await p.$eval('#cropInfo', e => e.textContent);
  const box = await p.$eval('#cropBox', e => ({ w: e.offsetWidth, h: e.offsetHeight }));
  console.log('after', after, 'box', JSON.stringify(box));
  await p.screenshot({ path: '/downloads/crop-drag.png' });

  // and a drag of the whole box, to be sure moving still works
  await p.$eval('#cropStage', e => e.scrollIntoView({ block: 'center', inline: 'center' }));
  await new Promise(r => setTimeout(r, 300));
  const boxCenter = await p.$eval('#cropBox', e => { const r = e.getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height / 2 }; });
  await p.mouse.move(boxCenter.x, boxCenter.y);
  await p.mouse.down();
  for (let i = 1; i <= 8; i++) { await p.mouse.move(boxCenter.x - i * 3, boxCenter.y - i * 2); await new Promise(r => setTimeout(r, 15)); }
  await p.mouse.up();
  await new Promise(r => setTimeout(r, 200));
  console.log('after move', await p.$eval('#cropInfo', e => e.textContent), JSON.stringify(await p.$eval('#cropBox', e => ({ left: e.offsetLeft, top: e.offsetTop }))));
  await b.close();
})();
