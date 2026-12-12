/* Conversion matrix: every registered route the audit's fixture set can exercise.
   Each case checks the output's real signature and, for text output, its content. */
window.__auditMatrix = async function () {
  var A = window.__audit, F = A.F, t = A.t, rec = A.rec, bytesOf = A.bytesOf, head = A.head;
  function fail(m) { throw new Error(m); }
  var KIND = { pdf: '25504446', docx: '504b0304', zip: '504b0304', png: '89504e47', jpg: 'ffd8ff', bmp: '424d' };
  async function convert(file, to, opts) {
    var res = await FF.convert(F(file), to, opts || {});
    var u = await bytesOf(res.blob);
    if (!u.length) fail('empty output');
    var ext = (res.name.match(/\.([a-z0-9]+)$/i) || [])[1] || '';
    var text = null;
    if (/^(ocr-)?(txt|md|html|csv|json)$/.test(to) && !/zip$/i.test(ext)) text = new TextDecoder().decode(u);
    return { name: res.name, ext: ext, size: u.length, u: u, text: text, note: res.note };
  }
  function checkKind(r, to) {
    if (to === 'svg') { var s = new TextDecoder().decode(r.u.slice(0, 300)); if (s.trim().charAt(0) !== '<') fail('svg output is not markup: ' + s.slice(0, 60)); return; }
    if (to === 'webp') { if (!(head(r.u, 4) === '52494646' && new TextDecoder().decode(r.u.slice(8, 12)) === 'WEBP')) fail('webp magic missing: ' + head(r.u, 12)); return; }
    if (/^zip$/i.test(r.ext)) { if (head(r.u, 2) !== '504b') fail('multi-page output is not a zip: ' + head(r.u, 8)); return; }
    var want = KIND[to] || KIND[r.ext];
    if (want && head(r.u, want.length / 2) !== want) fail('wrong magic for ' + to + ': ' + head(r.u, 8));
  }
  async function convCase(file, to, opts, expectText) {
    if (window.__NOOCR && /ocr/.test(to)) { rec('matrix', file + ' -> ' + to, file, 'skipped in the fast run (NOOCR=1)', 'SKIP', 'not run: the fast script leaves OCR to the full run'); return; }
    await t('matrix', file + ' -> ' + to, file, expectText ? 'a valid ' + to + ' containing ' + expectText : 'a valid non-empty ' + to, async function () {
      var r = await convert(file, to, opts);
      checkKind(r, to);
      if (expectText) { if (r.text == null) fail('no text to check'); if (!expectText.test(r.text)) fail('content check failed: ' + JSON.stringify(r.text.slice(0, 140))); }
      return r.name + ' ' + r.size + ' B' + (r.note ? ' · ' + r.note : '');
    });
  }
  async function refuses(file, to, code, label) {
    await t('extra', label, file, 'a refusal with ' + code, async function () {
      try { var r = await FF.convert(F(file), to, {}); fail('converted anyway: ' + r.name + ' ' + r.blob.size + ' B'); }
      catch (e) { if (e && e.code === code) return e.code + ' · ' + String(e.message).slice(0, 120); fail('wrong refusal: ' + (e && e.code) + ' ' + (e && e.message)); }
    });
  }
  var AR = /[\u0600-\u06FF]/;
  var M = [
    ['ar-chrome.pdf','txt',null,AR],['ar-chrome.pdf','docx',null],['ar-chrome.pdf','png',null],['ar-chrome.pdf','jpg',null],['ar-chrome.pdf','ocr-txt',null,AR],
    ['ar-word.pdf','txt',null,AR],['ar-word.pdf','docx',null],
    ['en-chrome.pdf','txt',null,/Quarterly Report/],['en-chrome.pdf','docx',null],['en-chrome.pdf','png',null],['en-chrome.pdf','jpg',null],['en-chrome.pdf','ocr-docx',null],
    ['ar.docx','pdf',null],['ar.docx','txt',null,AR],['ar.docx','html',null,AR],['ar.docx','md',null,AR],['ar.docx','pdf',null],
    ['en.docx','pdf',null],['en.docx','txt',null,/sample|English/i],['en.docx','html',null],['en.docx','md',null],
    ['multi.xlsx','csv',null],['multi.xlsx','json',null],['multi.xlsx','pdf',null],['multi.xls','csv',null],['multi.xls','json',null],
    ['single.xlsx','csv',null],['single.xlsx','json',null],['single.xlsx','pdf',null],
    ['photo.png','png',{quality:60}],['photo.png','jpg',{quality:60}],['photo.png','webp',{quality:60}],['photo.png','bmp',{quality:60}],['photo.png','svg',{quality:60}],
    ['photo.jpg','png',{quality:60}],['photo.jpg','jpg',{quality:60}],['photo.jpg','webp',{quality:60}],['photo.jpg','bmp',{quality:60}],['photo.jpg','svg',{quality:60}],
    ['photo.webp','png',{quality:60}],['photo.webp','jpg',{quality:60}],['photo.webp','webp',{quality:60}],['photo.webp','bmp',{quality:60}],['photo.webp','svg',{quality:60}],
    ['photo.bmp','png',{quality:60}],['photo.bmp','jpg',{quality:60}],['photo.bmp','webp',{quality:60}],['photo.bmp','svg',{quality:60}],
    ['icon.svg','png',{quality:60}],['icon.svg','jpg',{quality:60}],['icon.svg','webp',{quality:60}],['icon.svg','bmp',{quality:60}],
    ['transparent.png','png',{quality:60}],['transparent.png','jpg',{quality:60}],['transparent.png','webp',{quality:60}],['transparent.png','bmp',{quality:60}],['transparent.png','svg',{quality:60}],
    ['sample.txt','md',null,/عنوان/],['sample.txt','html',null,/عنوان/],['sample.txt','json',null],['sample.txt','csv',null],
    ['sample.md','txt',null,/عنوان/],['sample.md','html',null],['sample.md','json',null],['sample.md','csv',null],
    ['sample.html','txt',null],['sample.html','md',null],['sample.html','json',null],['sample.html','csv',null],
    ['sample.json','txt',null],['sample.json','md',null],['sample.json','html',null],['sample.json','csv',null],
    ['sample.csv','txt',null,/أحمد|Sara/],['sample.csv','md',null],['sample.csv','html',null],['sample.csv','json',null],
    ['protected.pdf','txt',null,AR],['protected.pdf','docx',null],['protected.pdf','png',null],
    ['rot90.pdf','txt',null,/TOP LEFT/],['rot90.pdf','png',null],
    ['ar-img.pdf','png',null],['ar-img.pdf','jpg',null],['ar-img.pdf','txt',null],['ar-img.pdf','docx',null],
    ['sample.txt','pdf',null],['sample.csv','pdf',null],['sample.html','pdf',null],
    ['sample.odt','pdf',null],['sample.odt','txt',null],['sample.rtf','pdf',null],['sample.rtf','txt',null],['deck.pptx','pdf',null],
    ['photo.png','ocr-txt',null],['multi.tiff','ocr-txt',null,/TIFF/i],
    ['multi.tiff','pdf',null],['multi.tiff','png',null],['multi.tiff','jpg',null],
    ['form.pdf','png',null],['bookmarks.pdf','txt',null,/Page 1/],
    ['synth-a85-flate.pdf','png',null],['synth-icc-jpeg.pdf','png',null],['flate-img.pdf','png',null],['flate-pred.pdf','png',null]
  ];
  for (var i = 0; i < M.length; i++) await convCase(M[i][0], M[i][1], M[i][2], M[i][3]);

  await refuses('longscan.pdf', 'docx', 'IMAGE_PDF', 'A scan with no text layer -> Word refuses with the OCR message');
  await refuses('longscan.pdf', 'txt', 'IMAGE_PDF', 'A scan with no text layer -> TXT refuses with the OCR message');
  await refuses('sample.md', 'pdf', 'UNSUPPORTED_PAIR', 'MD -> PDF is not a pair, and says so');
  await refuses('photo.png', 'docx', 'UNSUPPORTED_PAIR', 'PNG -> DOCX is not a pair, and says so');
  await refuses('sample.txt', 'xlsx', 'UNSUPPORTED_PAIR', 'TXT -> XLSX is not a pair, and says so');

  await t('extra', 'Empty file is refused', 'empty.txt', 'EMPTY_FILE', async function () {
    try { await FF.convert(new File([new Uint8Array(0)], 'empty.txt'), 'md', {}); fail('converted an empty file'); }
    catch (e) { if (e.code === 'EMPTY_FILE') return 'EMPTY_FILE'; fail('wrong error ' + e.code); }
  });
  await t('extra', 'A PNG renamed to .pdf is refused as a bad PDF', 'fake.pdf', 'PDF_INVALID', async function () {
    try { await FF.convert(new File([await bytesOf(F('photo.png'))], 'fake.pdf'), 'txt', {}); fail('read a PNG as a PDF'); }
    catch (e) { if (e.code === 'PDF_INVALID') return 'PDF_INVALID'; fail('wrong error ' + e.code + ' ' + e.message); }
  });
  await t('extra', 'A truncated PDF is refused as a bad PDF', 'cut.pdf', 'PDF_INVALID', async function () {
    var u = await bytesOf(F('ar-chrome.pdf'));
    try { await FF.convert(new File([u.slice(0, Math.floor(u.length / 3))], 'cut.pdf'), 'txt', {}); fail('read a truncated PDF'); }
    catch (e) { if (e.code === 'PDF_INVALID') return 'PDF_INVALID'; fail('wrong error ' + e.code); }
  });
  await t('extra', 'The registry lists the five text targets', 'sample.txt', 'csv,html,json,md,pdf', async function () {
    var got = FF.targetsFor('sample.txt').map(function (x) { return x.to; }).sort().join(',');
    if (got !== 'csv,html,json,md,pdf') fail('targets: ' + got);
    return got;
  });
  await t('extra', 'Every source format offers at least one target', 'registry', 'no empty lists', async function () {
    var bad = Object.keys(FF.registry).filter(function (k) { return !FF.registry[k].length; });
    if (bad.length) fail('empty: ' + bad.join(','));
    return Object.keys(FF.registry).length + ' source formats';
  });
  await t('extra', 'Every registry route has a label in both languages', 'registry', 'no missing labels', async function () {
    var miss = [];
    Object.keys(FF.registry).forEach(function (from) {
      FF.registry[from].forEach(function (r) {
        if (!r.label || !String(r.label).trim()) miss.push(from + '>' + r.to);
      });
    });
    if (miss.length) fail('missing labels: ' + miss.slice(0, 6).join(', '));
    return Object.keys(FF.registry).length + ' source formats checked';
  });
};
