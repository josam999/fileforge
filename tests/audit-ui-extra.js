/* UI-level versions of the cases that failed the earlier audit, so a fix in the core
   cannot come back broken through the panel that calls it. */
module.exports = async function ({ p, env, FX, check, sleep }) {
  const put = async (sel, name) => p.evaluate(async (sel, name, FX) => {
    const dt = new DataTransfer();
    const s = atob(FX[name]); const u = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i);
    dt.items.add(new File([u], name));
    const el = document.querySelector(sel); el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
  }, sel, name, FX);
  const waitHref = async (res, ms) => {
    for (let i = 0; i < ms / 200; i++) {
      const h = await p.evaluate(r => { const a = document.querySelector('[data-res="' + r + '"] a[download]'); return a ? a.href : null; }, res);
      if (h) return h;
      await sleep(200);
    }
    return null;
  };

  await check('ui', 'Page numbers through the panel: a start of 0 writes 0,1', 'numbers panel', 'the downloaded file reads 0 then 1', async () => {
    await p.evaluate(() => document.querySelector('.tab[data-tool="numbers"]').click());
    await put('#toolFile', 'ar-chrome.pdf');
    await sleep(400);
    await p.evaluate(() => { document.querySelector('#tNumStart').value = '0'; document.querySelector('#tNumStyle').value = 'n'; document.querySelector('#tNumPos').value = 'bottom-center'; document.querySelector('[data-run="numbers"]').click(); });
    const href = await waitHref('numbers', 20000);
    if (!href) throw new Error('no download link appeared');
    const pages = await p.evaluate(async (href) => {
      const u = new Uint8Array(await (await fetch(href)).arrayBuffer());
      const L = await new Promise(res => { if (window.pdfjsLib) return res(window.pdfjsLib); const s = document.createElement('script'); s.src = 'vendor/pdf.min.js'; s.onload = () => res(window.pdfjsLib); document.head.appendChild(s); });
      const doc = await L.getDocument({ data: u, isEvalSupported: false }).promise;
      const out = [];
      for (let i = 1; i <= doc.numPages; i++) { const pg = await doc.getPage(i); const tc = await pg.getTextContent(); out.push(tc.items.map(x => x.str).join('').trim()); }
      return out;
    }, href);
    if (!/(^|\D)0(\D|$)/.test(pages[0])) throw new Error('page 1 reads ' + JSON.stringify(pages[0]));
    return JSON.stringify(pages);
  });

  await check('ui', 'Signature: typed style, page 2 selected, signs page 2 only', 'sign panel', 'the typed signature lands on page 2', async () => {
    await p.evaluate(() => document.querySelector('.tab[data-tool="sign"]').click());
    await put('#toolFile', 'crop-sentinel.pdf');
    await sleep(900);
    await p.evaluate(() => { const t = document.querySelector('#sigText'); if (t) { t.value = 'Sami'; t.dispatchEvent(new Event('input', { bubbles: true })); } });
    await sleep(700);
    const canNext = await p.evaluate(() => { const n = document.querySelector('#sigNext'); return n && !n.disabled; });
    if (!canNext) throw new Error('the next-page button is disabled on a 2-page file');
    await p.click('#sigNext'); await sleep(600);
    const lbl = await p.evaluate(() => document.querySelector('#sigPageLbl').textContent.trim());
    if (!/2/.test(lbl)) throw new Error('page label after next: ' + lbl);
    await p.evaluate(() => { const a = document.querySelector('#sigApply'); if (a) { a.value = 'one'; a.dispatchEvent(new Event('change', { bubbles: true })); } });
    await p.click('#signRun');
    const href = await waitHref('sign', 20000);
    if (!href) throw new Error('no signed file appeared');
    const n = await p.evaluate(async (href) => {
      const u = new Uint8Array(await (await fetch(href)).arrayBuffer());
      const L = await new Promise(res => { if (window.PDFLib) return res(window.PDFLib); const s = document.createElement('script'); s.src = 'vendor/pdf-lib.min.js'; s.onload = () => res(window.PDFLib); document.head.appendChild(s); });
      const doc = await L.PDFDocument.load(u, { ignoreEncryption: true });
      return doc.getPages().map(pg => { let k = 0; try { const r = pg.node.Resources(); const xo = r && r.lookup(L.PDFName.of('XObject')); if (xo && xo.keys) xo.keys().forEach(kk => { const o = xo.lookup(kk); if (o && o.dict && String(o.dict.get(L.PDFName.of('Subtype'))) === '/Image') k++; }); } catch (e) {} return k; });
    }, href);
    if (n[0] !== 0 || n[1] < 1) throw new Error('images per page: ' + JSON.stringify(n));
    return 'page label "' + lbl + '", images per page ' + JSON.stringify(n);
  });

  await check('ui', 'Compress to an impossible target says the target was not reached', 'compress panel', 'the miss notice, not a silent bigger file', async () => {
    await p.evaluate(() => document.querySelector('.tab[data-tool="compress"]').click());
    await put('#toolFile', 'longscan.pdf');
    await sleep(500);
    await p.evaluate(() => { document.querySelector('#tPdfTarget').value = '0.02'; document.querySelector('[data-run="compress"]').click(); });
    let txt = '';
    for (let i = 0; i < 150; i++) { txt = await p.evaluate(() => { const b = document.querySelector('[data-res="compress"]'); return b ? b.textContent : ''; }); if (/لم يصل|could not reach/.test(txt)) break; await sleep(300); }
    if (!/لم يصل|could not reach/.test(txt)) throw new Error('notice: ' + JSON.stringify(txt.slice(0, 200)));
    return JSON.stringify(txt.replace(/\s+/g, ' ').slice(0, 140));
  });

  await check('ui', 'Crop flatten label follows the page selection', 'crop panel', 'one wording for the page, another for all pages', async () => {
    const v = await p.evaluate(() => {
      const vis = () => Array.from(document.querySelectorAll('[data-panel="crop"] .cropflat > span')).filter(s => !s.hidden).map(s => s.id);
      const all = document.querySelector('#cropAll');
      all.checked = true; all.dispatchEvent(new Event('change'));
      const a = vis();
      all.checked = false; all.dispatchEvent(new Event('change'));
      const o = vis();
      all.checked = true; all.dispatchEvent(new Event('change'));
      return { all: a, one: o };
    });
    if (v.all.length !== 1 || !/All/.test(v.all[0])) throw new Error('all-pages state: ' + JSON.stringify(v.all));
    if (v.one.length !== 1 || !/One/.test(v.one[0])) throw new Error('one-page state: ' + JSON.stringify(v.one));
    return v.all[0] + ' / ' + v.one[0];
  });

  await check('ui', 'A file above the 300 MB hard limit is refused', 'clip.mp4 sized 301 MB', 'a refusal, no queue row', async () => {
    await p.evaluate(() => { const c = document.querySelector('#clearAll'); if (c) c.click(); });
    await sleep(150);
    const seen = await p.evaluate(() => {
      window.__alerts = [];
      const realAlert = window.alert;
      window.alert = m => { window.__alerts.push(String(m)); };
      const dt = new DataTransfer();
      const f = new File([new Uint8Array(8)], 'huge.pdf', { type: 'application/pdf' });
      Object.defineProperty(f, 'size', { value: 301 * 1024 * 1024 });
      dt.items.add(f);
      const el = document.querySelector('#file'); el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
      const rows = document.querySelectorAll('#list > li').length;
      window.alert = realAlert;
      return { rows, alerts: window.__alerts };
    });
    if (seen.rows !== 0) throw new Error('a row was added for a 301 MB file');
    if (!seen.alerts.length) throw new Error('no refusal message');
    return JSON.stringify(seen.alerts[0].slice(0, 100));
  });

  await check('ui', 'Three files with the same name keep three distinct ZIP entries', 'same.txt x3', 'three different names in the ZIP', async () => {
    await p.evaluate(() => { const c = document.querySelector('#clearAll'); if (c) c.click(); });
    await sleep(150);
    await p.evaluate(() => {
      const dt = new DataTransfer();
      for (const body of ['A', 'BB', 'CCC']) dt.items.add(new File([body], 'same.txt', { type: 'text/plain' }));
      const el = document.querySelector('#file'); el.files = dt.files; el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await sleep(300);
    await p.evaluate(() => document.querySelector('#convertAll').click());
    for (let i = 0; i < 80; i++) {
      const done = await p.evaluate(() => Array.from(document.querySelectorAll('#list > li a[download]')).length);
      if (done === 3) break;
      await sleep(200);
    }
    const zip = await p.evaluate(async () => {
      const a = document.querySelector('#zipAll');
      if (a.hidden) return { hidden: true };
      const realClick = HTMLAnchorElement.prototype.click;
      window.__zipUrl = null;
      HTMLAnchorElement.prototype.click = function () { window.__zipUrl = this.href; };
      a.click();
      for (let i = 0; i < 100 && !window.__zipUrl; i++) await new Promise(r => setTimeout(r, 150));
      HTMLAnchorElement.prototype.click = realClick;
      const url = window.__zipUrl;
      if (!url) return { noUrl: true };
      const u = new Uint8Array(await (await fetch(url)).arrayBuffer());
      let s = ''; for (let i = 0; i < u.length; i++) s += String.fromCharCode(u[i]);
      const names = (s.match(/same[^\x00-\x1f]*?\.md/g) || []);
      return { size: u.length, names: Array.from(new Set(names)) };
    });
    if (zip.hidden) throw new Error('the ZIP button stayed hidden');
    if (!zip.names || zip.names.length !== 3) throw new Error('zip: ' + JSON.stringify(zip) + ' downloads: ' + JSON.stringify(await p.evaluate(() => Array.from(document.querySelectorAll('#list > li a[download]')).map(a => a.getAttribute('download')))));
    return zip.names.join(', ');
  });
};
