/* FileForge converters. Everything runs in the browser. Nothing is uploaded. */
(function (global) {
  'use strict';
  var ROOT = (document.currentScript && document.currentScript.src ? document.currentScript.src.replace(/js\/[^\/]*$/, '') : '');

  var loaded = {};
  function loadScript(src) {
    if (loaded[src]) return loaded[src];
    loaded[src] = new Promise(function (res, rej) {
      var s = document.createElement('script');
      s.src = ROOT + src;
      s.onload = res;
      s.onerror = function () { rej(new Error('تعذر تحميل المكتبة / Could not load library: ' + src)); };
      document.head.appendChild(s);
    });
    return loaded[src];
  }
  var libs = {
    pdf: function () {
      return loadScript('vendor/pdf.min.js').then(function () {
        pdfjsLib.GlobalWorkerOptions.workerSrc = ROOT + 'vendor/pdf.worker.min.js';
      });
    },
    zip: function () { return loadScript('vendor/fflate.min.js'); },
    mammoth: function () { return loadScript('vendor/mammoth.browser.min.js'); },
    xlsx: function () { return loadScript('vendor/xlsx.core.min.js'); },
    marked: function () { return loadScript('vendor/marked.min.js'); }
  };

  /* ---------- helpers ---------- */
  function ext(name) { var m = /\.([^.]+)$/.exec(name || ''); return m ? m[1].toLowerCase() : ''; }
  function base(name) { return (name || 'file').replace(/\.[^.]+$/, ''); }
  function blobOf(data, type) { return new Blob([data], { type: type }); }
  function textBlob(s, type) { return blobOf(s, (type || 'text/plain') + ';charset=utf-8'); }
  function readText(file) { return file.text(); }
  function readBuf(file) { return file.arrayBuffer(); }
  var AR = /[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  function isRTLText(s) {
    var a = (s.match(/[\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []).length;
    var l = (s.match(/[A-Za-z]/g) || []).length;
    return a > l;
  }
  function normAr(s) {
    // Turns Arabic presentation forms back into normal letters.
    return AR.test(s) ? s.normalize('NFKC') : s;
  }
  function codedError(msg, code) { var e = new Error(msg); e.code = code; return e; }
  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function escXml(s) {
    return esc(s).replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '');
  }
  function canvasBlob(canvas, type, q) {
    return new Promise(function (res, rej) {
      canvas.toBlob(function (b) {
        if (!b) return rej(new Error('تعذر ترميز الصورة / Encoding failed'));
        if (b.type !== type) return rej(new Error('هذا المتصفح لا يدعم هذه الصيغة / This browser cannot encode ' + type));
        res(b);
      }, type, q);
    });
  }
  function zipFiles(files) {
    // files: [{name, data:Uint8Array}]
    return libs.zip().then(function () {
      var o = {};
      files.forEach(function (f) { o[f.name] = [f.data, { level: 0 }]; });
      var z = fflate.zipSync(o);
      return blobOf(z, 'application/zip');
    });
  }
  function u8(s) { return new TextEncoder().encode(s); }

  /* ---------- PDF ---------- */
  function openPdf(file) {
    return libs.pdf().then(function () { return readBuf(file); }).then(function (buf) {
      return pdfjsLib.getDocument({ data: new Uint8Array(buf) }).promise.catch(function (e) {
        if (e && (e.name === 'PasswordException' || /password/i.test(e.message || ''))) throw codedError(MSG_PW, 'PDF_LOCKED');
        if (e && /invalid pdf|missing pdf|unexpected end|no pdf header|invalid header|bad xref|not a pdf|invalid|corrupt/i.test((e.name || '') + ' ' + (e.message || ''))) throw codedError(MSG_BADPDF, 'PDF_INVALID');
        throw e;
      });
    });
  }

  var mctx = null;
  function measure(str) {
    if (!mctx) mctx = document.createElement('canvas').getContext('2d');
    mctx.font = '16px Tahoma, "Noto Naskh Arabic", Arial, sans-serif';
    return mctx.measureText(str).width;
  }
  // Returns [{text, rtl, gap}] paragraphs/lines for one page.
  function pageLines(page) {
    return page.getTextContent().then(function (tc) {
      var items = tc.items.filter(function (i) { return i.str && i.str.trim().length; }).map(function (i) {
        return { s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || i.height || 10, dir: i.dir };
      });
      items.sort(function (a, b) { return b.y - a.y; });
      var lines = [];
      items.forEach(function (it) {
        var L = lines[lines.length - 1];
        if (L && Math.abs(L.y - it.y) <= Math.max(2, Math.min(L.h, it.h) * 0.45)) { L.items.push(it); L.h = Math.max(L.h, it.h); }
        else lines.push({ y: it.y, h: it.h, items: [it] });
      });
      var out = [];
      var PUNCT = /^[\s.,\u060C\u061B:;!?\u061F"'()\[\]\-\u2013\u2014\u2026%]+$/;
      var NOAR = /^[^\u0600-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]+$/;
      lines.forEach(function (L) {
        var rtl = isRTLText(L.items.map(function (i) { return i.s; }).join(''));
        // tiny punctuation items that sit inside a longer item belong inside its text
        var hosts = L.items.filter(function (i) { return !(PUNCT.test(i.s) && i.w < 10); });
        var rest = [];
        L.items.forEach(function (it) {
          if (PUNCT.test(it.s) && it.w < 10) {
            var host = null;
            hosts.forEach(function (h) { if (h.w > 20 && it.x > h.x + 1 && it.x + it.w < h.x + h.w - 1) host = h; });
            if (host) {
              var hr = isRTLText(host.s);
              var target = hr ? (host.x + host.w - (it.x + it.w)) / host.w : (it.x - host.x) / host.w;
              var total = measure(host.s) || 1, best = host.s.length, bd = 1e9;
              for (var k = 1; k <= host.s.length; k++) {
                if (k === host.s.length || host.s[k] === ' ') {
                  var fr = measure(host.s.slice(0, k)) / total;
                  var dd = Math.abs(fr - target);
                  if (dd < bd) { bd = dd; best = k; }
                }
              }
              host.s = host.s.slice(0, best) + it.s.trim() + host.s.slice(best);
              return;
            }
          }
          rest.push(it);
        });
        var its = rest;
        its.sort(function (a, b) { return rtl ? (b.x + b.w) - (a.x + a.w) : a.x - b.x; });
        if (rtl && its.length) {
          // A closing mark at the far left of an Arabic line belongs after the Latin word it touches.
          var lastIt = its[its.length - 1];
          var mm = /^([.,:;!?]+)([A-Za-z0-9].*)$/.exec(lastIt.s);
          if (mm && NOAR.test(lastIt.s)) lastIt.s = mm[2] + mm[1];
        }
        // visual gaps
        var gapAfter = [];
        for (var i = 0; i < its.length - 1; i++) {
          var A = its[i], B = its[i + 1];
          var g = rtl ? (A.x - (B.x + B.w)) : (B.x - (A.x + A.w));
          gapAfter[i] = g > Math.min(A.h, B.h) * 0.18 && !/\s$/.test(A.s) && !/^\s/.test(B.s);
        }
        // logical order: in RTL lines, runs of non-Arabic items read left to right
        var order = [];
        if (rtl) {
          var isN = function (it) { return PUNCT.test(it.s); };
          var isL = function (it) { return NOAR.test(it.s) && !isN(it); };
          var i2 = 0;
          while (i2 < its.length) {
            if (isL(its[i2])) {
              var j = i2;
              for (;;) {
                if (j + 1 < its.length && isL(its[j + 1])) j++;
                else if (j + 2 < its.length && isN(its[j + 1]) && isL(its[j + 2])) j += 2;
                else break;
              }
              for (var k2 = j; k2 >= i2; k2--) order.push(k2);
              i2 = j + 1;
            } else { order.push(i2); i2++; }
          }
        } else for (var q = 0; q < its.length; q++) order.push(q);
        var str = '';
        order.forEach(function (idx2, pos) {
          if (pos) {
            var pi = order[pos - 1];
            var lo = Math.min(pi, idx2), hi = Math.max(pi, idx2);
            var sp = hi - lo === 1 ? gapAfter[lo] : (idx2 > pi ? gapAfter[pi] : gapAfter[idx2]);
            if (hi - lo !== 1) sp = gapAfter[Math.min(pi, idx2)];
            if (sp) str += ' ';
          }
          str += its[idx2].s;
        });
        var minX = Math.min.apply(null, L.items.map(function (i) { return i.x; })), maxX = Math.max.apply(null, L.items.map(function (i) { return i.x + i.w; }));
        out.push({ text: normAr(str.replace(/\s+$/, '')), rtl: rtl, y: L.y, h: L.h, w: maxX - minX });
      });
      return out;
    });
  }

  function pdfParagraphs(file, onProgress) {
    return openPdf(file).then(function (pdf) {
      // Fast check on up to 10 pages spread over the file: stop early on image-only PDFs.
      var idx = [], step = Math.max(1, Math.floor(pdf.numPages / 10));
      for (var q = 1; q <= pdf.numPages && idx.length < 10; q += step) idx.push(q);
      return Promise.all(idx.map(function (n) { return pdf.getPage(n).then(pageLines); })).then(function (samp) {
        checkExtractable({ pages: samp.map(function (l) { return { lines: l }; }) });
        return pdf;
      });
    }).then(function (pdf) {
      var pages = [];
      var chain = Promise.resolve();
      for (var p = 1; p <= pdf.numPages; p++) (function (p) {
        chain = chain.then(function () { return pdf.getPage(p); }).then(pageLines).then(function (lines) {
          // group lines into paragraphs by vertical gap
          var paras = [], cur = null, prev = null;
          var maxW = Math.max.apply(null, [1].concat(lines.map(function (l) { return l.w; })));
          lines.forEach(function (l) {
            var gap = prev ? prev.y - l.y : 0;
            if (!cur || gap > Math.max(prev.h, l.h) * 1.35 || prev.w < maxW * 0.7) { cur = { lines: [l.text], rtl: l.rtl }; paras.push(cur); }
            else cur.lines.push(l.text);
            prev = l;
          });
          pages.push({ lines: lines, paras: paras });
          if (onProgress) onProgress(p / pdf.numPages);
        });
      })(p);
      return chain.then(function () { return { pages: pages, n: pdf.numPages }; });
    });
  }

  var MSG_IMAGE = 'هذا الملف PDF صور ممسوحة ضوئيًا بلا طبقة نص، فلا يمكن تحويله إلى Word أو TXT مباشرة. اضغط زر OCR بالأسفل ليقرأ الموقع النص داخل المتصفح (عربي/إنجليزي)، أو استخدم Google Drive ثم Google Docs. / This PDF is scanned page images with no text layer, so it cannot be converted to Word or TXT directly. Use the OCR button below to read the text inside your browser (Arabic/English), or use Google Drive then Google Docs.';
  var MSG_FONT = 'نص هذا الملف غير قابل للاستخراج لأن خطوطه لا تحتوي خريطة يونيكود صحيحة (يظهر رموزًا غير مقروءة). لا يمكن تحويله بشكل موثوق. / The text in this PDF cannot be extracted because its fonts have no usable Unicode map (it comes out as unreadable symbols).';
  var MSG_PW = 'هذا الملف PDF محمي بكلمة مرور، لذلك لا يمكن فتحه أو تحويله بدون كلمة السر. افتحه في قارئ PDF وأزل الحماية (أو احفظ نسخة بدون كلمة سر) ثم أعد المحاولة. / This PDF is password-protected, so it cannot be opened or converted without the password. Remove the protection or save an unprotected copy, then try again.';
  var MSG_BADPDF = 'هذا الملف ليس PDF صالحًا: إما أن الملف تالف أو أن امتداده خاطئ وليس ملف PDF حقيقي. افتحه في قارئ PDF للتأكد، أو استخدم الملف الأصلي. / This file is not a valid PDF: it is damaged, or its extension is wrong and it is not really a PDF. Open it in a PDF reader to check, or use the original file.';
  var MSG_BADDOCX = 'هذا الملف ليس مستند Word صالحًا (تالف أو امتداده خاطئ). جرّب فتحه في Word أو استخدم الملف الأصلي. / This file is not a valid Word document (damaged, or the extension is wrong). Try opening it in Word, or use the original file.';
  var MSG_BADXLS = 'هذا الملف ليس جدول Excel صالحًا (تالف أو امتداده خاطئ). جرّب فتحه في Excel أو استخدم الملف الأصلي. / This file is not a valid Excel workbook (damaged, or the extension is wrong). Try opening it in Excel, or use the original file.';
  var MSG_EMPTY = 'الملف فارغ (0 بايت) ولا يوجد ما يمكن تحويله. / The file is empty (0 bytes), so there is nothing to convert.';
  var MSG_EMPTY_TEXT = 'لا يوجد نص داخل هذا الملف، فلا شيء لتحويله. / There is no text in this file, so there is nothing to convert.';
  var MSG_BADIMAGE = 'تعذر قراءة هذه الصورة (تالفة أو ليست صورة). جرّب صورة أخرى. / This image could not be read (damaged, or not an image). Try another file.';
  var MSG_NOFILES = 'لم تختر أي ملف. / No files selected.';
  var MSG_NEED2 = 'الدمج يحتاج ملفين PDF على الأقل. / Merging needs at least two PDF files.';
  var URLISH = /(https?:\/\/|www\.|[a-z0-9-]+\.(com|net|org|info|co|io|me|ly|app|blog|site|xyz)\b)/i;
  function normLine(t) { return t.replace(/[\s\d\u0660-\u0669]+/g, '').toLowerCase(); }
  function checkExtractable(r) {
    var n = r.pages.length, counts = {};
    if (global.FF_DEBUG) console.log('check', n);
    r.pages.forEach(function (pg) {
      var seen = {};
      pg.lines.forEach(function (l) { var k = normLine(l.text); if (k && !seen[k]) { seen[k] = 1; counts[k] = (counts[k] || 0) + 1; } });
    });
    var real = 0, bad = 0, total = 0, pageReal = [];
    r.pages.forEach(function (pg) {
      var pr = 0;
      pg.lines.forEach(function (l) {
        var k = normLine(l.text);
        var repeated = n >= 2 && counts[k] >= Math.max(2, Math.ceil(n * 0.4));
        if (repeated || URLISH.test(l.text)) return;
        var letters = (l.text.match(/[A-Za-z\u0600-\u06FF\u0750-\u077F]/g) || []).length;
        var junk = (l.text.match(/[\uE000-\uF8FF\uFFFD\u0000-\u0008\u000E-\u001F]/g) || []).length;
        real += letters; pr += letters; bad += junk; total += l.text.length;
      });
      pageReal.push(pr);
    });
    if (total > 20 && bad / total > 0.25) throw codedError(MSG_FONT, 'PDF_FONT');
    // Image-only rule: refuse only when nearly every page is empty of real text.
    // Watermark URLs and lines repeated on most pages do not count as text.
    var FLOOR = 6;
    if (n <= 2) {
      if (real === 0) throw codedError(MSG_IMAGE, 'IMAGE_PDF');
      return;
    }
    var blank = pageReal.filter(function (c) { return c < FLOOR; }).length;
    if (blank / n >= 0.8 && real < 20) throw codedError(MSG_IMAGE, 'IMAGE_PDF');
  }

  function pdfToText(file, o) {
    return pdfParagraphs(file, o.onProgress).then(function (r) {
      checkExtractable(r);
      var all = r.pages.map(function (pg) { return pg.lines.map(function (l) { return l.text; }).join('\n'); });
      var txt = all.join('\n\n');
      if (!txt.trim()) throw new Error('لا يوجد نص قابل للاستخراج (ربما PDF ممسوح ضوئيًا) / No extractable text (maybe a scanned PDF)');
      return { blob: textBlob(txt), name: base(file.name) + '.txt' };
    });
  }

  function docxParagraph(text, rtl) {
    var run = '<w:r><w:rPr>' + (rtl ? '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:rtl/><w:lang w:bidi="ar-SA"/>' : '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>') + '<w:sz w:val="24"/><w:szCs w:val="24"/></w:rPr>';
    var parts = text.split('\n');
    var inner = parts.map(function (t, i) { return (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + escXml(t) + '</w:t>'; }).join('');
    return '<w:p><w:pPr>' + (rtl ? '<w:bidi/><w:jc w:val="left"/>' : '') + '<w:spacing w:after="160"/></w:pPr>' + run + inner + '</w:r></w:p>';
  }
  function buildDocx(paras) {
    var NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    var body = '';
    paras.forEach(function (p, i) {
      body += docxParagraph(p.text, p.rtl);
      if (p.pageEnd && i < paras.length - 1) body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    });
    var XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    var doc = XML + '<w:document ' + NS + '><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>';
    var styles = XML + '<w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Arial"/><w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>';
    var settings = XML + '<w:settings ' + NS + '><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/><w:compatSetting w:name="overrideTableStyleFontSizeAndJustification" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/><w:compatSetting w:name="enableOpenTypeFeatures" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/><w:compatSetting w:name="doNotFlipMirrorIndents" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/></w:compat></w:settings>';
    var ct = XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';
    var rels = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>';
    var docRels = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/></Relationships>';
    var now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    var core = XML + '<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:creator>FileForge</dc:creator><dcterms:created xsi:type="dcterms:W3CDTF">' + now + '</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">' + now + '</dcterms:modified></cp:coreProperties>';
    var app = XML + '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>Microsoft Office Word</Application><AppVersion>16.0000</AppVersion></Properties>';
    return libs.zip().then(function () {
      var z = fflate.zipSync({
        '[Content_Types].xml': u8(ct),
        '_rels/.rels': u8(rels),
        'word/document.xml': u8(doc),
        'word/_rels/document.xml.rels': u8(docRels),
        'word/styles.xml': u8(styles),
        'word/settings.xml': u8(settings),
        'docProps/core.xml': u8(core),
        'docProps/app.xml': u8(app)
      });
      return blobOf(z, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    });
  }

  function pdfToWord(file, o) {
    return pdfParagraphs(file, o.onProgress).then(function (r) {
      checkExtractable(r);
      var paras = [];
      r.pages.forEach(function (pg) {
        pg.paras.forEach(function (p, i) {
          paras.push({ text: p.lines.join(p.rtl ? ' ' : '\n'), rtl: p.rtl });
        });
        if (paras.length) paras[paras.length - 1].pageEnd = true;
      });
      if (!paras.length) throw new Error('لا يوجد نص قابل للاستخراج (ربما PDF ممسوح ضوئيًا) / No extractable text (maybe a scanned PDF)');
      return buildDocx(paras).then(function (b) { return { blob: b, name: base(file.name) + '.docx' }; });
    });
  }

  function pdfToImages(fmt) {
    return function (file, o) {
      var scale = o.pdfScale || 2;
      var mime = fmt === 'jpg' ? 'image/jpeg' : 'image/png';
      return openPdf(file).then(function (pdf) {
        var files = [];
        var chain = Promise.resolve();
        var pad = String(pdf.numPages).length;
        for (var p = 1; p <= pdf.numPages; p++) (function (p) {
          chain = chain.then(function () { return pdf.getPage(p); }).then(function (page) {
            var vp = page.getViewport({ scale: scale });
            // keep canvases within what a phone can handle
            var maxPx = 4096;
            if (Math.max(vp.width, vp.height) > maxPx) vp = page.getViewport({ scale: scale * maxPx / Math.max(vp.width, vp.height) });
            var c = document.createElement('canvas');
            c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
            var ctx = c.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
            return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
              return canvasBlob(c, mime, 0.92);
            }).then(function (b) { return b.arrayBuffer(); }).then(function (ab) {
              var n = String(p); while (n.length < pad) n = '0' + n;
              files.push({ name: base(file.name) + '-' + n + '.' + fmt, data: new Uint8Array(ab) });
              c.width = c.height = 0;
              page.cleanup();
              if (o.onProgress) o.onProgress(p / pdf.numPages);
            });
          });
        })(p);
        return chain.then(function () {
          if (files.length === 1) return { blob: blobOf(files[0].data, mime), name: files[0].name };
          return zipFiles(files).then(function (b) { return { blob: b, name: base(file.name) + '-' + fmt + '.zip', note: files.length + ' pages' }; });
        });
      });
    };
  }

  /* ---------- Word ---------- */
  function docxHtmlBody(file) {
    return libs.mammoth().then(function () { return readBuf(file); }).then(function (ab) {
      return mammoth.convertToHtml({ arrayBuffer: ab });
    }).then(function (r) { return r.value; }).catch(function (e) {
      if (e && e.code) throw e;
      throw codedError(MSG_BADDOCX, 'DOCX_INVALID');
    });
  }
  function docxToText(file) {
    return docxHtmlBody(file).then(function (html) {
      var t = htmlToText(html);
      if (!t.trim()) throw codedError(MSG_EMPTY_TEXT, 'EMPTY_TEXT');
      return { blob: textBlob(t), name: base(file.name) + '.txt' };
    });
  }
  function docxToHtml(file) {
    return docxHtmlBody(file).then(function (html) {
      var doc = '<!DOCTYPE html>\n<html lang="ar" dir="auto"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(base(file.name)) + '</title><style>body{font-family:Tahoma,Arial,sans-serif;max-width:800px;margin:2rem auto;padding:0 1rem;line-height:1.8}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:4px 8px}img{max-width:100%}</style></head><body>' +
        html.replace(/<(p|h[1-6]|li|td|th)(\s|>)/g, '<$1 dir="auto"$2') + '</body></html>';
      return { blob: textBlob(doc, 'text/html'), name: base(file.name) + '.html' };
    });
  }

  // minimal PDF writer: one JPEG per page
  function buildPdfFromJpegs(pages) {
    var chunks = [], offsets = [], len = 0;
    function push(x) { var b = typeof x === 'string' ? u8(x) : x; chunks.push(b); len += b.length; }
    function obj(n, content) { offsets[n] = len; push(n + ' 0 obj\n'); push(content); push('\nendobj\n'); }
    push('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
    var n = pages.length;
    var kids = [];
    for (var i = 0; i < n; i++) kids.push((3 + i * 3) + ' 0 R');
    obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
    obj(2, '<< /Type /Pages /Kids [' + kids.join(' ') + '] /Count ' + n + ' >>');
    pages.forEach(function (pg, i) {
      var pn = 3 + i * 3, cn = pn + 1, im = pn + 2;
      var W = pg.pw || 595.28, H = pg.ph || 841.89;
      obj(pn, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + ']' + (pg.rot ? ' /Rotate ' + pg.rot : '') + ' /Resources << /XObject << /Im0 ' + im + ' 0 R >> >> /Contents ' + cn + ' 0 R >>');
      var cs = 'q ' + W + ' 0 0 ' + H + ' 0 0 cm /Im0 Do Q';
      obj(cn, '<< /Length ' + cs.length + ' >>\nstream\n' + cs + '\nendstream');
      offsets[im] = len;
      push(im + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + pg.w + ' /Height ' + pg.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + pg.data.length + ' >>\nstream\n');
      push(pg.data);
      push('\nendstream\nendobj\n');
    });
    var total = 3 + n * 3;
    var xref = len;
    var x = 'xref\n0 ' + total + '\n0000000000 65535 f \n';
    for (var k = 1; k < total; k++) x += String(offsets[k]).padStart(10, '0') + ' 00000 n \n';
    push(x + 'trailer\n<< /Size ' + total + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF');
    return new Blob(chunks, { type: 'application/pdf' });
  }

  function svgToCanvas(svgStr, w, h, scale) {
    return new Promise(function (res, rej) {
      var img = new Image();
      var url = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svgStr);
      img.onload = function () {
        var c = document.createElement('canvas');
        c.width = Math.round(w * scale); c.height = Math.round(h * scale);
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        res(c);
      };
      img.onerror = function () { rej(new Error('تعذر رسم الصفحة / Could not render page')); };
      img.src = url;
    });
  }

  var PAGE_W = 700, PAGE_H = 990, PAD_X = 47, PAD_Y = 66; // CSS px, A4 at 96dpi is 794x1123
  var DOC_CSS = 'font-family:Tahoma,"Noto Naskh Arabic","Segoe UI",Arial,sans-serif;font-size:15px;line-height:1.7;color:#111;';
  function docxToPdf(file, o) {
    return docxHtmlBody(file).then(function (html) {
      var host = document.createElement('div');
      host.style.cssText = 'position:fixed;left:-99999px;top:0;width:' + PAGE_W + 'px;' + DOC_CSS;
      host.innerHTML = html;
      host.querySelectorAll('p,h1,h2,h3,h4,h5,h6,li,td,th,blockquote').forEach(function (e) { e.setAttribute('dir', 'auto'); });
      host.querySelectorAll('ul,ol').forEach(function (e) {
        var first = e.querySelector('li');
        e.setAttribute('dir', first && isRTLText(first.textContent) ? 'rtl' : 'ltr');
      });
      host.querySelectorAll('table').forEach(function (t) { t.style.cssText += ';border-collapse:collapse;max-width:100%'; t.querySelectorAll('td,th').forEach(function (c) { c.style.cssText += ';border:1px solid #999;padding:4px 8px'; }); });
      host.querySelectorAll('img').forEach(function (im) { im.style.maxWidth = '100%'; im.style.height = 'auto'; });
      host.querySelectorAll('h1').forEach(function (e) { e.style.fontSize = '26px'; });
      host.querySelectorAll('h2').forEach(function (e) { e.style.fontSize = '21px'; });
      host.querySelectorAll('h3').forEach(function (e) { e.style.fontSize = '18px'; });
      document.body.appendChild(host);
      // wait for images
      var imgs = Array.prototype.slice.call(host.querySelectorAll('img'));
      return Promise.all(imgs.map(function (im) { return im.complete ? 1 : new Promise(function (r) { im.onload = im.onerror = r; }); })).then(function () {
        var blocks = Array.prototype.slice.call(host.children);
        if (!blocks.length) { host.remove(); throw new Error('المستند فارغ / The document is empty'); }
        var pages = [[]], used = 0;
        blocks.forEach(function (b) {
          var cs = getComputedStyle(b);
          var h = b.offsetHeight + parseFloat(cs.marginTop) + parseFloat(cs.marginBottom);
          if (used + h > PAGE_H && pages[pages.length - 1].length) { pages.push([]); used = 0; }
          pages[pages.length - 1].push(b);
          used += h;
        });
        var out = [], chain = Promise.resolve();
        pages.forEach(function (blks, pi) {
          chain = chain.then(function () {
            var wrap = document.createElement('div');
            wrap.setAttribute('xmlns', 'http://www.w3.org/1999/xhtml');
            wrap.setAttribute('style', DOC_CSS + 'width:' + PAGE_W + 'px;');
            blks.forEach(function (b) { wrap.appendChild(b.cloneNode(true)); });
            var xml = new XMLSerializer().serializeToString(wrap);
            var W = 794, H = 1123;
            var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '"><rect width="100%" height="100%" fill="#fff"/><foreignObject x="' + PAD_X + '" y="' + PAD_Y + '" width="' + PAGE_W + '" height="' + (H - PAD_Y * 2) + '">' + xml + '</foreignObject></svg>';
            return svgToCanvas(svg, W, H, 1.6).then(function (c) {
              return canvasBlob(c, 'image/jpeg', 0.88).then(function (b) { return b.arrayBuffer(); }).then(function (ab) {
                out.push({ w: c.width, h: c.height, data: new Uint8Array(ab) });
                c.width = c.height = 0;
                if (o.onProgress) o.onProgress((pi + 1) / pages.length);
              });
            });
          });
        });
        return chain.then(function () {
          host.remove();
          return { blob: buildPdfFromJpegs(out), name: base(file.name) + '.pdf', note: 'pdf-raster' };
        }, function (e) { host.remove(); throw e; });
      });
    });
  }

  /* ---------- Excel ---------- */
  function readWorkbook(file) {
    return libs.xlsx().then(function () { return readBuf(file); }).then(function (ab) {
      return XLSX.read(new Uint8Array(ab), { type: 'array', cellDates: true });
    }).catch(function (e) {
      if (e && e.code) throw e;
      throw codedError(MSG_BADXLS, 'XLSX_INVALID');
    });
  }
  function excelToCsv(file) {
    return readWorkbook(file).then(function (wb) {
      wb.SheetNames.forEach(function (n) {
        var sh = wb.Sheets[n];
        Object.keys(sh).forEach(function (k) {
          var c = sh[k];
          if (k[0] !== '!' && c && c.v instanceof Date) {
            var v = c.v, q = function (x) { return x < 10 ? '0' + x : '' + x; };
            c.w = v.getFullYear() + '-' + q(v.getMonth() + 1) + '-' + q(v.getDate()) + ((v.getHours() || v.getMinutes()) ? ' ' + q(v.getHours()) + ':' + q(v.getMinutes()) : '');
          }
        });
      });
      var files = wb.SheetNames.map(function (n) {
        return { name: n, csv: XLSX.utils.sheet_to_csv(wb.Sheets[n], { FS: ',', RS: '\n', dateNF: 'yyyy-mm-dd' }) };
      });
      if (files.length === 1) return { blob: textBlob('\uFEFF' + files[0].csv, 'text/csv'), name: base(file.name) + '.csv' };
      return zipFiles(files.map(function (f) { return { name: base(file.name) + '-' + f.name.replace(/[\\/:*?"<>|]/g, '_') + '.csv', data: u8('\uFEFF' + f.csv) }; })).then(function (b) {
        return { blob: b, name: base(file.name) + '-csv.zip', note: files.length + ' sheets' };
      });
    });
  }
  function excelToJson(file) {
    return readWorkbook(file).then(function (wb) {
      var res = {};
      function p2(n) { return n < 10 ? '0' + n : '' + n; }
      function fixDates(rows) {
        rows.forEach(function (r) {
          Object.keys(r).forEach(function (k) {
            var v = r[k];
            if (v instanceof Date) {
              var d = v.getFullYear() + '-' + p2(v.getMonth() + 1) + '-' + p2(v.getDate());
              if (v.getHours() || v.getMinutes() || v.getSeconds()) d += 'T' + p2(v.getHours()) + ':' + p2(v.getMinutes()) + ':' + p2(v.getSeconds());
              r[k] = d;
            }
          });
        });
        return rows;
      }
      wb.SheetNames.forEach(function (n) { res[n] = fixDates(XLSX.utils.sheet_to_json(wb.Sheets[n], { defval: null, raw: true })); });
      var data = wb.SheetNames.length === 1 ? res[wb.SheetNames[0]] : res;
      return { blob: textBlob(JSON.stringify(data, null, 2), 'application/json'), name: base(file.name) + '.json' };
    });
  }

  /* ---------- Images ---------- */
  function loadImage(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(ext(file.name) === 'svg' && file.type !== 'image/svg+xml' ? new Blob([file], { type: 'image/svg+xml' }) : file);
      var img = new Image();
      img.onload = function () { res({ img: img, url: url }); };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('تعذر قراءة الصورة / Could not read the image')); };
      img.src = url;
    });
  }
  function drawToCanvas(file, o, opaque) {
    return loadImage(file).then(function (r) {
      var w = r.img.naturalWidth, h = r.img.naturalHeight;
      if (!w || !h) {
        // SVG without intrinsic size
        w = 1024; h = 1024;
      }
      var maxW = o.maxDim || 0;
      if (maxW && Math.max(w, h) > maxW) { var k = maxW / Math.max(w, h); w = Math.round(w * k); h = Math.round(h * k); }
      var c = document.createElement('canvas'); c.width = w; c.height = h;
      var ctx = c.getContext('2d');
      if (opaque) { ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h); }
      ctx.drawImage(r.img, 0, 0, w, h);
      URL.revokeObjectURL(r.url);
      return c;
    });
  }
  function encodeBmp(canvas) {
    var w = canvas.width, h = canvas.height;
    var d = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    var rowSize = Math.ceil(w * 3 / 4) * 4;
    var size = 54 + rowSize * h;
    var buf = new ArrayBuffer(size), v = new DataView(buf), px = new Uint8Array(buf);
    v.setUint8(0, 0x42); v.setUint8(1, 0x4D);
    v.setUint32(2, size, true); v.setUint32(10, 54, true);
    v.setUint32(14, 40, true); v.setInt32(18, w, true); v.setInt32(22, h, true);
    v.setUint16(26, 1, true); v.setUint16(28, 24, true); v.setUint32(34, rowSize * h, true);
    v.setInt32(38, 2835, true); v.setInt32(42, 2835, true);
    for (var y = 0; y < h; y++) {
      var o = 54 + (h - 1 - y) * rowSize;
      for (var x = 0; x < w; x++) {
        var i = (y * w + x) * 4, a = d[i + 3] / 255;
        px[o++] = Math.round(d[i + 2] * a + 255 * (1 - a));
        px[o++] = Math.round(d[i + 1] * a + 255 * (1 - a));
        px[o++] = Math.round(d[i] * a + 255 * (1 - a));
      }
    }
    return blobOf(buf, 'image/bmp');
  }
  function imageTo(fmt) {
    return function (file, o) {
      var q = (o.quality || 85) / 100;
      return drawToCanvas(file, o, fmt === 'jpg' || fmt === 'bmp').then(function (c) {
        var p;
        if (fmt === 'png') p = canvasBlob(c, 'image/png');
        else if (fmt === 'jpg') p = canvasBlob(c, 'image/jpeg', q);
        else if (fmt === 'webp') p = canvasBlob(c, 'image/webp', q);
        else if (fmt === 'bmp') p = Promise.resolve(encodeBmp(c));
        else if (fmt === 'svg') {
          p = canvasBlob(c, 'image/png').then(function (b) { return b.arrayBuffer(); }).then(function (ab) {
            var bin = ''; var a = new Uint8Array(ab);
            for (var i = 0; i < a.length; i += 8192) bin += String.fromCharCode.apply(null, a.subarray(i, i + 8192));
            var svg = '<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="' + c.width + '" height="' + c.height + '" viewBox="0 0 ' + c.width + ' ' + c.height + '"><image width="' + c.width + '" height="' + c.height + '" xlink:href="data:image/png;base64,' + btoa(bin) + '"/></svg>';
            return blobOf(svg, 'image/svg+xml');
          });
        }
        return p.then(function (b) {
          c.width = c.height = 0;
          var e = fmt === 'jpg' ? 'jpg' : fmt;
          return { blob: b, name: base(file.name) + (ext(file.name) === e ? '-compressed' : '') + '.' + e, note: fmt === 'svg' ? 'svg-embed' : '' };
        });
      });
    };
  }

  /* ---------- Text family ---------- */
  function parseCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    // detect delimiter from first line
    var first = text.split(/\r?\n/)[0] || '';
    var delim = ',';
    var best = 0;
    [',', ';', '\t'].forEach(function (d) { var n = first.split(d).length; if (n > best) { best = n; delim = d; } });
    var rows = [], row = [], cell = '', q = false;
    for (var i = 0; i < text.length; i++) {
      var ch = text[i];
      if (q) {
        if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; }
        else cell += ch;
      } else if (ch === '"') q = true;
      else if (ch === delim) { row.push(cell); cell = ''; }
      else if (ch === '\n' || ch === '\r') {
        if (ch === '\r' && text[i + 1] === '\n') i++;
        row.push(cell); rows.push(row); row = []; cell = '';
      } else cell += ch;
    }
    if (cell.length || row.length) { row.push(cell); rows.push(row); }
    return rows.filter(function (r) { return !(r.length === 1 && r[0] === ''); });
  }
  function csvCell(v) {
    if (v === null || v === undefined) return '';
    if (typeof v === 'object') v = JSON.stringify(v);
    v = String(v);
    return /[",\r\n;]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
  }
  function toCsv(rows) { return rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n'); }
  function autoValue(s) {
    if (s !== '' && /^-?\d+(\.\d+)?$/.test(s) && !/^0\d/.test(s) && s.length < 16) return Number(s);
    return s;
  }
  function csvToObjects(rows) {
    if (!rows.length) return [];
    var head = rows[0].map(function (h, i) { return h || 'column' + (i + 1); });
    return rows.slice(1).map(function (r) { var o = {}; head.forEach(function (h, i) { o[h] = autoValue(r[i] === undefined ? '' : r[i]); }); return o; });
  }
  function jsonToRows(data) {
    if (!Array.isArray(data)) {
      if (data && typeof data === 'object') {
        var keys = Object.keys(data);
        var arrKey = keys.filter(function (k) { return Array.isArray(data[k]) && data[k].length && typeof data[k][0] === 'object'; });
        if (arrKey.length === 1 && keys.length === 1) data = data[arrKey[0]];
        else data = [data];
      } else data = [{ value: data }];
    }
    var keys2 = [];
    data.forEach(function (it) {
      if (it && typeof it === 'object' && !Array.isArray(it)) Object.keys(it).forEach(function (k) { if (keys2.indexOf(k) < 0) keys2.push(k); });
    });
    if (!keys2.length) return [['value']].concat(data.map(function (v) { return [typeof v === 'object' ? JSON.stringify(v) : v]; }));
    return [keys2].concat(data.map(function (it) { return keys2.map(function (k) { return it && it[k]; }); }));
  }
  function mdEscCell(s) { return String(s === null || s === undefined ? '' : (typeof s === 'object' ? JSON.stringify(s) : s)).replace(/\|/g, '\\|').replace(/\r?\n/g, ' '); }
  function rowsToMd(rows) {
    if (!rows.length) return '';
    var w = rows[0].length;
    var out = ['| ' + rows[0].map(mdEscCell).join(' | ') + ' |', '| ' + rows[0].map(function () { return '---'; }).join(' | ') + ' |'];
    rows.slice(1).forEach(function (r) { var c = []; for (var i = 0; i < w; i++) c.push(mdEscCell(r[i])); out.push('| ' + c.join(' | ') + ' |'); });
    return out.join('\n');
  }
  function rowsToHtmlTable(rows) {
    var h = '<table>\n';
    rows.forEach(function (r, i) {
      h += '<tr>' + r.map(function (c) { var t = i === 0 ? 'th' : 'td'; return '<' + t + '>' + esc(c === null || c === undefined ? '' : (typeof c === 'object' ? JSON.stringify(c) : c)) + '</' + t + '>'; }).join('') + '</tr>\n';
    });
    return h + '</table>';
  }
  function htmlPage(inner, title) {
    return '<!DOCTYPE html>\n<html lang="ar" dir="auto"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title || '') + '</title><style>body{font-family:Tahoma,Arial,sans-serif;max-width:800px;margin:2rem auto;padding:0 1rem;line-height:1.8}table{border-collapse:collapse}td,th{border:1px solid #bbb;padding:4px 8px}pre{white-space:pre-wrap}</style></head><body dir="auto">\n' + inner + '\n</body></html>';
  }
  function rowsToText(rows) {
    return rows.map(function (r) { return r.map(function (c) { return c === null || c === undefined ? '' : (typeof c === 'object' ? JSON.stringify(c) : String(c)); }).join('\t'); }).join('\n');
  }

  var BLOCK = /^(P|DIV|H[1-6]|LI|UL|OL|TABLE|TR|BLOCKQUOTE|PRE|SECTION|ARTICLE|HEADER|FOOTER|BR|HR)$/;
  function htmlDoc(s) { return new DOMParser().parseFromString(s, 'text/html'); }
  function htmlToText(s) {
    var d = htmlDoc(s);
    d.querySelectorAll('script,style,noscript,head').forEach(function (e) { e.remove(); });
    var out = '';
    (function walk(n, inCell) {
      if (n.nodeType === 3) { out += n.nodeValue.replace(/\s+/g, ' '); return; }
      if (n.nodeType !== 1) return;
      var cell = n.tagName === 'TD' || n.tagName === 'TH';
      var b = BLOCK.test(n.tagName);
      if (!inCell && n.tagName === 'LI') out += '\n- ';
      else if (b && !inCell) out += '\n';
      n.childNodes.forEach(function (c) { walk(c, inCell || cell); });
      if (cell) out += '\t';
      if (b && !inCell && n.tagName !== 'LI' && n.tagName !== 'TR') out += '\n';
    })(d.body, false);
    return out.replace(/^[ \t]+/gm, '').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\s+|\s+$/g, '') + '\n';
  }
  function htmlToMd(s) {
    var d = htmlDoc(s);
    d.querySelectorAll('script,style,noscript,head').forEach(function (e) { e.remove(); });
    function inline(n) {
      if (n.nodeType === 3) return n.nodeValue.replace(/\s+/g, ' ');
      if (n.nodeType !== 1) return '';
      var c = Array.prototype.map.call(n.childNodes, inline).join('');
      switch (n.tagName) {
        case 'STRONG': case 'B': return c.trim() ? '**' + c.trim() + '**' : c;
        case 'EM': case 'I': return c.trim() ? '*' + c.trim() + '*' : c;
        case 'CODE': return '`' + c + '`';
        case 'A': return '[' + c + '](' + (n.getAttribute('href') || '') + ')';
        case 'IMG': return '![' + (n.getAttribute('alt') || '') + '](' + (n.getAttribute('src') || '') + ')';
        case 'BR': return '  \n';
        default: return c;
      }
    }
    function block(n, ctx) {
      if (n.nodeType === 3) { var t = n.nodeValue.replace(/\s+/g, ' ').trim(); return t ? t + '\n\n' : ''; }
      if (n.nodeType !== 1) return '';
      var tag = n.tagName;
      if (/^H[1-6]$/.test(tag)) return '#'.repeat(+tag[1]) + ' ' + inline(n).trim() + '\n\n';
      if (tag === 'P') return inline(n).trim() + '\n\n';
      if (tag === 'PRE') return '```\n' + n.textContent.replace(/\n$/, '') + '\n```\n\n';
      if (tag === 'BLOCKQUOTE') return Array.prototype.map.call(n.childNodes, function (x) { return block(x); }).join('').trim().split('\n').map(function (l) { return '> ' + l; }).join('\n') + '\n\n';
      if (tag === 'UL' || tag === 'OL') {
        var i = 0;
        return Array.prototype.map.call(n.children, function (li) { i++; return (tag === 'OL' ? i + '. ' : '- ') + inline(li).trim(); }).join('\n') + '\n\n';
      }
      if (tag === 'HR') return '---\n\n';
      if (tag === 'TABLE') {
        var rows = Array.prototype.map.call(n.querySelectorAll('tr'), function (tr) { return Array.prototype.map.call(tr.children, function (c) { return c.textContent.trim(); }); });
        return rowsToMd(rows) + '\n\n';
      }
      var kids = Array.prototype.slice.call(n.childNodes);
      var hasBlock = kids.some(function (k) { return k.nodeType === 1 && BLOCK.test(k.tagName); });
      if (!hasBlock) { var t2 = inline(n).trim(); return t2 ? t2 + '\n\n' : ''; }
      return kids.map(function (k) { return block(k); }).join('');
    }
    return block(d.body).replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }
  function htmlTables(s) {
    var d = htmlDoc(s);
    return Array.prototype.map.call(d.querySelectorAll('table'), function (t) {
      return Array.prototype.map.call(t.querySelectorAll('tr'), function (tr) { return Array.prototype.map.call(tr.children, function (c) { return c.textContent.trim(); }); });
    });
  }
  function htmlToJson(s) {
    var d = htmlDoc(s);
    var title = (d.title || '').trim();
    d.querySelectorAll('script,style,noscript').forEach(function (e) { e.remove(); });
    var res = {
      title: title,
      headings: Array.prototype.map.call(d.querySelectorAll('h1,h2,h3,h4,h5,h6'), function (h) { return { level: +h.tagName[1], text: h.textContent.trim() }; }),
      text: htmlToText(s).trim(),
      links: Array.prototype.map.call(d.querySelectorAll('a[href]'), function (a) { return { text: a.textContent.trim(), href: a.getAttribute('href') }; }),
      tables: htmlTables(s)
    };
    return JSON.stringify(res, null, 2);
  }
  function mdBlocks(md) {
    return libs.marked().then(function () {
      var toks = marked.lexer(md);
      var out = [];
      toks.forEach(function (t) {
        if (t.type === 'space') return;
        var txt = t.type === 'list' ? t.items.map(function (i) { return i.text; }).join('\n') : (t.type === 'table' ? [t.header].concat(t.rows).map(function (r) { return r.map(function (c) { return c.text; }).join(' | '); }).join('\n') : (t.text || t.raw));
        var o = { type: t.type, text: String(txt).trim() };
        if (t.type === 'heading') o.level = t.depth;
        out.push(o);
      });
      return out;
    });
  }
  function mdToHtmlStr(md) { return libs.marked().then(function () { return marked.parse(md); }); }

  function textSource(file) { return readText(file).then(function (s) { return s.replace(/^\uFEFF/, ''); }); }
  function txtRows(s) { return s.replace(/\r\n?/g, '\n').split('\n'); }

  var T = {
    'txt>md': function (s) { return Promise.resolve(s.replace(/\r\n?/g, '\n').replace(/([^\n])\n(?=[^\n])/g, '$1  \n')); },
    'txt>html': function (s, f) {
      var paras = s.replace(/\r\n?/g, '\n').split(/\n{2,}/).filter(function (p) { return p.trim(); });
      return Promise.resolve(htmlPage(paras.map(function (p) { return '<p dir="auto">' + esc(p).replace(/\n/g, '<br>\n') + '</p>'; }).join('\n'), base(f.name)));
    },
    'txt>json': function (s) { return Promise.resolve(JSON.stringify({ lines: txtRows(s).filter(function (l) { return l.length; }) }, null, 2)); },
    'txt>csv': function (s) { return Promise.resolve(toCsv([['text']].concat(txtRows(s).filter(function (l) { return l.length; }).map(function (l) { return [l]; })))); },

    'md>txt': function (s) { return mdToHtmlStr(s).then(htmlToText); },
    'md>html': function (s, f) { return mdToHtmlStr(s).then(function (h) { return htmlPage(h, base(f.name)); }); },
    'md>json': function (s) { return mdBlocks(s).then(function (b) { return JSON.stringify(b, null, 2); }); },
    'md>csv': function (s) { return mdBlocks(s).then(function (b) { return toCsv([['type', 'text']].concat(b.map(function (x) { return [x.type, x.text]; }))); }); },

    'html>txt': function (s) { return Promise.resolve(htmlToText(s)); },
    'html>md': function (s) { return Promise.resolve(htmlToMd(s)); },
    'html>json': function (s) { return Promise.resolve(htmlToJson(s)); },
    'html>csv': function (s) {
      var t = htmlTables(s);
      if (!t.length) return Promise.reject(new Error('لا يوجد جدول داخل ملف HTML / No <table> found in the HTML file'));
      return Promise.resolve(toCsv(t[0]));
    },

    'json>csv': function (s) { return Promise.resolve(toCsv(jsonToRows(JSON.parse(s)))); },
    'json>txt': function (s) { return Promise.resolve(JSON.stringify(JSON.parse(s), null, 2)); },
    'json>md': function (s) {
      var d = JSON.parse(s);
      if (Array.isArray(d) && d.length && typeof d[0] === 'object') return Promise.resolve(rowsToMd(jsonToRows(d)) + '\n');
      return Promise.resolve('```json\n' + JSON.stringify(d, null, 2) + '\n```\n');
    },
    'json>html': function (s, f) {
      var d = JSON.parse(s);
      if (Array.isArray(d) && d.length && typeof d[0] === 'object') return Promise.resolve(htmlPage(rowsToHtmlTable(jsonToRows(d)), base(f.name)));
      return Promise.resolve(htmlPage('<pre>' + esc(JSON.stringify(d, null, 2)) + '</pre>', base(f.name)));
    },

    'csv>json': function (s) { return Promise.resolve(JSON.stringify(csvToObjects(parseCsv(s)), null, 2)); },
    'csv>txt': function (s) { return Promise.resolve(rowsToText(parseCsv(s)) + '\n'); },
    'csv>md': function (s) { return Promise.resolve(rowsToMd(parseCsv(s)) + '\n'); },
    'csv>html': function (s, f) { return Promise.resolve(htmlPage(rowsToHtmlTable(parseCsv(s)), base(f.name))); }
  };
  var TEXT_MIME = { md: 'text/markdown', html: 'text/html', json: 'application/json', csv: 'text/csv', txt: 'text/plain' };
  var TEXT_EXT = { md: 'md', html: 'html', json: 'json', csv: 'csv', txt: 'txt' };
  function textConv(from, to) {
    var fn = T[from + '>' + to];
    return function (file) {
      return textSource(file).then(function (s) {
        if (!s || !s.trim()) throw codedError(MSG_EMPTY_TEXT, 'EMPTY_TEXT');
        return fn(s, file);
      }).then(function (out) {
        var prefix = to === 'csv' ? '\uFEFF' : '';
        return { blob: textBlob(prefix + out, TEXT_MIME[to]), name: base(file.name) + '.' + TEXT_EXT[to] };
      }).catch(function (e) {
        if (e instanceof SyntaxError) throw new Error('ملف JSON غير صالح / Invalid JSON: ' + e.message);
        throw e;
      });
    };
  }


  /* ---------- OCR: scanned PDFs and images (tesseract.js, lazy) ---------- */
  var MSG_CANCEL = 'تم إلغاء OCR ولم يُحفظ ناتج. / OCR was cancelled; nothing was saved.';
  var MSG_OCR_EMPTY = 'لم يتعرف OCR على أي نص في هذا الملف. جرّب صورة أوضح أو دقة أعلى. / OCR found no text in this file. Try a sharper scan or a higher resolution.';
  function loadTesseract() { return loadScript('vendor/tesseract/tesseract.min.js'); }

  function ocrWorker(langs, logger) {
    return loadTesseract().then(function () {
      return global.Tesseract.createWorker(langs, 1, {
        workerPath: ROOT + 'vendor/tesseract/worker.min.js',
        corePath: ROOT + 'vendor/tesseract',
        langPath: ROOT + 'vendor/tessdata',
        workerBlobURL: false,
        gzip: false,
        logger: logger,
        errorHandler: function (e) { if (global.FF_DEBUG) console.log('ocr error', e); }
      });
    });
  }

  function ocrCanvasFromPage(pdf, n, maxDim) {
    return pdf.getPage(n).then(function (page) {
      var b0 = page.getViewport({ scale: 1 });
      var longest = Math.max(b0.width, b0.height) || 1;
      var scale = Math.min(4, Math.max(1, maxDim / longest));
      var vp = page.getViewport({ scale: scale });
      var c = document.createElement('canvas');
      c.width = Math.round(vp.width); c.height = Math.round(vp.height);
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
      return page.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise.then(function () { return c; });
    });
  }

  function ocrCanvasFromImage(file, maxDim) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var longest = Math.max(img.naturalWidth, img.naturalHeight) || 1;
        var scale = Math.min(2, Math.max(1, maxDim / longest));
        var c = document.createElement('canvas');
        c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res(c);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('تعذر قراءة الصورة / Could not read the image')); };
      img.src = url;
    });
  }

  // Runs OCR page by page, keeping only text in memory. Returns {promise, cancel}.
  function ocrJob(file, o) {
    o = o || {};
    var langs = o.ocrLang || 'ara+eng';
    var maxDim = o.ocrDim || 1800;
    var isPdf = /\.pdf$/i.test(file.name);
    var cancelled = false, worker = null, total = 0, done = 0, started = Date.now(), lastPage = Date.now();
    var collected = [], confSum = 0, confCount = 0;
    var settle = {};
    var p = new Promise(function (res, rej) { settle.res = res; settle.rej = rej; });

    function logger(m) {
      if (cancelled || !total || !o.onProgress) return;
      var frac = (m && typeof m.progress === 'number') ? m.progress : 0;
      o.onProgress(Math.min(1, (done + Math.min(1, frac)) / total));
    }
    function stop() {
      cancelled = true;
      var w = worker; worker = null;
      if (w) { try { w.terminate(); } catch (e) {} }
    }
    function check() { if (cancelled) throw new Error(MSG_CANCEL); }

    var run = Promise.resolve().then(function () {
      check();
      return ocrWorker(langs, logger);
    }).then(function (w) {
      worker = w;
      check();
      if (!isPdf) {
        total = 1;
        return ocrCanvasFromImage(file, maxDim).then(function (c) {
          return w.recognize(c).then(function (r) {
            c.width = 0; c.height = 0;
            if (r.data && typeof r.data.confidence === 'number') { confSum += r.data.confidence; confCount++; }
            return [r.data.text || ''];
          });
        });
      }
      return openPdf(file).then(function (pdf) {
        total = pdf.numPages;
        if (o.onProgress) o.onProgress(0);
        var chain = Promise.resolve();
        for (var n = 1; n <= pdf.numPages; n++) (function (n) {
          chain = chain.then(function () {
            check();
            return ocrCanvasFromPage(pdf, n, maxDim).then(function (c) {
              return w.recognize(c).then(function (r) {
                c.width = 0; c.height = 0;
                done = n;
                var t = (r.data.text || '').replace(/\f/g, '\n').trim();
                collected.push(t);
                if (r.data && typeof r.data.confidence === 'number') { confSum += r.data.confidence; confCount++; }
                var now = Date.now(), per = now - lastPage;
                lastPage = now;
                if (o.onPage) o.onPage(n, t, pdf.numPages, per);
                if (o.onProgress) o.onProgress(n / pdf.numPages);
              });
            });
          });
        })(n);
        return chain.then(function () { return collected; });
      });
    });

    run.then(function (out) {
      if (worker) { try { worker.terminate(); } catch (e) {} worker = null; }
      if (cancelled) { settle.rej(new Error(MSG_CANCEL)); return; }
      settle.res({ pages: out, partial: false, conf: confCount ? confSum / confCount : null });
    }, function (e) {
      if (worker) { try { worker.terminate(); } catch (x) {} worker = null; }
      if (cancelled) { settle.rej(new Error(MSG_CANCEL)); return; }
      settle.rej(e);
    });

    return {
      promise: p,
      cancel: function () {
        if (cancelled) return;
        stop();
        if (collected.length) settle.res({ pages: collected, partial: true, conf: confCount ? confSum / confCount : null });
        else settle.rej(new Error(MSG_CANCEL));
      }
    };
  }

  function ocrNote(r) {
    if (r.partial) return 'ocr-partial';
    if (r.conf !== null && r.conf !== undefined && r.conf < 50) return 'ocr-low';
    return '';
  }
  function ocrText(file, o) {
    var j = ocrJob(file, o);
    if (o && o.onJob) o.onJob(j);
    return j.promise.then(function (r) {
      var txt = r.pages.map(function (t) { return t.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(); }).filter(Boolean).join('\n\n');
      if (!txt) throw new Error(MSG_OCR_EMPTY);
      return { blob: textBlob('\uFEFF' + txt), name: base(file.name) + '.ocr.txt', note: ocrNote(r) };
    });
  }

  function ocrWord(file, o) {
    var j = ocrJob(file, o);
    if (o && o.onJob) o.onJob(j);
    return j.promise.then(function (r) {
      var paras = [];
      r.pages.forEach(function (t) {
        var lines = t.split('\n').map(function (l) { return l.replace(/\s+$/, ''); }).filter(function (l) { return l.trim(); });
        lines.forEach(function (l) {
          paras.push({ text: l, rtl: isRTLText(l) });
        });
        if (paras.length) paras[paras.length - 1].pageEnd = true;
      });
      if (!paras.length) throw new Error(MSG_OCR_EMPTY);
      return buildDocx(paras).then(function (b) { return { blob: b, name: base(file.name) + '.ocr.docx', note: ocrNote(r) }; });
    });
  }


  /* ---------- PDF tools: images to PDF, merge, split, compress ---------- */
  var MSG_NOPAGES = 'لا توجد صفحات في الملف الناتج. احتفظ بصفحة واحدة على الأقل. / The output has no pages. Keep at least one page.';
  var MSG_BADRANGE = 'نطاق الصفحات غير صحيح. اكتب أرقام الصفحات بهذا الشكل: 1-3,5,8 (الملف فيه NUM صفحة). / Invalid page range. Write page numbers like 1-3,5,8 (the file has NUM pages).';

  function loadPdfLib() {
    return loadScript('vendor/pdf-lib.min.js').then(function () { return global.PDFLib; });
  }
  function pdfLibFail(e) {
    if (e && e.code) return e;
    if (e && /encrypt|password/i.test(String(e.message || ''))) return codedError(MSG_PW, 'PDF_LOCKED');
    return codedError(MSG_BADPDF, 'PDF_INVALID');
  }
  function loadPdfDoc(PDFLib, file) {
    return readBuf(file).then(function (ab) {
      return PDFLib.PDFDocument.load(ab, { ignoreEncryption: true });
    }).catch(pdfLibFail);
  }

  function imageToCanvas(file, maxDim) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        var longest = Math.max(img.naturalWidth, img.naturalHeight) || 1;
        var scale = Math.min(1, (maxDim || 2400) / longest);
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(img.naturalWidth * scale));
        c.height = Math.max(1, Math.round(img.naturalHeight * scale));
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        ctx.drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        res(c);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(codedError(MSG_BADIMAGE, 'IMAGE_INVALID')); };
      img.src = url;
    });
  }

  function imagesToPdf(files, o) {
    o = o || {};
    var q = (o.quality || 85) / 100, pages = [], chain = Promise.resolve();
    if (!files || !files.length) return Promise.reject(codedError(MSG_NOFILES, 'NO_FILES'));
    files.forEach(function (f, i) {
      chain = chain.then(function () {
        return imageToCanvas(f, o.maxDim || 2400).then(function (c) {
          return canvasBlob(c, 'image/jpeg', q).then(function (b) {
            return b.arrayBuffer().then(function (ab) {
              pages.push({ data: new Uint8Array(ab), w: c.width, h: c.height, pw: c.width * 0.75, ph: c.height * 0.75 });
              c.width = 0; c.height = 0;
              if (o.onProgress) o.onProgress((i + 1) / files.length);
            });
          });
        });
      });
    });
    return chain.then(function () {
      var blob = buildPdfFromJpegs(pages);
      return { blob: blob, name: (o.name || 'images') + '.pdf', pages: pages.length };
    });
  }

  function rasterPages(file, o) {
    o = o || {};
    var q = (o.quality || 85) / 100, maxDim = o.maxDim || 1600;
    return openPdf(file).then(function (pdf) {
      var nums = (o.pages && o.pages.length) ? o.pages : (function () {
        var a = []; for (var i = 1; i <= pdf.numPages; i++) a.push(i); return a;
      })();
      var pages = [], chain = Promise.resolve();
      nums.forEach(function (num, k) {
        chain = chain.then(function () {
          return pdf.getPage(num).then(function (page) {
            var v0 = page.getViewport({ scale: 1 });
            var longest = Math.max(v0.width, v0.height) || 1;
            var scale = Math.min(2, Math.max(0.5, maxDim / longest));
            var vp = page.getViewport({ scale: scale });
            var c = document.createElement('canvas');
            c.width = Math.max(1, Math.round(vp.width));
            c.height = Math.max(1, Math.round(vp.height));
            var ctx = c.getContext('2d');
            ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
            return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
              return canvasBlob(c, 'image/jpeg', q).then(function (b) {
                return b.arrayBuffer().then(function (ab) {
                  var pg = { data: new Uint8Array(ab), w: c.width, h: c.height, pw: v0.width, ph: v0.height };
                  c.width = 0; c.height = 0;
                  if (o.each) {
                    return o.each(pg).then(function () {
                      pg.data = null;
                      if (o.onProgress) o.onProgress((k + 1) / nums.length);
                    });
                  }
                  pages.push(pg);
                  if (o.onProgress) o.onProgress((k + 1) / nums.length);
                });
              });
            });
          });
        });
      });
      return chain.then(function () { return pages; });
    });
  }

  /* pdf-lib copies the bytes of an encrypted PDF without decrypting them, which
     gives blank pages, so encrypted files are redrawn page by page with pdf.js. */
  function mergePdfs(files, o) {
    o = o || {};
    if (!files || files.length < 2) return Promise.reject(codedError(MSG_NEED2, 'NEED_TWO'));
    var rasterized = false;
    return loadPdfLib().then(function (PDFLib) {
      return PDFLib.PDFDocument.create().then(function (out) {
        var chain = Promise.resolve();
        files.forEach(function (f, i) {
          chain = chain.then(function () {
            return loadPdfDoc(PDFLib, f).then(function (src) {
              if (!src.isEncrypted) {
                return out.copyPages(src, src.getPageIndices()).then(function (pages) {
                  pages.forEach(function (p) { out.addPage(p); });
                });
              }
              rasterized = true;
              return rasterPages(f, {
                quality: 85, maxDim: 1600,
                each: function (pg) {
                  return out.embedJpg(pg.data).then(function (img) {
                    out.addPage([pg.pw, pg.ph]).drawImage(img, { x: 0, y: 0, width: pg.pw, height: pg.ph });
                  });
                }
              });
            }).then(function () { if (o.onProgress) o.onProgress((i + 1) / files.length); });
          });
        });
        return chain.then(function () { return out.save(); }).then(function (bytes) {
          var r = { blob: new Blob([bytes], { type: 'application/pdf' }), name: (o.name || 'merged') + '.pdf', pages: out.getPageCount() };
          if (rasterized) r.note = 'enc-raster';
          return r;
        });
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }
  function badRange(max) { return codedError(MSG_BADRANGE.replace(/NUM/g, String(max)), 'BAD_RANGE'); }

  function parseRanges(str, max) {
    var out = [], parts = String(str || '').split(/[,،\s]+/).filter(Boolean);
    if (!parts.length) throw codedError(MSG_BADRANGE.replace('NUM', max), 'BAD_RANGE');
    parts.forEach(function (part) {
      var m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part);
      if (m) {
        var a = +m[1], b = +m[2];
        if (a > b) { var t = a; a = b; b = t; }
        if (a > max) throw badRange(max);
        if (b > max) b = max;
        for (var i = a; i <= b; i++) out.push(i);
      } else if (/^\d+$/.test(part)) {
        var v = +part;
        if (v < 1 || v > max) throw badRange(max);
        out.push(v);
      } else {
        throw badRange(max);
      }
    });
    if (!out.length) throw badRange(max);
    return out;
  }

  function splitPdf(file, o) {
    o = o || {};
    return loadPdfLib().then(function (PDFLib) {
      return loadPdfDoc(PDFLib, file).then(function (src) {
        var n = src.getPageCount();
        if (!n) throw codedError(MSG_BADPDF, 'PDF_INVALID');
        var idx = o.perPage ? (function () { var a = []; for (var p = 0; p < n; p++) a.push(p); return a; })()
          : parseRanges(o.ranges, n).map(function (x) { return x - 1; });

        if (src.isEncrypted && o.perPage) {
          var chain3 = Promise.resolve(), parts = [];
          return rasterPages(file, {
            quality: 85, maxDim: 1600, pages: idx.map(function (i) { return i + 1; }), onProgress: o.onProgress,
            each: function (pg) {
              return buildPdfFromJpegs([pg]).arrayBuffer().then(function (ab) {
                parts.push({ name: base(file.name) + '-' + (parts.length + 1) + '.pdf', data: new Uint8Array(ab) });
              });
            }
          }).then(function () {
            if (parts.length === 1) return { blob: new Blob([parts[0].data], { type: 'application/pdf' }), name: parts[0].name, pages: 1, note: 'enc-raster' };
            return zipFiles(parts).then(function (z) {
              return { blob: z, name: base(file.name) + '-pages.zip', note: 'zip-pages', pages: parts.length, enc: true };
            });
          });
        }

        if (src.isEncrypted) {
          return rasterPages(file, { quality: 85, maxDim: 1600, pages: idx.map(function (i) { return i + 1; }) }).then(function (rps) {
            var blob = buildPdfFromJpegs(rps);
            return { blob: blob, name: base(file.name) + '-split.pdf', pages: rps.length, note: 'enc-raster' };
          });
        }

        if (o.perPage) {
          var chain2 = Promise.resolve(), out = [];
          idx.forEach(function (p) {
            chain2 = chain2.then(function () {
              return PDFLib.PDFDocument.create().then(function (doc) {
                return doc.copyPages(src, [p]).then(function (pp) {
                  pp.forEach(function (x) { doc.addPage(x); });
                  return doc.save().then(function (bytes) {
                    out.push({ name: base(file.name) + '-' + (p + 1) + '.pdf', data: new Uint8Array(bytes) });
                    if (o.onProgress) o.onProgress(out.length / idx.length);
                  });
                });
              });
            });
          });
          return chain2.then(function () {
            if (out.length === 1) return { blob: new Blob([out[0].data], { type: 'application/pdf' }), name: out[0].name, pages: 1 };
            return zipFiles(out).then(function (z) {
              return { blob: z, name: base(file.name) + '-pages.zip', note: 'zip-pages', pages: out.length };
            });
          });
        }

        return PDFLib.PDFDocument.create().then(function (doc) {
          return doc.copyPages(src, idx).then(function (pp) {
            pp.forEach(function (x) { doc.addPage(x); });
            return doc.save();
          });
        }).then(function (bytes) {
          return { blob: new Blob([bytes], { type: 'application/pdf' }), name: base(file.name) + '-split.pdf', pages: idx.length };
        });
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  function organizePdf(file, o) {
    o = o || {};
    var items = o.items || [];
    if (!items.length) return Promise.reject(codedError(MSG_NOPAGES, 'NO_PAGES'));
    return loadPdfLib().then(function (PDFLib) {
      return loadPdfDoc(PDFLib, file).then(function (src) {
        var n = src.getPageCount();
        items.forEach(function (it) { if (!(it.src >= 1 && it.src <= n)) throw badRange(n); });
        if (src.isEncrypted) {
          return rasterPages(file, {
            quality: 85, maxDim: 1600, pages: items.map(function (i) { return i.src; }), onProgress: o.onProgress
          }).then(function (rps) {
            rps.forEach(function (pg, k) { pg.rot = items[k].rot || 0; });
            var blob = buildPdfFromJpegs(rps);
            return { blob: blob, name: base(file.name) + '-organized.pdf', pages: rps.length, note: 'enc-raster' };
          });
        }
        return PDFLib.PDFDocument.create().then(function (out) {
          var chain = Promise.resolve();
          items.forEach(function (it, k) {
            chain = chain.then(function () {
              return out.copyPages(src, [it.src - 1]).then(function (pp) {
                var pg = pp[0];
                var cur = (pg.getRotation() && pg.getRotation().angle) || 0;
                pg.setRotation(PDFLib.degrees(((cur + (it.rot || 0)) % 360 + 360) % 360));
                out.addPage(pg);
                if (o.onProgress) o.onProgress((k + 1) / items.length);
              });
            });
          });
          return chain.then(function () { return out.save(); }).then(function (bytes) {
            return { blob: new Blob([bytes], { type: 'application/pdf' }), name: base(file.name) + '-organized.pdf', pages: items.length };
          });
        });
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  function loadPdf(file) { return openPdf(file); }

  function compressPdf(file, o) {
    o = o || {};
    return rasterPages(file, { quality: o.quality || 70, maxDim: o.maxDim || 1600, onProgress: o.onProgress }).then(function (pages) {
      var blob = buildPdfFromJpegs(pages);
      return { blob: blob, name: base(file.name) + '-compressed.pdf', note: 'pdf-raster', before: file.size, after: blob.size, pages: pages.length };
    });
  }
  var R = {};
  function add(from, to, label, fn) { (R[from] = R[from] || []).push({ to: to, label: label, fn: fn }); }

  add('pdf', 'txt', 'TXT', pdfToText);
  add('pdf', 'docx', 'Word', pdfToWord);
  add('pdf', 'ocr-txt', 'TXT (OCR)', ocrText);
  add('pdf', 'ocr-docx', 'Word (OCR)', ocrWord);
  add('pdf', 'png', 'PNG', pdfToImages('png'));
  add('pdf', 'jpg', 'JPG', pdfToImages('jpg'));

  add('docx', 'pdf', 'PDF', docxToPdf);
  add('docx', 'txt', 'TXT', docxToText);
  add('docx', 'html', 'HTML', docxToHtml);

  ['xlsx', 'xls'].forEach(function (e) { add(e, 'csv', 'CSV', excelToCsv); add(e, 'json', 'JSON', excelToJson); });

  ['png', 'jpg', 'webp', 'bmp', 'svg'].forEach(function (from) {
    ['png', 'jpg', 'webp', 'bmp', 'svg'].forEach(function (to) {
      if (from === to && (from === 'svg' || from === 'bmp')) return;
      if (to === 'svg' && from === 'svg') return;
      add(from, to, to.toUpperCase(), imageTo(to));
    });
  });

  ['png', 'jpg', 'webp', 'bmp'].forEach(function (e) {
    add(e, 'ocr-txt', 'TXT (OCR)', ocrText);
    add(e, 'ocr-docx', 'Word (OCR)', ocrWord);
  });

  ['txt', 'md', 'html', 'json', 'csv'].forEach(function (from) {
    ['txt', 'md', 'html', 'json', 'csv'].forEach(function (to) {
      if (T[from + '>' + to]) add(from, to, to === 'md' ? 'Markdown' : to.toUpperCase(), textConv(from, to));
    });
  });

  var ALIASES = { jpeg: 'jpg', htm: 'html', markdown: 'md', text: 'txt' };
  function norm(e) { return ALIASES[e] || e; }

  global.FF = {
    registry: R,
    norm: norm,
    ext: ext,
    base: base,
    targetsFor: function (name) {
      var e = norm(ext(name));
      return (R[e] || []).map(function (t) { return { to: t.to, label: t.label, same: t.to === e }; });
    },
    convert: function (file, to, opts) {
      if (!file || !file.size) return Promise.reject(codedError(MSG_EMPTY, 'EMPTY_FILE'));
      var e = norm(ext(file.name));
      var list = R[e] || [];
      for (var i = 0; i < list.length; i++) if (list[i].to === to) return list[i].fn(file, opts || {});
      return Promise.reject(new Error('Unsupported: ' + e + ' > ' + to));
    },
    zipFiles: zipFiles,
    tools: { imagesToPdf: imagesToPdf, mergePdfs: mergePdfs, splitPdf: splitPdf, compressPdf: compressPdf, organizePdf: organizePdf, loadPdf: loadPdf },
    _internal: { checkExtractable: checkExtractable, pdfParagraphs: pdfParagraphs, parseCsv: parseCsv, ocrJob: ocrJob, buildDocx: buildDocx, parseRanges: parseRanges }
  };
})(window);
