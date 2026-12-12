// The forms panel on a real IRS form: readable labels, the XFA note, and no download when nothing was typed.
const puppeteer = require('puppeteer-core');
const sleep = ms => new Promise(r => setTimeout(r, ms));

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1000, height: 1200 });
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });
  await p.evaluate(async () => {
    document.querySelector('.tab[data-tool="forms"]').click();
    const inp = document.getElementById('toolFile');
    inp.setAttribute('data-for', 'forms');
    const blob = await (await fetch('/out-real/f1040.pdf')).blob();
    const dt = new DataTransfer();
    dt.items.add(new File([blob], 'f1040.pdf', { type: 'application/pdf' }));
    inp.files = dt.files;
    inp.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await p.waitForFunction(() => document.querySelectorAll('#formFields .fld').length > 0, { timeout: 40000 });
  await sleep(600);
  const info = await p.evaluate(() => {
    const labs = Array.from(document.querySelectorAll('#formFields .fld label')).slice(0, 6).map(l => l.textContent.trim());
    const note = document.querySelector('[data-res="forms"]') ? document.querySelector('[data-res="forms"]').innerText.trim() : '';
    return { count: document.querySelectorAll('#formFields .fld').length, labs, note };
  });
  console.log(JSON.stringify(info, null, 1));
  await p.evaluate(() => document.getElementById('formsRun').click());
  await sleep(1500);
  const after = await p.evaluate(() => {
    const box = document.querySelector('[data-res="forms"]');
    return { text: box.innerText.trim().slice(0, 200), hasDownload: !!box.querySelector('a[download]') };
  });
  console.log('after empty run:', JSON.stringify(after));
  await p.screenshot({ path: '/downloads/ui-forms.png' });
  await b.close();
})();
