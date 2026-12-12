const os=require('os');const path0=require('path');
// Regression harness for the PDF tools (the .ptools card), separate from the conversion matrix in jobs.json.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const { PDFDocument } = require('pdf-lib');

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/tests/harness.html');

  const results = await p.evaluate(async () => {
    const out = [];
    const get = async n => new File([await (await fetch('/tests/samples/' + n)).blob()], n);
    const b64 = async blob => {
      const ab = new Uint8Array(await blob.arrayBuffer());
      let s = '';
      for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
      return btoa(s);
    };
    const T = FF.tools;
    async function run(label, expect, fn) {
      const t0 = performance.now();
      try {
        const r = await fn();
        const o = { label, expect, ok: true, name: r && r.name, size: r && r.blob ? r.blob.size : null, type: r && r.blob ? r.blob.type : null, note: r && r.note, pages: r && r.pages, extra: r && r.extra, ms: Math.round(performance.now() - t0) };
        if (r && r.blob) o.b64 = await b64(r.blob);
        out.push(o);
      } catch (e) { out.push({ label, expect, ok: false, err: String(e.message || e) }); }
    }
    // signature png
    const sigPng = await (async () => {
      const c = document.createElement('canvas'); c.width = 400; c.height = 120;
      const x = c.getContext('2d'); x.fillStyle = '#111'; x.font = '48px serif'; x.fillText('Sami', 20, 80);
      const bl = await new Promise(res => c.toBlob(res, 'image/png'));
      return new Uint8Array(await bl.arrayBuffer());
    })();

    const ar = await get('ar-chrome.pdf'), en = await get('en-chrome.pdf');
    const png = await get('photo.png'), jpg = await get('photo.jpg');
    const formPdf = await get('form.pdf'), protPdf = await get('protected.pdf');
    await run('img2pdf', '2 pages', () => T.imagesToPdf([png, jpg], { quality: 85, name: 'images' }));
    await run('merge', '4 pages', () => T.mergePdfs([ar, en]));
    await run('split-ranges-one', '2 pages', () => T.splitPdf(ar, { ranges: '1-2' }));
    await run('split-ranges-two', '2 pages', () => T.splitPdf(ar, { ranges: '1,2' }));
    await run('split-perpage', 'zip 2', () => T.splitPdf(ar, { perPage: true }));
    await run('compress', '2 pages', () => T.compressPdf(ar, { quality: 60 }));
    await run('organize', '2 pages', () => T.organizePdf(ar, { items: [{ src: 2, rot: 90 }, { src: 1, rot: 0 }] }));
    await run('protect', 'pdf', () => T.protectPdf(ar, { password: 'test1234', level: 'aes' }));
    await run('numbers', '2 pages', () => T.addPageNumbers(ar, { position: 'bottom-center', style: 'n-of-total', start: 1 }));
    await run('watermark', '2 pages', () => T.addWatermark(ar, { text: 'DRAFT', opacity: 18, size: 48 }));
    await run('sign', '2 pages', () => T.signPdf(ar, { png: sigPng, page: 1, rect: { x: 0.6, y: 0.75, w: 0.25, h: 0.08 } }));
    await run('formFields', '5 fields', async () => { const r = await T.formFields(formPdf); return { blob: null, name: r.count + ' fields: ' + r.fields.map(f => f.name + '=' + f.type).join(','), pages: r.count }; });
    await run('fillForm', 'pdf', () => T.fillForm(formPdf, { values: { name: 'Sami', notes: 'line one', agree: true, city: 'Cairo', plan: 'pro' } }));
    await run('unlock-empty-pw', '2 pages', () => T.unlockPdf(protPdf, { password: '' }));
    await run('numbers-protected', '2 pages', () => T.addPageNumbers(protPdf, { position: 'bottom-center', style: 'n', start: 1 }));
    await run('watermark-protected', '2 pages', () => T.addWatermark(protPdf, { text: 'X', opacity: 18, size: 48 }));
    /* A crop of one page must never drop the rest of the document. The flattened crop
       used to rebuild the file from only the pages it was given, so cropping page 1 of a
       two-page file returned a one-page file with page 2 gone. */
    const cropRect = { x: 0.1, y: 0.2, w: 0.7, h: 0.5 };
    await run('crop-one', '2 pages', () => T.cropPdf(ar, { rect: cropRect, pages: [1] }));
    await run('crop-flat-one-keeps-pages', '2 pages', () => T.cropPdfFlatten(ar, { rect: cropRect, pages: [1] }));
    await run('crop-flat-all', '2 pages', () => T.cropPdfFlatten(ar, { rect: cropRect }));
    /* Compare has to catch a word that appears, which moves far fewer pixels than the
       threshold that exists to ignore antialiasing, and must still score two identical
       pages as zero. */
    const mkOne = async line => {
      const L = window.PDFLib || await new Promise(res => { const s = document.createElement('script'); s.src = 'vendor/pdf-lib.min.js'; s.onload = () => res(window.PDFLib); document.head.appendChild(s); });
      const d = await L.PDFDocument.create(), f = await d.embedFont(L.StandardFonts.Helvetica);
      const pg = d.addPage([595.28, 841.89]);
      pg.drawText(line, { x: 60, y: 700, size: 18, font: f });
      return new File([await d.save()], 'cmp.pdf', { type: 'application/pdf' });
    };
    const compareOf = async (a, b) => {
      const r = await T.comparePdfs(a, b, {});
      const html = await r.blob.text();
      return { blob: r.blob, name: 'compare.html', extra: { differ: +(html.match(/(\d+) page\(s\) differ/) || [])[1], textChanged: /text changed:/.test(html), row: (html.match(/<td class="(diff|same)">([\s\S]*?)<\/td>/) || [])[1] } };
    };
    await run('compare-word-added', '1 page differs', async () => compareOf(await mkOne('HELLO'), await mkOne('HELLO THERE')));
    await run('compare-identical', '0 pages differ', async () => compareOf(await mkOne('HELLO'), await mkOne('HELLO')));
    return out;
  });

  // verify what came back
  const OUT=path0.join(os.tmpdir(),'fileforge-tests','out-tools');fs.mkdirSync(OUT,{recursive:true});
  const { execFileSync } = require('child_process');
  let failures = 0;
  for (const r of results) {
    let verdict = '';
    if (!r.ok) { console.log('FAIL', r.label, '|', r.err); failures++; continue; }
    let file = null;
    if (r.b64) {
      file = path0.join(OUT, r.label + '__' + r.name);
      fs.writeFileSync(file, Buffer.from(r.b64, 'base64'));
    }
    if (r.expect && r.expect.indexOf('pages') > -1 && file && /pdf$/.test(file)) {
      try {
        const doc = await PDFDocument.load(fs.readFileSync(file));
        const want = parseInt((r.expect.match(/(\d+)\s*pages/) || [])[1], 10);
        verdict = 'pages=' + doc.getPageCount();
        if (want && doc.getPageCount() !== want) { verdict += ' EXPECTED ' + want; failures++; }
      } catch (e) { verdict = 'PARSE-ERR ' + e.message; failures++; }
    }
    if (r.label === 'compare-word-added' || r.label === 'compare-identical') {
      const want = r.label === 'compare-word-added' ? 1 : 0;
      const e = r.extra || {};
      if (e.differ !== want) { console.log('FAIL  ' + r.label + ': expected ' + want + ' changed page(s), got ' + e.differ); failures++; }
      else if (r.label === 'compare-word-added' && !e.textChanged) { console.log('FAIL  compare-word-added: the added word was not reported'); failures++; }
      else if (r.label === 'compare-identical' && e.textChanged) { console.log('FAIL  compare-identical: identical pages reported as a text change'); failures++; }
      else console.log('OK    ' + r.label + ': ' + e.differ + ' page(s) differ' + (e.textChanged ? ', text change reported' : '') + ' [' + e.row + ']');
    }
    /* The flattened crop of one page has to leave every other page exactly as it was,
       text included, and has to leave no text at all on the page it rebuilt. */
    if (r.label === 'crop-flat-one-keeps-pages' && file) {
      const pageText = (f, n) => { try { return execFileSync('pdftotext', ['-f', String(n), '-l', String(n), f, '-']).toString().trim(); } catch (e) { return 'PDFTOTEXT-ERR'; } };
      const src = pageText('tests/samples/ar-chrome.pdf', 2), got = pageText(file, 2);
      if (!src) console.log('NOTE  crop-flat-one-keeps-pages: source page 2 has no text to compare');
      else if (src !== got) { console.log('FAIL  crop-flat-one-keeps-pages: page 2 text changed (' + JSON.stringify(got.slice(0, 40)) + ')'); failures++; }
      else console.log('OK    crop-flat-one-keeps-pages: page 2 text identical to the source');
      if (pageText(file, 1)) { console.log('FAIL  crop-flat-one-keeps-pages: the cropped page still has text'); failures++; }
      else console.log('OK    crop-flat-one-keeps-pages: the cropped page has no text left');
    }
    if (/zip$/.test(file)) {
      try { verdict = 'zip: ' + execFileSync('unzip', ['-l', file]).toString().split('\n').filter(l => /\.pdf/.test(l)).length + ' pdfs'; }
      catch (e) { verdict = 'ZIP-ERR'; }
    }
    console.log('OK  ', r.label, '->', r.name, r.size, r.type, r.note || '', r.ms + 'ms', verdict);
  }
  console.log(failures ? 'FAILURES: ' + failures : 'ALL PASS');
  process.exitCode = failures ? 1 : 0;
  await b.close();
})();
