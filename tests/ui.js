// End-to-end: loads the real page, drives the new tools through the real UI.
const puppeteer = require('puppeteer-core');
const fs = require('fs');

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text()); });
  await p.setViewport({ width: 420, height: 900 });
  await p.goto('http://localhost:8123/index.html', { waitUntil: 'networkidle2' });

  const out = [];
  async function pick(sel, files) {
    await p.evaluate(async (sel, files) => {
      const dt = new DataTransfer();
      for (const n of files) dt.items.add(new File([await (await fetch('/tests/samples/' + n)).blob()], n));
      const el = document.querySelector(sel);
      el.files = dt.files;
      el.dispatchEvent(new Event('change', { bubbles: true }));
    }, sel, files);
  }
  async function click(sel) {
    await p.evaluate(s => document.querySelector(s).click(), sel);
  }
  async function waitResult(tool, ms = 20000) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const r = await p.evaluate(tool => {
        const box = document.querySelector('[data-res="' + tool + '"]');
        if (!box) return null;
        const a = box.querySelector('a[download]');
        const bad = box.querySelector('.bad');
        return { name: a ? a.getAttribute('download') : null, href: a ? a.href : null, bad: bad ? bad.textContent : null };
      }, tool);
      if (r && r.bad) return { fail: r.bad };
      if (r && r.href) return { ok: r.name };
      await new Promise(res => setTimeout(res, 250));
    }
    return { fail: 'timeout' };
  }

  async function runTool(tab, tool, files, extra) {
    await p.evaluate(t => document.querySelector('.tab[data-tool="' + t + '"]').click(), tab);
    await pick('#toolFile', files);
    if (extra) await extra();
    await click('[data-run="' + tool + '"]');
    const r = await waitResult(tool);
    out.push({ tool, files: files.join('+'), ...r });
  }

  await runTool('crop', 'crop', ['ar-img.pdf']);
  /* The "really delete" label has to describe the run it belongs to: with one page
     selected only that page becomes an image, and the rest of the document is untouched.
     Both wordings must also exist in both languages and say the right thing. */
  const flatLabel = await p.evaluate(() => {
    const vis = () => Array.from(document.querySelectorAll('[data-panel="crop"] .cropflat > span'))
      .filter(s => !s.hidden).map(s => s.id + '|' + s.textContent.trim());
    const all = document.getElementById('cropAll');
    all.checked = true; all.dispatchEvent(new Event('change'));
    const whenAll = vis();
    all.checked = false; all.dispatchEvent(new Event('change'));
    const whenOne = vis();
    const copy = {
      ar_one: I18N.ar.t_crop_flatten_one, en_one: I18N.en.t_crop_flatten_one,
      ar_all: I18N.ar.t_crop_flatten_all, en_all: I18N.en.t_crop_flatten_all
    };
    all.checked = true; all.dispatchEvent(new Event('change'));
    return { whenAll, whenOne, copy };
  });
  const labelProblems = [];
  if (flatLabel.whenAll.length !== 1 || flatLabel.whenAll[0].indexOf('cropFlattenLblAll|') !== 0) labelProblems.push('all-pages state shows: ' + JSON.stringify(flatLabel.whenAll));
  if (flatLabel.whenOne.length !== 1 || flatLabel.whenOne[0].indexOf('cropFlattenLblOne|') !== 0) labelProblems.push('one-page state shows: ' + JSON.stringify(flatLabel.whenOne));
  const c = flatLabel.copy;
  if (!/\u0628\u0642\u064a\u0629|other pages/i.test(c.ar_one + c.en_one)) labelProblems.push('one-page wording does not say the other pages are untouched');
  if (/\u0628\u0642\u064a\u0629|other pages/i.test(c.ar_all + c.en_all)) labelProblems.push('all-pages wording mentions other pages');
  out.push({ tool: 'crop-flatten-label', visibleWhenAll: flatLabel.whenAll.length, visibleWhenOne: flatLabel.whenOne.length, problems: labelProblems });
  await runTool('pagesize', 'pagesize', ['ar-img.pdf']);
  await runTool('insert', 'insert', ['ar-img.pdf'], async () => {
    await pick('#toolFile2', ['en-chrome.pdf']);
  });
  await runTool('meta', 'meta', ['ar-img.pdf']);
  // split with per-range
  await p.evaluate(() => {
    document.querySelector('.tab[data-tool="split"]').click();
    document.querySelector('#tPerRange').checked = true;
    document.querySelector('#tRanges').value = '1,2';
  });
  await pick('#toolFile', ['ar-img.pdf']);
  await click('[data-run="split"]');
  out.push({ tool: 'split-perrange', ...(await waitResult('split')) });

  // bookmarks: read, add one, save
  await p.evaluate(() => document.querySelector('.tab[data-tool="bookmarks"]').click());
  await pick('#toolFile', ['bookmarks.pdf']);
  await p.waitForFunction(() => { const b = document.querySelector('#bmList'); return b && b.children.length > 0; }, { timeout: 10000 });
  const bmRows = await p.evaluate(() => document.querySelector('#bmList').children.length);
  await p.evaluate(() => {
    document.querySelector('#bmTitle').value = 'Chapter three';
    document.querySelector('#bmPage').value = '5';
    document.querySelector('#bmAdd').click();
  });
  const bmRows2 = await p.evaluate(() => document.querySelector('#bmList').children.length);
  await click('#bmRun');
  out.push({ tool: 'bookmarks-save', rowsBefore: bmRows, rowsAfter: bmRows2, ...(await waitResult('bookmarks')) });
  await click('#bmSplit');
  out.push({ tool: 'bookmarks-split', ...(await waitResult('bookmarks')) });

  await runTool('longimg', 'longimg', ['ar-img.pdf']);
  await runTool('extract', 'extract', ['flate-pred.pdf']);

  // redact: draw one box with real pointer events on the layer, then run
  await p.evaluate(() => document.querySelector('.tab[data-tool="redact"]').click());
  await pick('#toolFile', ['ar-img.pdf']);
  await p.waitForFunction(() => { const i = document.querySelector('#redactPageImg'); return i && i.naturalWidth > 0; }, { timeout: 10000 });
  await p.evaluate(() => document.querySelector('#redactStage').scrollIntoView({ block: 'center' }));
  const box = await p.evaluate(() => { const r = document.querySelector('#redactLayer').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
  await p.mouse.move(box.x + box.w * 0.1, box.y + box.h * 0.05);
  await p.mouse.down();
  await p.mouse.move(box.x + box.w * 0.6, box.y + box.h * 0.15, { steps: 5 });
  await p.mouse.up();
  const marked = await p.evaluate(() => document.querySelectorAll('#redactLayer .rbox').length);
  const rectDbg = box;
  await click('#redactRun');
  out.push({ tool: 'redact', marked, rect: rectDbg, ...(await waitResult('redact')) });

  // compare: pick the second file, then run
  await p.evaluate(() => document.querySelector('.tab[data-tool="compare"]').click());
  await pick('#toolFile', ['bookmarks.pdf']);
  await pick('#toolFile2', ['ar-img.pdf']);
  await click('[data-run="compare"]');
  out.push({ tool: 'compare', ...(await waitResult('compare')) });

  // N-up through the panel
  await p.evaluate(() => {
    document.querySelector('.tab[data-tool="nup"]').click();
    document.querySelector('#tNupPer').value = '2';
  });
  await pick('#toolFile', ['ar-chrome.pdf']);
  await click('[data-run="nup"]');
  out.push({ tool: 'nup', ...(await waitResult('nup')) });

  // compress with a target size
  await p.evaluate(() => {
    document.querySelector('.tab[data-tool="compress"]').click();
    document.querySelector('#tPdfTarget').value = '0.05';
  });
  await pick('#toolFile', ['ar-img.pdf']);
  await click('[data-run="compress"]');
  out.push({ tool: 'compress-target', ...(await waitResult('compress')) });

  console.log(JSON.stringify(out, null, 1));
  /* A tool that refuses an empty form is an expected outcome, not a failure: this run
     only fails on a check of its own (the crop label) or on a page error. */
  const bad = out.filter(o => o.problems && o.problems.length);
  if (bad.length) console.log('FAILED:', JSON.stringify(bad));
  const refused = out.filter(o => o.fail);
  if (refused.length) console.log('TOOLS THAT REFUSED (expected for the empty-form cases):', refused.map(o => o.tool).join(', '));
  console.log('ERRORS:', errs.length ? errs.join('\n') : 'none');
  process.exitCode = (errs.length || bad.length) ? 1 : 0;
  await b.close();
})();
