/* PDF tools: every tab the page exposes, driven through FF.tools, with the output
   re-opened and checked rather than trusted. */
window.__auditTools = async function () {
  var A = window.__audit, F = A.F, t = A.t, rec = A.rec, bytesOf = A.bytesOf, lib = A.lib, pdfTextAll = A.pdfTextAll, pageSizes = A.pageSizes, imagePageCount = A.imagePageCount, rawText = A.rawText;
  function fail(m) { throw new Error(m); }
  function bl(r) { return r.blob; }
  async function reopen(r, name) { return new File([await bytesOf(r.blob)], name || r.name); }
  async function sigPng() {
    var c = document.createElement('canvas'); c.width = 400; c.height = 120;
    var x = c.getContext('2d'); x.fillStyle = '#111'; x.font = '48px serif'; x.fillText('Sami', 20, 80);
    var b = await new Promise(function (res) { c.toBlob(res, 'image/png'); });
    return new Uint8Array(await b.arrayBuffer());
  }
  var T = FF.tools;
  var ar = F('ar-chrome.pdf'), en = F('en-chrome.pdf'), png = F('photo.png'), jpg = F('photo.jpg');

  await t('tools', 'Images to PDF: 3 images make 3 pages', 'photo.png+photo.jpg+icon.svg', '3 pages', async function () {
    var r = await T.imagesToPdf([png, jpg, F('photo.webp')], { quality: 85, name: 'imgs' });
    var p = await pageSizes(await reopen(r));
    if (p.length !== 3) fail('pages: ' + p.length);
    return '3 pages · ' + r.blob.size + ' B';
  });
  await t('tools', 'Merge: two 2-page files make 4 pages', 'ar-chrome.pdf+en-chrome.pdf', '4 pages, text kept', async function () {
    var r = await T.mergePdfs([ar, en], { name: 'merged' });
    var f = await reopen(r); var p = await pageSizes(f);
    if (p.length !== 4) fail('pages: ' + p.length);
    var tx = await pdfTextAll(f);
    if (!/[\u0600-\u06FF]/.test(tx[0])) fail('Arabic text lost on page 1');
    if (!/Quarterly/.test(tx[2])) fail('English text lost on page 3');
    return '4 pages, both texts kept';
  });
  await t('tools', 'Split by ranges: 1-2 keeps 2 pages', 'ar-chrome.pdf', '2 pages', async function () {
    var r = await T.splitPdf(ar, { ranges: '1-2' });
    var p = await pageSizes(await reopen(r)); if (p.length !== 2) fail('pages: ' + p.length); return '2 pages';
  });
  await t('tools', 'Split by ranges: 1,2 keeps 2 pages', 'ar-chrome.pdf', '2 pages', async function () {
    var r = await T.splitPdf(ar, { ranges: '1,2' });
    var p = await pageSizes(await reopen(r)); if (p.length !== 2) fail('pages: ' + p.length); return '2 pages';
  });
  await t('tools', 'Split per page: a ZIP with one PDF per page', 'ar-chrome.pdf', 'ZIP with 2 pdf entries', async function () {
    var r = await T.splitPdf(ar, { perPage: true });
    var u = await bytesOf(r.blob);
    if (u[0] !== 0x50 || u[1] !== 0x4b) fail('not a zip');
    var s = new TextDecoder('latin1').decode(u);
    var hits = (s.match(/\.pdf/g) || []).length;
    if (hits < 2) fail('pdf entries found: ' + hits);
    return 'zip with ' + hits + ' pdf names';
  });
  await t('tools', 'Split: a range past the last page is refused', 'ar-chrome.pdf', 'BAD_RANGE', async function () {
    try { await T.splitPdf(ar, { ranges: '9' }); fail('accepted page 9 of 2'); }
    catch (e) { if (e.code === 'BAD_RANGE') return e.message.slice(0, 90); fail('wrong error ' + e.code); }
  });
  await t('tools', 'Split: 1-9 on a 2-page file is clamped to 2 pages', 'ar-chrome.pdf', '2 pages', async function () {
    var r = await T.splitPdf(ar, { ranges: '1-9' });
    var p = await pageSizes(await reopen(r)); if (p.length !== 2) fail('pages: ' + p.length); return '2 pages';
  });
  await t('tools', 'Compress by quality keeps the pages', 'ar-chrome.pdf', '2 pages, pdf', async function () {
    var r = await T.compressPdf(ar, { quality: 60 });
    var p = await pageSizes(await reopen(r)); if (p.length !== 2) fail('pages: ' + p.length);
    return r.note + ' ' + r.before + '->' + r.after + ' B';
  });
  await t('tools', 'Compress to size: an impossible target says so', 'longscan.pdf', 'pdf-target-miss with a notice', async function () {
    var r = await T.compressToSize(F('longscan.pdf'), { target: Math.round(0.02 * 1048576) });
    if (r.note !== 'pdf-target-miss' || r.hit !== false) fail('note=' + r.note + ' hit=' + r.hit);
    if (!(r.after > r.target)) fail('output is under the target after all');
    return 'target ' + r.target + ' B, smallest ' + r.after + ' B, note ' + r.note;
  });
  await t('tools', 'Compress to size: a reachable target is met', 'longscan.pdf', 'size <= target', async function () {
    var target = Math.round(0.45 * 1048576);
    var r = await T.compressToSize(F('longscan.pdf'), { target: target });
    if (!r.hit) fail('missed a reachable target: ' + r.after + ' B');
    if (r.after > target) fail('over target');
    return 'target ' + target + ' B, got ' + r.after + ' B in ' + r.attempts + ' attempt(s)';
  });
  await t('tools', 'Page organizer: reorder, rotate and delete', 'ar-chrome.pdf', '1 page at 90 degrees', async function () {
    var r = await T.organizePdf(ar, { items: [{ src: 2, rot: 90 }] });
    var p = await pageSizes(await reopen(r));
    if (p.length !== 1) fail('pages: ' + p.length);
    if (p[0].rot !== 90) fail('rotation: ' + p[0].rot);
    return '1 page, rot 90';
  });
  await t('tools', 'Protect: AES lock, then the right password opens it', 'ar-chrome.pdf', 'locked, then 2 pages', async function () {
    var r = await T.protectPdf(ar, { password: 'test1234', level: 'aes' });
    var f = await reopen(r);
    var ok = await T.unlockPdf(f, { password: 'test1234' });
    var p = await pageSizes(await reopen(ok));
    if (p.length !== 2) fail('pages after unlock: ' + p.length);
    return 'locked ' + r.blob.size + ' B, unlocked with the password';
  });
  await t('tools', 'Protect: RC4 lock also opens with its password', 'ar-chrome.pdf', 'locked, then 2 pages', async function () {
    var r = await T.protectPdf(ar, { password: 'rc4pass', level: 'rc4' });
    var ok = await T.unlockPdf(await reopen(r), { password: 'rc4pass' });
    var p = await pageSizes(await reopen(ok)); if (p.length !== 2) fail('pages: ' + p.length);
    return 'rc4 lock round-trip ok';
  });
  await t('tools', 'Unlock: an owner-password file opens with an empty password', 'protected.pdf', '2 pages', async function () {
    var r = await T.unlockPdf(F('protected.pdf'), { password: '' });
    var p = await pageSizes(await reopen(r)); if (p.length !== 2) fail('pages: ' + p.length);
    return '2 pages unlocked';
  });
  await t('tools', 'Page numbers: bottom-centre, 1,2,3', 'ar-chrome.pdf', "['1','2']", async function () {
    var r = await T.addPageNumbers(ar, { position: 'bottom-center', style: 'n', start: 1 });
    var tx = await pdfTextAll(await reopen(r));
    var got = tx.map(function (s) { return s.trim(); });
    if (!/1/.test(got[0]) || !/2/.test(got[1])) fail('text: ' + JSON.stringify(got));
    return JSON.stringify(got);
  });
  await t('tools', 'Page numbers: starting at zero writes 0,1', 'ar-chrome.pdf', "['0','1']", async function () {
    var r = await T.addPageNumbers(ar, { position: 'bottom-center', style: 'n', start: 0 });
    var tx = await pdfTextAll(await reopen(r));
    var got = tx.map(function (s) { return s.trim(); });
    if (!/(^|\D)0(\D|$)/.test(got[0])) fail('page 1 does not show 0: ' + JSON.stringify(got[0]));
    if (!/(^|\D)1(\D|$)/.test(got[1])) fail('page 2 does not show 1: ' + JSON.stringify(got[1]));
    return JSON.stringify(got);
  });
  await t('tools', 'Page numbers: n / total', 'ar-chrome.pdf', "'1 / 2'", async function () {
    var r = await T.addPageNumbers(ar, { position: 'bottom-center', style: 'n-of-total', start: 1 });
    var tx = await pdfTextAll(await reopen(r));
    if (!/1\s*\/\s*2/.test(tx[0])) fail('page 1: ' + JSON.stringify(tx[0].slice(-40)));
    return JSON.stringify(tx[0].slice(-20));
  });
  await t('tools', 'Page numbers: dash style', 'ar-chrome.pdf', "'- 1 -'", async function () {
    var r = await T.addPageNumbers(ar, { position: 'top-right', style: 'dash', start: 1 });
    var tx = await pdfTextAll(await reopen(r));
    if (!/-\s*1\s*-/.test(tx[0])) fail('page 1: ' + JSON.stringify(tx[0].slice(0, 40)));
    return JSON.stringify(tx[0].slice(0, 20));
  });
  await t('tools', 'Page numbers: Arabic-Indic digits', 'ar-chrome.pdf', '١', async function () {
    var r = await T.addPageNumbers(ar, { style: 'n', start: 1, arabicDigits: true });
    var tx = await pdfTextAll(await reopen(r));
    if (!/[\u0660-\u0669]/.test(tx[0])) fail('no Arabic-Indic digit: ' + JSON.stringify(tx[0].slice(-30)));
    return 'Arabic-Indic digits drawn';
  });
  await t('tools', 'Page numbers on a protected file', 'protected.pdf', '2 pages numbered', async function () {
    var r = await T.addPageNumbers(F('protected.pdf'), { style: 'n', start: 1 });
    var p = await pageSizes(await reopen(r)); if (p.length !== 2) fail('pages: ' + p.length); return '2 pages';
  });
  await t('tools', 'Watermark: the text lands on every page', 'ar-chrome.pdf', 'DRAFT on both pages', async function () {
    var r = await T.addWatermark(ar, { text: 'DRAFT', opacity: 0.18, size: 48 });
    var tx = await pdfTextAll(await reopen(r));
    if (!/DRAFT/.test(tx[0]) || !/DRAFT/.test(tx[1])) fail('missing: ' + JSON.stringify(tx.map(function (s) { return s.slice(0, 30); })));
    return 'DRAFT on 2 pages';
  });
  await t('tools', 'Watermark on a protected file', 'protected.pdf', '2 pages', async function () {
    var r = await T.addWatermark(F('protected.pdf'), { text: 'X', opacity: 0.18, size: 48 });
    var p = await pageSizes(await reopen(r)); if (p.length !== 2) fail('pages: ' + p.length); return '2 pages';
  });
  var sig = await sigPng();
  await t('tools', 'Signature: current page 2 signs only page 2', 'crop-sentinel.pdf', 'image on page 2 only', async function () {
    var r = await T.signPdf(F('crop-sentinel.pdf'), { png: sig, page: 1, rect: { x: 0.6, y: 0.75, w: 0.25, h: 0.08 } });
    var n = await imagePageCount(await reopen(r));
    if (n[0] !== 0 || n[1] < 1) fail('image count per page: ' + JSON.stringify(n));
    if (r.page !== 2) fail('result says page ' + r.page);
    return 'images per page ' + JSON.stringify(n);
  });
  await t('tools', 'Signature: all pages', 'crop-sentinel.pdf', 'image on both pages', async function () {
    var r = await T.signPdf(F('crop-sentinel.pdf'), { png: sig, pages: [0, 1], rect: { x: 0.6, y: 0.75, w: 0.25, h: 0.08 } });
    var n = await imagePageCount(await reopen(r));
    if (n[0] < 1 || n[1] < 1) fail('image count: ' + JSON.stringify(n));
    return 'images per page ' + JSON.stringify(n);
  });
  await t('tools', 'Signature: a range of pages', 'crop-sentinel.pdf', 'image on page 2 only', async function () {
    var r = await T.signPdf(F('crop-sentinel.pdf'), { png: sig, pages: [1], rect: { x: 0.6, y: 0.75, w: 0.25, h: 0.08 } });
    var n = await imagePageCount(await reopen(r));
    if (n[0] !== 0 || n[1] < 1) fail('image count: ' + JSON.stringify(n));
    return 'images per page ' + JSON.stringify(n);
  });
  await t('tools', 'Forms: the five fields are found', 'form.pdf', '5 fields with their types', async function () {
    var r = await T.formFields(F('form.pdf'));
    if (r.count !== 5) fail('count: ' + r.count);
    var types = r.fields.map(function (f) { return f.name + '=' + f.type; }).join(',');
    if (!/agree=check/.test(types) || !/city=dropdown/.test(types)) fail(types);
    return types;
  });
  await t('tools', 'Forms: filling writes the values into the flattened page', 'form.pdf', 'Sami and Cairo are in the page text', async function () {
    var r = await T.fillForm(F('form.pdf'), { values: { name: 'Sami', notes: 'line one', agree: true, city: 'Cairo', plan: 'pro' } });
    if (!r.flattened) fail('the filled form was left editable');
    var tx = (await pdfTextAll(await reopen(r))).join(' ');
    if (!/Sami/.test(tx)) fail('name not in the page text: ' + JSON.stringify(tx.slice(0, 120)));
    if (!/Cairo/.test(tx)) fail('dropdown value not in the page text');
    return 'flattened, text contains Sami and Cairo';
  });
  var CR = { x: 0.1, y: 0.2, w: 0.7, h: 0.5 };
  await t('tools', 'Crop (editable): page 1 narrowed, page 2 untouched', 'crop-sentinel.pdf', 'page 1 crop box smaller, 2 pages', async function () {
    var r = await T.cropPdf(F('crop-sentinel.pdf'), { rect: CR, pages: [1] });
    var p = await pageSizes(await reopen(r));
    if (p.length !== 2) fail('pages: ' + p.length);
    if (p[0].crop[2] >= 432) fail('page 1 crop box not narrowed: ' + JSON.stringify(p[0].crop));
    if (p[1].crop[2] !== 432) fail('page 2 crop box changed: ' + JSON.stringify(p[1].crop));
    return 'page 1 crop ' + JSON.stringify(p[0].crop) + ', page 2 untouched';
  });
  await t('tools', 'Crop (editable) hides rather than deletes, as the help says', 'crop-sentinel.pdf', 'outside text still in the content stream', async function () {
    var f = await reopen(await T.cropPdf(F('crop-sentinel.pdf'), { rect: CR }));
    var raw = await rawText(f);
    if (!/OUTSIDE SENTINEL/.test(raw)) fail('the outside text is gone from the file, so the help is wrong the other way');
    if (!/INSIDE SENTINEL/.test(raw)) fail('the inside text is gone too');
    return 'outside text still in the stream (hidden, not deleted), matching the help';
  });
  await t('tools', 'Crop (flatten): the outside text is really gone from the file', 'crop-sentinel.pdf', 'no sentinel in the content streams', async function () {
    var r = await T.cropPdfFlatten(F('crop-sentinel.pdf'), { rect: CR, pages: [1] });
    var f = await reopen(r); var p = await pageSizes(f); var tx = await pdfTextAll(f);
    if (p.length !== 2) fail('pages: ' + p.length);
    if (String(tx[0]).trim() !== '') fail('text still on the cropped page: ' + JSON.stringify(tx[0].slice(0, 60)));
    var raw = await rawText(f);
    var n = (raw.match(/OUTSIDE SENTINEL/g) || []).length;
    if (n !== 1) fail('the sentinel appears ' + n + ' time(s); page 1 should be gone and page 2 kept');
    return 'page 1 rebuilt as an image; the only sentinel left is page 2\'s';
  });
  await t('tools', 'Crop (flatten) one page keeps the other page as text', 'crop-sentinel.pdf', 'page 2 text identical', async function () {
    var src = (await pdfTextAll(F('crop-sentinel.pdf')))[1];
    var r = await T.cropPdfFlatten(F('crop-sentinel.pdf'), { rect: CR, pages: [1] });
    var tx = await pdfTextAll(await reopen(r));
    if (tx[1] !== src) fail('page 2 text changed: ' + JSON.stringify(tx[1].slice(0, 40)));
    return 'page 2 text identical to the source';
  });
  await t('tools', 'Crop (flatten) all pages removes text everywhere', 'crop-sentinel.pdf', 'no text on any page', async function () {
    var f = await reopen(await T.cropPdfFlatten(F('crop-sentinel.pdf'), { rect: CR }));
    var tx = await pdfTextAll(f);
    var left = tx.filter(function (s) { return String(s).trim() !== ''; }).length;
    if (left) fail('pages still carrying text: ' + left);
    var raw = await rawText(f);
    if (/SENTINEL/.test(raw)) fail('sentinel text still in the file');
    return tx.length + ' pages, no text left anywhere';
  });
  await t('tools', 'Page size: A4 comes out at 595x842', 'ar-chrome.pdf', 'A4 portrait', async function () {
    var r = await T.resizePdf(ar, { paper: 'a4', orient: 'portrait', margin: 0 });
    var p = await pageSizes(await reopen(r));
    if (Math.abs(p[0].w - 595) > 2 || Math.abs(p[0].h - 842) > 2) fail('size: ' + p[0].w + 'x' + p[0].h);
    return p[0].w + 'x' + p[0].h;
  });
  await t('tools', 'Insert pages: 2 + 2 after page 1 makes 4', 'ar-chrome.pdf + en-chrome.pdf', '4 pages', async function () {
    var r = await T.insertPages(ar, en, { after: 1 });
    var p = await pageSizes(await reopen(r)); if (p.length !== 4) fail('pages: ' + p.length); return '4 pages';
  });
  await t('tools', 'Metadata: the title round-trips', 'ar-chrome.pdf', 'title set and read back', async function () {
    var r = await T.setMeta(ar, { title: 'Audit title', author: 'Audit', subject: 's', keywords: 'k' });
    var f = await reopen(r);
    var m = await T.getMeta(f);
    if (!/Audit title/.test(JSON.stringify(m))) fail('meta: ' + JSON.stringify(m).slice(0, 120));
    return JSON.stringify(m).slice(0, 100);
  });
  await t('tools', 'Bookmarks: read the existing outline', 'bookmarks.pdf', '3 entries with pages', async function () {
    var r = await T.readBookmarks(F('bookmarks.pdf'));
    if (r.count !== 3) fail('count: ' + r.count);
    if (!r.items.every(function (b) { return b.title && b.page >= 1; })) fail(JSON.stringify(r.items));
    return r.items.map(function (b) { return b.title + '@' + b.page; }).join(', ');
  });
  await t('tools', 'Bookmarks: add one and read it back', 'bookmarks.pdf', 'the new entry is in the saved file', async function () {
    var base = await T.readBookmarks(F('bookmarks.pdf'));
    var list = base.items.map(function (b) { return { title: b.title, page: b.page, depth: b.depth }; });
    list.push({ title: 'Chapter three', page: 5, depth: 0 });
    var r = await T.setBookmarks(F('bookmarks.pdf'), { items: list });
    var back = await T.readBookmarks(await reopen(r));
    if (back.count !== 4) fail('count after saving: ' + back.count);
    if (!back.items.some(function (b) { return /Chapter three/.test(b.title); })) fail('saved outline: ' + JSON.stringify(back.items.map(function (b) { return b.title; })));
    return back.count + ' entries after saving: ' + back.items.map(function (b) { return b.title; }).join(', ');
  });
  await t('tools', 'Bookmarks: split by outline makes a ZIP', 'bookmarks.pdf', 'zip with pdf entries', async function () {
    var r = await T.splitByBookmarks(F('bookmarks.pdf'), {});
    var u = await bytesOf(r.blob);
    if (u[0] !== 0x50) fail('not a zip');
    var s = new TextDecoder('latin1').decode(u);
    var hits = (s.match(/\.pdf/g) || []).length;
    if (!hits) fail('no pdf entries');
    return 'zip with ' + hits + ' pdf names';
  });
  await t('tools', 'Long image: one tall JPEG', 'ar-chrome.pdf', 'JPEG taller than wide', async function () {
    var r = await T.longImage(ar, { width: 900, type: 'jpeg', quality: 82 });
    var bmp = await createImageBitmap(r.blob);
    if (!(bmp.height > bmp.width)) fail('size ' + bmp.width + 'x' + bmp.height);
    return bmp.width + 'x' + bmp.height;
  });
  await t('tools', 'Extract images: the embedded JPEG comes out', 'flate-pred.pdf', 'a PNG (or a ZIP of them)', async function () {
    var r = await T.extractImages(F('flate-pred.pdf'), {});
    var u = await bytesOf(r.blob);
    var magic = A.head(u, 4);
    if (magic === '89504e47') return 'one PNG, ' + r.blob.size + ' B, note ' + r.note;
    if (magic === '504b0304') { var s = new TextDecoder('latin1').decode(u); var hits = (s.match(/\.png/g) || []).length; if (!hits) fail('zip with no png'); return 'zip with ' + hits + ' png entries'; }
    fail('not an image and not a zip: ' + magic);
  });
  await t('tools', 'Redact: the box is blackened and its text is gone', 'crop-sentinel.pdf', 'inside text removed, outside kept', async function () {
    var before = (await pdfTextAll(F('crop-sentinel.pdf')))[0];
    if (!/INSIDE SENTINEL/.test(before)) fail('fixture text missing');
    var r = await T.redactPdf(F('crop-sentinel.pdf'), { boxes: [{ x: 0.25, y: 0.45, w: 0.5, h: 0.15 }], page: 1 });
    var f = await reopen(r);
    var tx = await pdfTextAll(f);
    if (/INSIDE SENTINEL/.test(tx[0])) fail('redacted text still extractable');
    var raw = await rawText(f);
    var n = (raw.match(/INSIDE SENTINEL/g) || []).length;
    if (n !== 1) fail('the inside sentinel appears ' + n + ' time(s); the redacted page should be gone and page 2 kept');
    return 'page 1 text gone from the stream, page 2 untouched, ' + r.redacted + ' page redacted';
  });
  async function mkPdf(line, w, h) {
    var L = await lib();
    var d = await L.PDFDocument.create(), f = await d.embedFont(L.StandardFonts.Helvetica);
    var pg = d.addPage([w || 432, h || 576]);
    if (line) pg.drawText(line, { x: 60, y: (h || 576) - 100, size: 18, font: f });
    return new File([await d.save()], 'cmp.pdf', { type: 'application/pdf' });
  }
  async function cmp(a, b) {
    var r = await T.comparePdfs(a, b, { width: 420 });
    var html = await r.blob.text();
    return { differ: +((html.match(/(\d+) page\(s\) differ/) || [])[1] || 0), textChanged: /text changed:/.test(html), changed: r.changed, html: html };
  }
  await t('tools', 'Compare: identical pages are reported identical', 'cmp x2', '0 pages differ', async function () {
    var r = await cmp(await mkPdf('HELLO'), await mkPdf('HELLO'));
    if (r.differ !== 0) fail('differ: ' + r.differ);
    return '0 pages differ';
  });
  await t('tools', 'Compare: one added word marks the page changed', 'HELLO vs HELLO THERE', '1 page differs, text change named', async function () {
    var r = await cmp(await mkPdf('HELLO'), await mkPdf('HELLO THERE'));
    if (r.differ !== 1) fail('differ: ' + r.differ);
    if (!r.textChanged) fail('the added word was not named');
    return '1 page differs, text change reported';
  });
  await t('tools', 'Compare: different paper heights are not identical', 'blank 432x576 vs 432x400', '1 page differs', async function () {
    var r = await cmp(await mkPdf('', 432, 576), await mkPdf('', 432, 400));
    if (r.differ !== 1) fail('differ: ' + r.differ + ' (two different paper sizes called the same)');
    return '1 page differs, paper sizes named';
  });
  await t('tools', 'Compare: a missing page counts as a change', '1 page vs 2 pages', '2 pages differ', async function () {
    var L = await lib();
    var d = await L.PDFDocument.create(); d.addPage([432, 576]); d.addPage([432, 576]);
    var r = await cmp(await mkPdf('HELLO'), new File([await d.save()], 'two.pdf'));
    if (r.differ !== 2) fail('differ: ' + r.differ);
    return '2 pages differ';
  });
  await t('tools', 'N-up: two pages on one sheet', 'ar-chrome.pdf', '1 sheet', async function () {
    var r = await T.nupPdf(ar, { perSheet: 2, paper: 'a4', border: true });
    var p = await pageSizes(await reopen(r));
    if (p.length !== 1) fail('sheets: ' + p.length);
    return '1 sheet ' + p[0].w + 'x' + p[0].h;
  });
  await t('tools', 'A tool refuses a missing password instead of writing an open file', 'ar-chrome.pdf', 'NEED_PW', async function () {
    try { await T.protectPdf(ar, { password: '', level: 'aes' }); fail('locked with no password'); }
    catch (e) { if (e.code === 'NEED_PW' || /password/i.test(e.message)) return e.code || 'message'; fail('wrong error ' + e.code); }
  });
  await t('tools', 'A watermark with no text is refused', 'ar-chrome.pdf', 'NEED_TEXT', async function () {
    try { await T.addWatermark(ar, { text: '   ' }); fail('wrote an empty watermark'); }
    catch (e) { if (e.code === 'NEED_TEXT') return 'NEED_TEXT'; fail('wrong error ' + e.code); }
  });
  await t('tools', 'A signature with no image is refused', 'ar-chrome.pdf', 'NEED_SIGN', async function () {
    try { await T.signPdf(ar, {}); fail('signed with nothing'); }
    catch (e) { if (e.code === 'NEED_SIGN') return 'NEED_SIGN'; fail('wrong error ' + e.code); }
  });
  await t('tools', 'A crop box smaller than 2% is refused', 'ar-chrome.pdf', 'CROP_SMALL', async function () {
    try { await T.cropPdf(ar, { rect: { x: 0.1, y: 0.1, w: 0.001, h: 0.001 } }); fail('cropped to nothing'); }
    catch (e) { if (e.code === 'CROP_SMALL') return 'CROP_SMALL'; fail('wrong error ' + e.code); }
  });
};
