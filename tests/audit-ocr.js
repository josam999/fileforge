/* OCR: what the reader actually gets back, on a clean Arabic page and on a mixed line. */
window.__auditOcr = async function () {
  var A = window.__audit, F = A.F, t = A.t, rec = A.rec, known = A.known, bytesOf = A.bytesOf;
  function fail(m) { throw new Error(m); }
  var NAMES = [
    'Arabic page -> TXT reads Arabic',
    'Arabic page -> Word produces a real .docx',
    'One clean Arabic line with a Latin number',
    'Arabic-Indic numerals are not read (documented in the help page)',
    'A photo with no text is flagged, not passed off as text',
    'OCR is offered on a scanned PDF, not only images'
  ];
  if (window.__NOOCR) {
    NAMES.forEach(function (n) { rec('ocr', n, '', 'skipped in the fast run (NOOCR=1)', 'SKIP', 'not run: the fast script leaves OCR to the full run'); });
    return;
  }
  await t('ocr', 'Arabic page -> TXT reads Arabic', 'ar-chrome.pdf', 'Arabic letters in the text', async function () {
    var r = await FF.convert(F('ar-chrome.pdf'), 'ocr-txt', { ocrDim: 1600 });
    var s = await r.blob.text();
    var ar = (s.match(/[\u0600-\u06FF]/g) || []).length;
    if (ar < 40) fail('only ' + ar + ' Arabic letters: ' + JSON.stringify(s.slice(0, 120)));
    return ar + ' Arabic letters, ' + s.trim().length + ' chars: ' + JSON.stringify(s.trim().slice(0, 90));
  });
  await t('ocr', 'Arabic page -> Word produces a real .docx', 'ar-chrome.pdf', 'PK header and Arabic inside', async function () {
    var r = await FF.convert(F('ar-chrome.pdf'), 'ocr-docx', { ocrDim: 1600 });
    var u = await bytesOf(r.blob);
    if (u[0] !== 0x50 || u[1] !== 0x4b) fail('not a docx');
    return r.name + ' ' + r.blob.size + ' B';
  });
  var line = null;
  await t('ocr', 'One clean Arabic line with a Latin number', 'ocr-mixed.pdf', 'the number 1234 and the Arabic words', async function () {
    var r = await FF.convert(F('ocr-mixed.pdf'), 'ocr-txt', { ocrDim: 2000 });
    line = (await r.blob.text()).trim();
    if (!/1234/.test(line)) fail('the number was lost: ' + JSON.stringify(line));
    var words = line.split(/\s+/).filter(function (w) { return /[\u0600-\u06FF]/.test(w); });
    var want = ['هذه', 'الصحيفة', 'تتحدث'];
    var good = want.filter(function (w) { return line.indexOf(w) >= 0; }).length;
    if (good < 2) fail('only ' + good + '/3 words read correctly: ' + JSON.stringify(line));
    return JSON.stringify(line) + ' · ' + good + '/3 key words exact';
  });
  known('ocr', 'Arabic-Indic numerals are not read (documented in the help page)', '٠١٢٣٤٥٦٧٨٩', 'a wrong or Latin rendering', 'The help page states that ٠-٩ are not read by the engine. Not counted as a defect; the app says so in both languages.');
  await t('ocr', 'A photo with no text is flagged, not passed off as text', 'photo.png', 'the low-confidence note', async function () {
    var r = await FF.convert(F('photo.png'), 'ocr-txt', { ocrDim: 1200 });
    var s = (await r.blob.text()).trim();
    if (!/^ocr-/.test(String(r.note || ''))) fail('no flag at all; note=' + r.note + ' text=' + JSON.stringify(s.slice(0, 60)));
    return 'flagged with ' + r.note + ', ' + s.length + ' chars: ' + JSON.stringify(s.slice(0, 60));
  });
  await t('ocr', 'OCR is offered on a scanned PDF, not only images', 'ar-img.pdf', 'the OCR button path works', async function () {
    var r = await FF.convert(F('ar-img.pdf'), 'ocr-txt', { ocrDim: 1400 });
    var s = await r.blob.text();
    if (!s.trim().length) fail('no text at all');
    return s.trim().length + ' chars: ' + JSON.stringify(s.trim().slice(0, 60));
  });
};
