// Drive every tool panel through the real page and keep what each one produced.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');

const OUT = '/tmp/sweep';
fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));

const REAL = '/downloads/real/';
const SAMP = '/tmp/ff/tests/samples/';

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 1200, height: 1400 });
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  p.on('console', m => { if (m.type() === 'error' && !/favicon/.test(m.text())) console.log('CONSOLE', m.text().slice(0, 120)); });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });

  const load = f => {
    const full = fs.existsSync(REAL + f) ? REAL + f : SAMP + f;
    return { name: f, b64: fs.readFileSync(full).toString('base64') };
  };

  async function panel(tool, files, opts = {}, waitMs = 30000) {
    const payload = files.map(load);
    await p.evaluate(async (tool, payload, opts) => {
      document.querySelector('.tab[data-tool="' + tool + '"]').click();
      const inp = document.getElementById('toolFile');
      inp.setAttribute('data-for', tool);
      const dt = new DataTransfer();
      for (const f of payload) {
        const bin = atob(f.b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        dt.items.add(new File([arr], f.name));
      }
      inp.files = dt.files;
      inp.dispatchEvent(new Event('change', { bubbles: true }));
      await new Promise(r => setTimeout(r, 400));
      for (const k of Object.keys(opts)) {
        const el = document.getElementById(k);
        if (!el) continue;
        if (el.type === 'checkbox') el.checked = !!opts[k];
        else el.value = opts[k];
        el.dispatchEvent(new Event('input', { bubbles: true }));
        el.dispatchEvent(new Event('change', { bubbles: true }));
      }
      if (opts.__second) {
        const inp2 = document.getElementById('toolFile2');
        const bin = atob(opts.__second.b64);
        const arr = new Uint8Array(bin.length);
        for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
        const dt2 = new DataTransfer();
        dt2.items.add(new File([arr], opts.__second.name));
        inp2.files = dt2.files;
        inp2.dispatchEvent(new Event('change', { bubbles: true }));
        await new Promise(r => setTimeout(r, 300));
      }
    }, tool, payload, opts);
    await sleep(600);
    await p.evaluate((tool) => {
      const btn = document.querySelector('[data-run="' + tool + '"]');
      if (btn) btn.click();
    }, tool);
    const t0 = Date.now();
    let state = 'timeout';
    while (Date.now() - t0 < waitMs) {
      state = await p.evaluate((tool) => {
        const box = document.querySelector('[data-res="' + tool + '"]');
        if (!box) return 'nobox';
        if (box.querySelector('a[download]')) return 'ok';
        if (box.querySelector('.bad')) return 'bad';
        return 'wait';
      }, tool);
      if (state === 'ok' || state === 'bad') break;
      await sleep(400);
    }
    const res = await p.evaluate(async (tool) => {
      const box = document.querySelector('[data-res="' + tool + '"]');
      const a = box.querySelector('a[download]');
      const out = { text: box.innerText.replace(/\n+/g, ' | ').slice(0, 220) };
      if (a) {
        const blob = await (await fetch(a.href)).blob();
        const ab = new Uint8Array(await blob.arrayBuffer());
        let s = '';
        for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
        out.b64 = btoa(s);
        out.name = a.getAttribute('download');
        out.size = blob.size;
        out.type = blob.type;
      }
      return out;
    }, tool);
    let saved = null;
    if (res.b64) {
      const ext = path.extname(res.name || '') || (res.type === 'application/pdf' ? '.pdf' : '.bin');
      saved = path.join(OUT, tool + ext);
      fs.writeFileSync(saved, Buffer.from(res.b64, 'base64'));
    }
    delete res.b64;
    console.log(JSON.stringify({ tool, state, ...res, file: saved }));
    return res;
  }

  await panel('img2pdf', ['photo.jpg', 'photo.png'], { tImgQ: '85' }, 20000);
  await panel('merge', ['arxiv.pdf', 'rotated.pdf'], {}, 20000);
  await panel('split', ['arxiv.pdf'], { tRanges: '1-2,5' }, 20000);
  await panel('compress', ['arxiv.pdf'], { tPdfQ: '55', tPdfTarget: '' }, 40000);
  await panel('compress', ['arxiv.pdf'], { tPdfTarget: '0.8' }, 60000);
  await panel('protect', ['arxiv.pdf'], { tProtPw: 'Test1234', tProtLevel: 'print' }, 20000);
  await panel('unlock', ['scan-protected.pdf'], { tUnlockPw: '' }, 20000);
  await panel('numbers', ['arxiv.pdf'], { tNumPos: 'bottom-center', tNumStyle: 'n-of-total', tNumAr: '1', tNumStart: '1' }, 20000);
  await panel('watermark', ['arxiv.pdf'], { tWmText: 'مسودة - نسخة غير نهائية', tWmOpacity: '20', tWmSize: '56' }, 20000);
  await panel('pagesize', ['rotated.pdf'], { tPaper: 'a4', tOrient: 'auto', tMargin: '0' }, 20000);
  await panel('insert', ['arxiv.pdf'], { __second: load('w9.pdf'), tInsertAfter: '2' }, 25000);
  await panel('meta', ['arxiv.pdf'], { tMetaTitle: 'عنوان تجريبي', tMetaAuthor: 'سامي', tMetaSubject: 'اختبار', tMetaKeywords: 'pdf, test' }, 20000);
  await panel('longimg', ['arxiv.pdf'], { tLongW: '600', tLongFmt: 'jpg' }, 60000);
  await panel('extract', ['arxiv.pdf'], { tExtractMin: '0' }, 25000);
  await panel('compare', ['arxiv.pdf'], { __second: load('rotated.pdf') }, 60000);
  await panel('nup', ['arxiv.pdf'], { tNupPer: '4', tNupPaper: 'a4', tNupOrient: 'auto', tNupBorder: true }, 30000);
  await b.close();
})();
