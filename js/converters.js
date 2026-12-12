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
  /* The result name is the person's own name with a new extension, so it goes through the
     same sanitiser ZIP entries use: a name that cannot be saved is refused by the system at
     the exact moment they think the file arrived, and nothing on the page can explain it. */
  function base(name) { return safeName((name || 'file').replace(/\.[^.]+$/, ''), 'file'); }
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
    // pdf.js reverses the 3-letter lam-lam-ha ligature of the word Allah (shows as alef+ha+lam+lam)
    return AR.test(s) ? s.normalize('NFKC').replace(/\u0627\u0647\u0644\u0644/g, '\u0627\u0644\u0644\u0647') : s;
  }
  function codedError(msg, code) { var e = new Error(msg); e.code = code; return e; }
  /* Anything that came out of a document (Word, Markdown, HTML) is stripped of
     the parts that could run code or reach the network before it is put into the
     page or into a generated file. The documents are the user's, but a document
     that was forwarded to them is not necessarily benign. */
  var HTML_DROP = /^(script|style|iframe|frame|frameset|object|embed|applet|link|meta|base|form|input|button|textarea|select|svg|math)$/i;
  function sanitizeDom(root) {
    if (!root || !root.querySelectorAll) return root;
    Array.prototype.slice.call(root.querySelectorAll('*')).forEach(function (e) {
      if (HTML_DROP.test(e.tagName)) { if (e.parentNode) e.parentNode.removeChild(e); return; }
      Array.prototype.slice.call(e.attributes || []).forEach(function (a) {
        var n = a.name.toLowerCase(), v = String(a.value || '');
        if (/^on/.test(n)) { e.removeAttribute(a.name); return; }
        if ((n === 'href' || n === 'src' || n === 'action' || n === 'xlink:href') && /^\s*(javascript|vbscript|data:text\/html)/i.test(v)) {
          e.removeAttribute(a.name);
        }
        if (n === 'srcdoc') e.removeAttribute(a.name);
      });
    });
    return root;
  }
  function sanitizeHtmlStr(html) {
    try {
      var d = new DOMParser().parseFromString(String(html || ''), 'text/html');
      sanitizeDom(d);
      return d.body ? d.body.innerHTML : '';
    } catch (e) { return ''; }
  }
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
      files.forEach(function (f) {
        /* Entry names come from the user's file names and, for bookmarks, from
           the document's own text. Both are cleaned here so an entry can never
           carry a path ("../x") or a control character, and duplicates get a
           suffix instead of silently overwriting each other. */
        var n = safeName(f.name, 'file');
        if (o[n]) { var dot = n.lastIndexOf('.'); n = (dot > 0 ? n.slice(0, dot) + '-' + Object.keys(o).length : n + '-' + Object.keys(o).length) + (dot > 0 ? n.slice(dot) : ''); }
        o[n] = [f.data, { level: 0 }];
      });
      var z = fflate.zipSync(o);
      return blobOf(z, 'application/zip');
    });
  }
  function u8(s) { return new TextEncoder().encode(s); }

  /* ---------- PDF ---------- */
  /* pdf.js falls back to a main-thread worker and warns when the worker URL is
     not set, so it is set here as well as at load time: whichever path opens a
     document first, the worker is configured. */
  function pdfOpen(opts) {
    try { pdfjsLib.GlobalWorkerOptions.workerSrc = ROOT + 'vendor/pdf.worker.min.js'; } catch (e) {}
    return pdfjsLib.getDocument(opts);
  }
  function openPdf(file) {
    return libs.pdf().then(function () { return readBuf(file); }).then(function (buf) {
      return pdfOpen({ data: new Uint8Array(buf), isEvalSupported: false }).promise.catch(function (e) {
        if (e && (e.name === 'PasswordException' || /password/i.test(e.message || ''))) throw codedError(MSG_PW, 'PDF_LOCKED');
        if (e && /invalid pdf|missing pdf|unexpected end|no pdf header|invalid header|bad xref|not a pdf|invalid|corrupt/i.test((e.name || '') + ' ' + (e.message || ''))) throw codedError(MSG_BADPDF, 'PDF_INVALID');
        /* Anything else that stops the file opening is still a file we cannot read, and the
           library's own English sentence ("Page dictionary kid reference points to wrong type
           of object") tells the reader nothing, in the wrong language, inside a right-to-left
           box. It becomes the sentence the app already has for this. */
        throw codedError(MSG_BADPDF, 'PDF_INVALID');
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
  function pageLines(page, opt) {
    var fontP = (opt && opt.style && page.getOperatorList) ? page.getOperatorList().catch(function () {}) : Promise.resolve();
    return fontP.then(function () { return page.getTextContent(); }).then(function (tc) {
      var pw = (page.view && page.view[2] - page.view[0]) || 595;
      var fcache = {};
      function isBold(fn) {
        if (fn in fcache) return fcache[fn];
        var b = false;
        try {
          var f = page.commonObjs.has(fn) ? page.commonObjs.get(fn) : null;
          if (f) b = !!(f.bold || f.black || /bold|black|heavy|semibold|demi/i.test(String(f.name || '')));
          if (!b && tc.styles && tc.styles[fn] && /bold/i.test(tc.styles[fn].fontFamily || '')) b = true;
        } catch (e) {}
        return (fcache[fn] = b);
      }
      var items = tc.items.filter(function (i) { return i.str && i.str.trim().length; }).map(function (i) {
        return { s: i.str, x: i.transform[4], y: i.transform[5], w: i.width, h: Math.abs(i.transform[3]) || i.height || 10, dir: i.dir, b: isBold(i.fontName) };
      });
      var groups = (opt && opt.columns === false) ? [items] : splitColumns(items, pw);
      var out = [];
      groups.forEach(function (g, gi) {
        var segs = (g.length === 1 && g[0].rtl !== undefined && g[0].text !== undefined && g[0].items === undefined) ? [g] : ((opt && opt.tables === false) ? [g] : detectTables(g));
        segs.forEach(function (sg) {
          if (sg.table) { sg.table.blk = gi; sg.table.pw = pw; out.push(sg.table); return; }
          lineify(sg).forEach(function (l) { l.blk = gi; l.pw = pw; out.push(l); });
        });
      });
      return out;
    });
  }

  // Detect a two-column page. Returns item groups in reading order (each group is one block).
  function splitColumns(items, pw) {
    if (items.length < 16) return [items];
    var rtlPage = (function () {
      var a = 0, n = 0;
      items.forEach(function (i) { var c = (i.s.match(/[\u0600-\u06FF\u0750-\u077F\uFB50-\uFDFF\uFE70-\uFEFF]/g) || []).length; a += c; n += i.s.length; });
      return a > n * 0.35;
    })();
    var rowSet = {};
    items.forEach(function (i) { rowSet[Math.round(i.y / 2)] = 1; });
    var nRows = Object.keys(rowSet).length;
    var lo = pw * 0.3, hi = pw * 0.7, best = null, run = null;
    for (var x = lo; x <= hi; x += 2) {
      var crossRows = {}, cross = 0;
      for (var k = 0; k < items.length; k++) if (items[k].x < x && items[k].x + items[k].w > x) crossRows[Math.round(items[k].y / 2)] = 1;
      cross = Object.keys(crossRows).length;
      if (cross <= nRows * 0.12) { if (!run) run = { a: x, b: x, c: cross }; else { run.b = x; run.c = Math.min(run.c, cross); } }
      else if (run) { if (!best || run.b - run.a > best.b - best.a) best = run; run = null; }
    }
    if (run && (!best || run.b - run.a > best.b - best.a)) best = run;
    if (!best || best.b - best.a < 8) return [items];
    var gx = (best.a + best.b) / 2;
    var L = [], R = [], F = [];
    var rowsMap = {};
    items.forEach(function (i) { var k = Math.round(i.y / 2); (rowsMap[k] || (rowsMap[k] = [])).push(i); });
    var gW = 0;
    Object.keys(rowsMap).forEach(function (k) {
      var row = rowsMap[k], lm = -1e9, rm = 1e9, hasL = false, hasR = false;
      row.forEach(function (i) {
        if (i.x + i.w / 2 < gx) { hasL = true; lm = Math.max(lm, i.x + i.w); } else { hasR = true; rm = Math.min(rm, i.x); }
      });
      var cross = row.some(function (i) { return i.x < gx && i.x + i.w > gx; });
      var full = cross || (hasL && hasR && rm - lm < Math.max(12, pw * 0.03));
      row.forEach(function (i) { if (full) F.push(i); else if (i.x + i.w / 2 < gx) L.push(i); else R.push(i); });
    });
    if (L.length < 8 || R.length < 8) return [items];
    var lMax = Math.max.apply(null, L.map(function (i) { return i.x + i.w; })), rMin = Math.min.apply(null, R.map(function (i) { return i.x; }));
    if (rMin - lMax < Math.max(12, pw * 0.03)) return [items];
    function fill(side, edgeMin, edgeMax) {
      var ls = lineify(side.map(function (i) { return { s: i.s, x: i.x, y: i.y, w: i.w, h: i.h, dir: i.dir, b: i.b }; }));
      if (ls.length < 6) return false;
      var xs0 = Math.min.apply(null, side.map(function (i) { return i.x; })), xs1 = Math.max.apply(null, side.map(function (i) { return i.x + i.w; }));
      var ext = xs1 - xs0; if (ext < pw * 0.2) return false;
      var longN = ls.filter(function (l) { return l.w >= ext * 0.75; }).length;
      return longN / ls.length >= 0.35;
    }
    if (!fill(L) || !fill(R)) return [items];
    var fl = lineify(F).sort(function (a, b) { return b.y - a.y; });
    var groups = [];
    function zone(k) {
      var yTop = k === 0 ? 1e9 : fl[k - 1].y, yBot = k < fl.length ? fl[k].y : -1e9;
      var inz = function (i) { return i.y < yTop - 0.5 && i.y >= yBot - 0.5 && !(k < fl.length && Math.abs(i.y - yBot) < 0.5 && false); };
      var l = L.filter(inz), r = R.filter(inz);
      var pair = rtlPage ? [r, l] : [l, r];
      pair.forEach(function (g) { if (g.length) groups.push(g); });
    }
    for (var k2 = 0; k2 <= fl.length; k2++) {
      zone(k2);
      if (k2 < fl.length) groups.push({ __full: fl[k2] });
    }
    // full-width lines were already built: wrap them back as pre-built groups
    return groups.map(function (g) { return g.__full ? { prebuilt: g.__full } : g; }).map(function (g) { return g.prebuilt ? [g.prebuilt] : g; }).map(function (g, i) { return g; });
  }


  // Finds table-like runs: 3+ consecutive rows with the same number (2+) of cells in aligned columns.
  function detectTables(items) {
    if (items.length < 8) return [items];
    var byY = items.slice().sort(function (a, b) { return b.y - a.y; });
    var rows = [];
    byY.forEach(function (it) {
      var R = rows[rows.length - 1];
      if (R && Math.abs(R.y - it.y) <= Math.max(2, Math.min(R.h, it.h) * 0.45)) { R.items.push(it); R.h = Math.max(R.h, it.h); }
      else rows.push({ y: it.y, h: it.h, items: [it] });
    });
    rows.forEach(function (R) {
      R.items.sort(function (a, b) { return a.x - b.x; });
      var cells = [], cur = null;
      R.items.forEach(function (it) {
        var th = Math.max(10, R.h * 1.6);
        if (cur && it.x - cur.x1 <= th) { cur.items.push(it); cur.x1 = Math.max(cur.x1, it.x + it.w); }
        else { cur = { items: [it], x0: it.x, x1: it.x + it.w }; cells.push(cur); }
      });
      R.cells = cells;
    });
    function sameCols(A, B) {
      if (A.cells.length !== B.cells.length) return false;
      for (var i = 0; i < A.cells.length; i++) {
        var a = A.cells[i], b = B.cells[i];
        var ov = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
        if (ov <= 0 && Math.abs((a.x0 + a.x1) / 2 - (b.x0 + b.x1) / 2) > 14) return false;
      }
      return true;
    }
    var out = [], flowStart = 0, i = 0;
    function flow(a, b) {
      var its = [];
      for (var k = a; k < b; k++) its = its.concat(rows[k].items);
      if (its.length) out.push(its);
    }
    while (i < rows.length) {
      if (rows[i].cells.length >= 2) {
        var j = i + 1;
        while (j < rows.length && rows[j].cells.length === rows[i].cells.length && sameCols(rows[i], rows[j]) && rows[j - 1].y - rows[j].y < Math.max(rows[j].h, rows[j - 1].h) * 3.2) j++;
        if (j - i >= 3) {
          // extend with a header row above / a footer row below when its items fit the same column bands
          var ref = rows[i], nc = ref.cells.length;
          var bounds = [];
          for (var q = 0; q < nc - 1; q++) bounds.push((ref.cells[q].x1 + ref.cells[q + 1].x0) / 2);
          var tx0 = Math.min.apply(null, rows.slice(i, j).map(function (r) { return r.cells[0].x0; })), tx1 = Math.max.apply(null, rows.slice(i, j).map(function (r) { return r.cells[r.cells.length - 1].x1; }));
          var fit = function (row) {
            var rx0 = Math.min.apply(null, row.items.map(function (t) { return t.x; })), rx1 = Math.max.apply(null, row.items.map(function (t) { return t.x + t.w; }));
            if (rx0 < tx0 - 20 || rx1 > tx1 + 20) return null;
            if (row.cells.length === nc && sameCols(ref, row)) return row.cells;
            var cs = []; for (var z = 0; z < nc; z++) cs.push({ items: [], x0: 1e9, x1: -1e9 });
            row.items.forEach(function (it) {
              var c = it.x + it.w / 2, b = 0; while (b < bounds.length && c > bounds[b]) b++;
              cs[b].items.push(it); cs[b].x0 = Math.min(cs[b].x0, it.x); cs[b].x1 = Math.max(cs[b].x1, it.x + it.w);
            });
            return cs.every(function (c) { return c.items.length; }) ? cs : null;
          };
          if (i - 1 >= flowStart && rows[i - 1].y - rows[i].y < Math.max(rows[i].h, rows[i - 1].h) * 3.2) { var up = fit(rows[i - 1]); if (up && rows[i - 1].items.length >= nc) { rows[i - 1].cells = up; i = i - 1; } }
          if (j < rows.length && rows[j - 1].y - rows[j].y < Math.max(rows[j].h, rows[j - 1].h) * 3.2) { var dn = fit(rows[j]); if (dn && rows[j].items.length >= nc && rows[j].items.length <= nc * 3) { rows[j].cells = dn; j = j + 1; } }
          flow(flowStart, i);
          var trs = [], allText = '';
          for (var k = i; k < j; k++) {
            var cellsT = rows[k].cells.map(function (c) { var ls = lineify(c.items); return ls.map(function (l) { return l.text; }).join(' '); });
            var rtl = isRTLText(cellsT.join(' '));
            trs.push({ cells: cellsT, bold: rows[k].items.every(function (x) { return x.b; }) });
            allText += cellsT.join(' ');
          }
          var rtlT = isRTLText(allText);
          if (rtlT) trs.forEach(function (r) { r.cells.reverse(); });
          var x0 = Math.min.apply(null, rows.slice(i, j).map(function (r) { return r.cells[0].x0; }));
          var x1 = Math.max.apply(null, rows.slice(i, j).map(function (r) { return r.cells[r.cells.length - 1].x1; }));
          out.push({ table: { text: trs.map(function (r) { return r.cells.join('\t'); }).join('\n'), rtl: rtlT, y: rows[i].y, h: rows[i].h, w: x1 - x0, x0: x0, x1: x1, bold: false, rows: trs, ncols: rows[i].cells.length } });
          i = j; flowStart = j; continue;
        }
      }
      if (rows[i].cells.length >= 2 || (i + 1 < rows.length && rows[i + 1].cells.length >= 2 && rows[i].items.length >= 2)) {
        // looser pass: neighbouring cells may touch in some rows, so re-split every row by the widest row's column bands
        var k3 = i + 1;
        while (k3 < rows.length && rows[k3].cells.length >= 2 && rows[k3 - 1].y - rows[k3].y < Math.max(rows[k3].h, rows[k3 - 1].h) * 3.2) k3++;
        if (k3 - i >= 3) {
          var ref2 = rows[i];
          for (var q2 = i; q2 < k3; q2++) if (rows[q2].cells.length > ref2.cells.length) ref2 = rows[q2];
          var nc2 = ref2.cells.length, b2 = [];
          for (var q3 = 0; q3 < nc2 - 1; q3++) b2.push((ref2.cells[q3].x1 + ref2.cells[q3 + 1].x0) / 2);
          var t0 = ref2.cells[0].x0, t1 = ref2.cells[nc2 - 1].x1, okAll = true, fitted = [];
          for (var q4 = i; q4 < k3; q4++) {
            var R2 = rows[q4], cs2 = [];
            for (var z2 = 0; z2 < nc2; z2++) cs2.push({ items: [], x0: 1e9, x1: -1e9 });
            R2.items.forEach(function (it) {
              var c = it.x + it.w / 2, bb = 0; while (bb < b2.length && c > b2[bb]) bb++;
              cs2[bb].items.push(it);
            });
            var filled = cs2.filter(function (c) { return c.items.length; }).length;
            var rx0 = Math.min.apply(null, R2.items.map(function (t) { return t.x; })), rx1 = Math.max.apply(null, R2.items.map(function (t) { return t.x + t.w; }));
            if (filled < 2 || rx0 < t0 - 20 || rx1 > t1 + 20 || filled < nc2 - 1) { k3 = q4; break; }
            fitted.push(cs2);
          }
          if (fitted.length < 3) okAll = false;
          if (okAll) {
            flow(flowStart, i);
            var trs2 = [], all2 = '';
            fitted.forEach(function (cs, idx) {
              var cellsT = cs.map(function (c) { return c.items.length ? lineify(c.items).map(function (l) { return l.text; }).join(' ') : ''; });
              all2 += cellsT.join(' ');
              trs2.push({ cells: cellsT, bold: rows[i + idx].items.every(function (x) { return x.b; }) });
            });
            var rtl2 = isRTLText(all2);
            if (rtl2) trs2.forEach(function (r) { r.cells.reverse(); });
            out.push({ table: { text: trs2.map(function (r) { return r.cells.join('\t'); }).join('\n'), rtl: rtl2, y: rows[i].y, h: rows[i].h, w: t1 - t0, x0: t0, x1: t1, bold: false, rows: trs2, ncols: nc2 } });
            i = k3; flowStart = k3; continue;
          }
        }
      }
      i++;
    }
    flow(flowStart, rows.length);
    return out;
  }

  function lineify(items) {
    if (items.length === 1 && items[0] && items[0].text !== undefined && items[0].items === undefined && items[0].rtl !== undefined) return items;
    {
      items = items.slice().sort(function (a, b) { return b.y - a.y; });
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
        var bc = 0, tc2 = 0;
        L.items.forEach(function (i) { tc2 += i.s.length; if (i.b) bc += i.s.length; });
        out.push({ text: normAr(str.replace(/\s+$/, '')), rtl: rtl, y: L.y, h: L.h, w: maxX - minX, x0: minX, x1: maxX, bold: tc2 > 0 && bc / tc2 > 0.6 });
      });
      return out;
    }
  }

  function pdfParagraphs(file, onProgress, opt) {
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
        chain = chain.then(function () { return pdf.getPage(p); }).then(function (pg0) { return pageLines(pg0, opt); }).then(function (lines) {
          // group lines into paragraphs by vertical gap
          var paras = [], cur = null, prev = null;
          var maxW = Math.max.apply(null, [1].concat(lines.map(function (l) { return l.w; })));
          lines.forEach(function (l) {
            var gap = prev ? prev.y - l.y : 0;
            if (!cur || prev.blk !== l.blk || gap > Math.max(prev.h, l.h) * 1.35 || prev.w < maxW * 0.7) { cur = { lines: [l.text], rtl: l.rtl }; paras.push(cur); }
            else cur.lines.push(l.text);
            prev = l;
          });
          pages.push({ lines: lines, paras: paras });
          if (onProgress) onProgress(p / pdf.numPages);
        });
      })(p);
      return chain.then(function () { return { pages: pages, n: pdf.numPages }; });
    }).catch(function (e) {
      if (e && e.code) throw e;
      throw codedError(MSG_BADPDF, 'PDF_INVALID');
    });
  }

  var MSG_IMAGE = 'هذا الملف PDF صور ممسوحة ضوئيًا بلا طبقة نص، فلا يمكن تحويله إلى Word أو TXT مباشرة. اضغط زر OCR بالأسفل ليقرأ الموقع النص داخل المتصفح (عربي/إنجليزي)، أو استخدم Google Drive ثم Google Docs. / This PDF is scanned page images with no text layer, so it cannot be converted to Word or TXT directly. Use the OCR button below to read the text inside your browser (Arabic/English), or use Google Drive then Google Docs.';
  var MSG_STAMP = 'لا يوجد في هذا الملف نص يمكن تحويله: النص الموجود فيه ختم أو رابط يتكرر في كل صفحة، والملف في الغالب صور ممسوحة. اضغط زر OCR بالأسفل ليقرأ الموقع النص داخل المتصفح. / There is no text here to convert: the only text is a stamp or a link that repeats on every page, which usually means the pages are scanned images. Use the OCR button below to read it inside your browser.';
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
  /* Whitespace only: the digits stay. Stripping them made every line that differs only
     in its numbers - an invoice number, a page number, a date, an amount - normalise to
     the same key, so the repetition rule below threw all of them away and a page of real
     text looked like a page with no text at all. */
  function normLine(t) { return t.replace(/\s+/g, '').toLowerCase(); }
  /* Two questions, answered separately, because they are different questions.
     1. Does this page carry text at all? That is counted from every line, before the
        repetition and URL rules, and it is the only thing that may say "scanned".
     2. After a stamp or a link that repeats on every page is set aside, is there anything
        worth converting? If not, the file is not scanned - it just has nothing but the
        stamp - and saying "scanned" would be a guess about a file that does have text.
     Counting letters rather than characters was the other half of the bug: a page whose
     text is a column of numbers has a text layer and used to score zero. */
  function checkExtractable(r) {
    var n = r.pages.length, counts = {};
    if (global.FF_DEBUG) console.log('check', n);
    r.pages.forEach(function (pg) {
      var seen = {};
      pg.lines.forEach(function (l) { var k = normLine(l.text); if (k && !seen[k]) { seen[k] = 1; counts[k] = (counts[k] || 0) + 1; } });
    });
    var real = 0, bad = 0, total = 0, pageReal = [], pageAny = [];
    r.pages.forEach(function (pg) {
      var pr = 0, any = 0;
      pg.lines.forEach(function (l) {
        var chars = (l.text.match(/[A-Za-z0-9\u0660-\u0669\u06F0-\u06F9\u0600-\u06FF\u0750-\u077F]/g) || []).length;
        any += chars;
        var k = normLine(l.text);
        var repeated = n >= 2 && counts[k] >= Math.max(2, Math.ceil(n * 0.4));
        if (repeated || URLISH.test(l.text)) return;
        var junk = (l.text.match(/[\uE000-\uF8FF\uFFFD\u0000-\u0008\u000E-\u001F]/g) || []).length;
        real += chars; pr += chars; bad += junk; total += l.text.length;
      });
      pageReal.push(pr); pageAny.push(any);
    });
    if (total > 20 && bad / total > 0.25) throw codedError(MSG_FONT, 'PDF_FONT');
    var FLOOR = 6;
    if (n <= 2) {
      var any2 = pageAny.reduce(function (a, c) { return a + c; }, 0);
      if (any2 === 0) throw codedError(MSG_IMAGE, 'IMAGE_PDF');
      if (real === 0) throw codedError(MSG_STAMP, 'PDF_STAMP');
      return;
    }
    var empty = pageAny.filter(function (c) { return c < 2; }).length;
    if (empty / n >= 0.8) throw codedError(MSG_IMAGE, 'IMAGE_PDF');
    var blank = pageReal.filter(function (c) { return c < FLOOR; }).length;
    if (blank / n >= 0.8 && real < 20) throw codedError(MSG_STAMP, 'PDF_STAMP');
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


  /* ---- document structure for Word: paragraphs, headings, lists, alignment ---- */
  var BULLET_RE = /^(?:[\u2022\u25CF\u25AA\u25E6\u2023\u00B7\u25CB\u25A0\u25A1\u2043]\s*|[*\-\u2013\u2014]\s+)/;
  var NUM_RE = /^(?:(\d{1,3}|[\u0660-\u0669]{1,3}|[A-Za-z])[.)]|[.)](\d{1,3}|[\u0660-\u0669]{1,3}))(?:\s+|(?=[^\d\s.,]))/;
  function structureDoc(pages) {
    // body size = most common line height by character count
    var hist = {};
    pages.forEach(function (pg) { pg.lines.forEach(function (l) { var k = Math.round(l.h * 2) / 2; hist[k] = (hist[k] || 0) + l.text.length; }); });
    var body = 12, bestN = -1;
    Object.keys(hist).forEach(function (k) { if (hist[k] > bestN) { bestN = hist[k]; body = +k; } });
    var paras = [];
    var stats = { body: body, headings: 0, lists: 0, columns: 0 };
    pages.forEach(function (pg, pi) {
      var lines = pg.lines, i = 0, cur = null, prev = null;
      var blocks = {};
      lines.forEach(function (l) {
        if (l.rows) return;
        var b = blocks[l.blk] || (blocks[l.blk] = { x0: 1e9, x1: -1e9, n: 0 });
        b.x0 = Math.min(b.x0, l.x0); b.x1 = Math.max(b.x1, l.x1); b.n++;
      });
      Object.keys(blocks).forEach(function (k) {
        var xs0 = [], xs1 = [], rt = 0, n = 0;
        lines.forEach(function (l) { if (!l.rows && String(l.blk) === k && l.h < body * 1.2 && l.text.length > 25) { xs0.push(l.x0); xs1.push(l.x1); n++; if (l.rtl) rt++; } });
        var sd = function (a) { if (a.length < 2) return 0; var m = a.reduce(function (x, y) { return x + y; }, 0) / a.length; return Math.sqrt(a.reduce(function (x, y) { return x + (y - m) * (y - m); }, 0) / a.length); };
        var d0 = sd(xs0), d1 = sd(xs1);
        blocks[k].right = n && Math.abs(d0 - d1) < 1.5 ? rt * 2 > n : d1 < d0;
      });
      if (Object.keys(blocks).length > 1) stats.columns++;
      var pageW = (lines[0] && lines[0].pw) || 595;
      var gaps = [];
      for (var gi = 1; gi < lines.length; gi++) {
        if (lines[gi].rows || lines[gi - 1].rows) continue;
        var gg = lines[gi - 1].y - lines[gi].y;
        if (lines[gi - 1].blk === lines[gi].blk && gg > 0 && Math.abs(lines[gi].h - lines[gi - 1].h) < 1) gaps.push(gg);
      }
      gaps.sort(function (a, b) { return a - b; });
      var pitch = gaps.length ? gaps[Math.floor(gaps.length * 0.4)] : body * 1.3;
      lines.forEach(function (l) {
        if (l.rows) { cur = null; prev = null; paras.push({ kind: 'table', rows: l.rows, rtl: l.rtl, ncols: l.ncols, text: l.text, lines: [], page: pi }); return; }
        var B = blocks[l.blk];
        var bw = Math.max(1, B.x1 - B.x0);
        var kind = 'p';
        var big = l.h >= body * 1.15 || (l.h >= body * 1.05 && l.bold);
        var shortLine = l.text.length <= 110;
        if (big && shortLine) kind = l.h >= body * 1.6 ? 'h1' : l.h >= body * 1.3 ? 'h2' : 'h3';
        else if (l.bold && shortLine && l.text.length <= 70 && !/[.:\u061B\u060C,;]$/.test(l.text) && B.n > 1) kind = 'h3';
        var listType = null;
        if (kind === 'p') {
          if (BULLET_RE.test(l.text)) listType = 'bullet';
          else if (NUM_RE.test(l.text)) listType = 'num';
        }
        var gap = prev ? prev.y - l.y : 0;
        var lead = prev ? Math.max(prev.h, l.h) : l.h;
        var newPara = !cur || !prev || prev.blk !== l.blk || prev.rtl !== l.rtl || kind !== cur.kind || kind !== 'p' || !!listType ||
          gap > Math.max(pitch * 1.3, lead * 1.2) || gap < -2 ||
          Math.abs(l.h - prev.h) > body * 0.15 || (l.bold !== prev.bold && !cur.mixedOk);
        if (!newPara) {
          // previous line clearly ended a paragraph
          var avg = prev.w / Math.max(1, prev.text.length);
          var fw = (l.text.split(' ')[0] || '').length * avg;
          var room = B.right ? (prev.x0 - B.x0) : (B.x1 - prev.x1);
          var shortPrev = room > (fw + avg) * 1.25 + 2;
          var indent = B.right ? (B.x1 - l.x1) : (l.x0 - B.x0);
          var prevIndent = B.right ? (B.x1 - prev.x1) : (prev.x0 - B.x0);
          if (shortPrev || indent > prevIndent + lead * 0.9) newPara = true;
          else if (/[.!?\u061F\u06D4:]$/.test(prev.text) && indent > lead * 0.5 && indent > prevIndent + 2) newPara = true;
        }
        var leftSpace = l.x0 - B.x0, rightSpace = B.x1 - l.x1;
        var center = (l.w < bw * 0.85) && Math.abs(leftSpace - rightSpace) < bw * 0.06 && leftSpace > bw * 0.08;
        if (newPara) {
          cur = { kind: kind, rtl: l.rtl, size: l.h, bold: l.bold, list: listType, center: center, lines: [l.text], page: pi };
          if (listType) { cur.lines[0] = l.text.replace(listType === 'bullet' ? BULLET_RE : NUM_RE, ''); cur.marker = (l.text.match(listType === 'bullet' ? BULLET_RE : NUM_RE) || [''])[0].trim(); }
          paras.push(cur);
        } else cur.lines.push(l.text);
        var ind = B.right ? (B.x1 - l.x1) : (l.x0 - B.x0);
        if (cur.lines.length === 1 || cur.minInd === undefined) { cur.firstInd = ind; cur.minInd = ind; }
        else cur.minInd = Math.min(cur.minInd, ind);
        cur.lead = lead;
        prev = l;
      });
      if (paras.length) paras[paras.length - 1].pageEnd = pi < pages.length - 1;
    });
    paras.forEach(function (p) { if (p.kind !== 'table' && p.center && p.lines.length > 1) p.center = false; });
    // lists without a drawn marker: whole paragraph is indented (hanging or not), not just its first line
    paras.forEach(function (p) {
      if (p.kind === 'p' && !p.list && !p.center && p.minInd >= p.lead * 1.2 && p.firstInd <= p.minInd + p.lead * 0.5) { p.list = 'bullet'; p.noMarker = true; }
    });
    // join lines into text
    paras.forEach(function (p) {
      if (p.kind === 'table') return;
      var t = '';
      p.lines.forEach(function (ln, k) {
        if (!k) { t = ln; return; }
        if (!p.rtl && /[a-z]-$/.test(t) && /^[a-z]/.test(ln)) t = t.slice(0, -1) + ln;
        else t += ' ' + ln;
      });
      p.text = t.replace(/\s{2,}/g, ' ').trim();
      if (p.kind === 'table') { stats.tables = (stats.tables || 0) + 1; return; }
      if (p.kind !== 'p') stats.headings++;
      if (p.list) stats.lists++;
    });
    paras = paras.filter(function (p) { return p.text || p.kind === 'table'; });
    return { paras: paras, stats: stats };
  }

  function docxTable(p, ctx) {
    var n = p.ncols, w = Math.floor(9638 / n);
    var tp = '<w:tblPr><w:tblW w:w="5000" w:type="pct"/>' + (p.rtl ? '<w:bidiVisual/>' : '') + '<w:tblBorders>' +
      ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(function (b) { return '<w:' + b + ' w:val="single" w:sz="4" w:space="0" w:color="999999"/>'; }).join('') +
      '</w:tblBorders><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="80" w:type="dxa"/><w:right w:w="80" w:type="dxa"/></w:tblCellMar></w:tblPr>';
    var grid = '<w:tblGrid>' + new Array(n + 1).join('<w:gridCol w:w="' + w + '"/>') + '</w:tblGrid>';
    var trs = p.rows.map(function (r, ri) {
      var tcs = r.cells.map(function (c) {
        var cp = { text: c, rtl: isRTLText(c) || (!/[A-Za-z]/.test(c) && p.rtl && !/^[\d\s.,%+\-]+$/.test(c)), bold: ri === 0 && r.bold };
        if (/^[\d\s.,%+\-\u066A\u066B\u0660-\u0669]+$/.test(c)) cp.rtl = false;
        return '<w:tc><w:tcPr><w:tcW w:w="' + w + '" w:type="dxa"/></w:tcPr>' + docxParagraph(cp, ctx) + '</w:tc>';
      }).join('');
      return '<w:tr>' + (ri === 0 ? '<w:trPr><w:tblHeader/></w:trPr>' : '') + tcs + '</w:tr>';
    }).join('');
    return '<w:tbl>' + tp + grid + trs + '</w:tbl><w:p><w:pPr><w:spacing w:after="120"/></w:pPr></w:p>';
  }
  function docxParagraph(p, ctx) {
    if (typeof p === 'string') p = { text: p };
    var rtl = !!p.rtl, text = p.text || '';
    var head = p.kind && p.kind !== 'p';
    var rpr = (rtl ? '<w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' : '<w:rFonts w:ascii="Calibri" w:hAnsi="Calibri"/>') +
      ((p.bold && !head) ? '<w:b/><w:bCs/>' : '') + (rtl ? '<w:rtl/><w:lang w:bidi="ar-SA"/>' : '');
    if (!head) { var sz = (ctx && ctx.sz) || 24; rpr += '<w:sz w:val="' + sz + '"/><w:szCs w:val="' + sz + '"/>'; }
    var run = '<w:r><w:rPr>' + rpr + '</w:rPr>';
    var parts = text.split('\n');
    var inner = parts.map(function (t, i) { return (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + escXml(t) + '</w:t>'; }).join('');
    var ppr = '';
    if (head) ppr += '<w:pStyle w:val="Heading' + p.kind.charAt(1) + '"/>';
    if (p.list && p.numId) ppr += '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="' + p.numId + '"/></w:numPr>';
    if (rtl) ppr += '<w:bidi/>';
    if (p.center) ppr += '<w:jc w:val="center"/>';
    else if (rtl) ppr += '<w:jc w:val="left"/>';
    if (!head) ppr += '<w:spacing w:after="' + (p.list ? 60 : 160) + '"/>';
    return '<w:p><w:pPr>' + ppr + '</w:pPr>' + run + inner + '</w:r></w:p>';
  }
  function buildDocx(paras, opt) {
    opt = opt || {};
    var sz = Math.max(18, Math.min(28, Math.round((opt.body || 12) * 2)));
    var numCount = 2, lastNum = false, anyList = false, curNum = 0;
    paras.forEach(function (p) {
      if (p.list === 'bullet') { p.numId = 1; anyList = true; lastNum = false; }
      else if (p.list === 'num') { if (!lastNum) { curNum = ++numCount; } p.numId = curNum; lastNum = true; anyList = true; }
      else lastNum = false;
    });
    var NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    var body = '';
    paras.forEach(function (p, i) {
      body += p.kind === 'table' ? docxTable(p, { sz: sz }) : docxParagraph(p, { sz: sz });
      if (p.pageEnd && i < paras.length - 1) body += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    });
    var XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
    var doc = XML + '<w:document ' + NS + '><w:body>' + body + '<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="708" w:footer="708" w:gutter="0"/></w:sectPr></w:body></w:document>';
    var styles = XML + '<w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:eastAsia="Calibri" w:cs="Arial"/><w:sz w:val="' + sz + '"/><w:szCs w:val="' + sz + '"/><w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>' + [1, 2, 3].map(function (n) { var k = [1.8, 1.5, 1.25][n - 1]; var hs = Math.round(sz * k); return '<w:style w:type="paragraph" w:styleId="Heading' + n + '"><w:name w:val="heading ' + n + '"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:qFormat/><w:pPr><w:keepNext/><w:keepLines/><w:spacing w:before="' + (n === 1 ? 360 : 240) + '" w:after="120"/><w:outlineLvl w:val="' + (n - 1) + '"/></w:pPr><w:rPr><w:b/><w:bCs/><w:sz w:val="' + hs + '"/><w:szCs w:val="' + hs + '"/></w:rPr></w:style>'; }).join('') + '</w:styles>';
    var settings = XML + '<w:settings ' + NS + '><w:zoom w:percent="100"/><w:defaultTabStop w:val="720"/><w:characterSpacingControl w:val="doNotCompress"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/><w:compatSetting w:name="overrideTableStyleFontSizeAndJustification" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/><w:compatSetting w:name="enableOpenTypeFeatures" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/><w:compatSetting w:name="doNotFlipMirrorIndents" w:uri="http://schemas.microsoft.com/office/word" w:val="1"/></w:compat></w:settings>';
    var ct = XML + '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/word/numbering.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.numbering+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/><Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/></Types>';
    var rels = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/></Relationships>';
    var docRels = XML + '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/><Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/></Relationships>';
    var numbering = XML + '<w:numbering ' + NS + '><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="\u2022"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/></w:rPr></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="singleLevel"/><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="720" w:hanging="360"/></w:pPr></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
      (function () { var o = ''; for (var n = 3; n <= numCount; n++) o += '<w:num w:numId="' + n + '"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num>'; return o; })() + '</w:numbering>';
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
        'word/numbering.xml': u8(numbering),
        'docProps/core.xml': u8(core),
        'docProps/app.xml': u8(app)
      });
      return blobOf(z, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
    });
  }

  function pdfToWord(file, o) {
    return pdfParagraphs(file, o.onProgress, { style: true }).then(function (r) {
      checkExtractable(r);
      var st = structureDoc(r.pages);
      if (!st.paras.length) throw new Error('لا يوجد نص قابل للاستخراج (ربما PDF ممسوح ضوئيًا) / No extractable text (maybe a scanned PDF)');
      return buildDocx(st.paras, { body: st.stats.body }).then(function (b) { return { blob: b, name: base(file.name) + '.docx', stats: st.stats }; });
    });
  }

  /* ---------- PDF to Excel ---------- */
  function normDigits(s) {
    return s.replace(/[\u0660-\u0669]/g, function (c) { return String(c.charCodeAt(0) - 0x660); })
      .replace(/[\u06F0-\u06F9]/g, function (c) { return String(c.charCodeAt(0) - 0x6F0); })
      .replace(/\u066B/g, '.').replace(/\u066C/g, ',').replace(/[\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, '');
  }
  // Returns {n, pct} for a plain number, else null. Leading zeros, long digit strings and unit text stay text.
  function parseNum(raw) {
    var s = normDigits(raw).trim();
    if (!s) return null;
    var pct = false, neg = false;
    for (var k = 0; k < 2; k++) {
      if (/%$/.test(s)) { pct = true; s = s.slice(0, -1).trim(); }
      else if (/-$/.test(s)) { neg = true; s = s.slice(0, -1).trim(); }
    }
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1).trim(); }
    if (/^-/.test(s)) { neg = true; s = s.slice(1).trim(); }
    else if (/^\+/.test(s)) s = s.slice(1).trim();
    if (!(/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s) || /^\d+(\.\d+)?$/.test(s))) return null;
    var digits = s.replace(/[^\d]/g, '');
    if (/^0\d/.test(s) || digits.length > 15) return null;
    var n = parseFloat(s.replace(/,/g, ''));
    if (!isFinite(n)) return null;
    if (neg) n = -n;
    if (pct) n = n / 100;
    return { n: n, pct: pct, dec: (s.split('.')[1] || '').length, thousands: /,/.test(s) };
  }
  function parseDateParts(raw) {
    var s = normDigits(raw).trim(), m;
    if ((m = /^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/.exec(s))) return { y: +m[1], a: +m[2], b: +m[3], iso: true };
    if ((m = /^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})$/.exec(s))) return { y: +m[3], a: +m[1], b: +m[2], iso: false };
    return null;
  }
  function mkDate(y, mo, d) {
    if (mo < 1 || mo > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return null;
    var dt = new Date(y, mo - 1, d); // local midnight: the spreadsheet writer shifts by the time zone, so this stores exactly the date
    return dt.getMonth() === mo - 1 && dt.getDate() === d ? dt : null;
  }
  // Turn text cells into numbers / dates where that is clearly right. Row 0 is the header and stays text.
  function typeTable(rows) {
    var nc = Math.max.apply(null, rows.map(function (r) { return r.length; }));
    var aoa = rows.map(function (r) { var o = []; for (var c = 0; c < nc; c++) o.push(r[c] === undefined ? '' : r[c]); return o; });
    var out = aoa.map(function (r) { return r.map(function (v) { return { v: v, t: 's' }; }); });
    var nNum = 0, nDate = 0;
    for (var c = 0; c < nc; c++) {
      // dates: decide the day/month order for the whole column
      var dp = [], anyA = false, anyB = false;
      for (var r = 1; r < aoa.length; r++) { var p = parseDateParts(aoa[r][c]); dp[r] = p; if (p && !p.iso) { if (p.a > 12) anyA = true; if (p.b > 12) anyB = true; } }
      var order = anyA && !anyB ? 'dmy' : (anyB && !anyA ? 'mdy' : null);
      for (r = 1; r < aoa.length; r++) {
        var cell = out[r][c], txt = aoa[r][c];
        if (!txt) continue;
        var p2 = dp[r], d = null;
        if (p2) d = p2.iso ? mkDate(p2.y, p2.a, p2.b) : (order === 'dmy' ? mkDate(p2.y, p2.b, p2.a) : order === 'mdy' ? mkDate(p2.y, p2.a, p2.b) : null);
        if (d) { cell.v = Math.round((Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) - Date.UTC(1899, 11, 30)) / 86400000); cell.t = 'n'; cell.z = 'yyyy-mm-dd'; nDate++; continue; } // serial day number with a date format, readable by every Excel version
        if (p2) continue; // an ambiguous date stays as written
        var num = parseNum(txt);
        if (num) {
          cell.v = num.n; cell.t = 'n'; nNum++;
          cell.z = num.pct ? (num.dec ? '0.' + new Array(num.dec + 1).join('0') + '%' : '0%') : (num.thousands ? (num.dec ? '#,##0.' + new Array(num.dec + 1).join('0') : '#,##0') : (num.dec ? '0.' + new Array(num.dec + 1).join('0') : '0'));
        }
      }
    }
    return { cells: out, nc: nc, nNum: nNum, nDate: nDate };
  }

  var MSG_NOTABLE = 'لم يتم العثور على أي جدول في هذا الملف، لذلك لم يُنشأ ملف Excel. الجداول تُكتشف فقط عندما تكون الأعمدة واضحة ومتباعدة. / No table was found in this PDF, so no Excel file was created. Tables are only detected when the columns are clearly spaced.';

  function pdfToExcel(file, o) {
    return pdfParagraphs(file, o.onProgress, { columns: false }).then(function (r) {
      checkExtractable(r);
      return libs.xlsx().then(function () { return libs.zip(); }).then(function () {
        var wb = XLSX.utils.book_new(), tables = [], noTable = [], sheets = [];
        r.pages.forEach(function (pg, pi) {
          var ts = pg.lines.filter(function (l) { return l.rows; });
          if (!ts.length) { noTable.push(pi + 1); return; }
          // reading order: top of the page first
          ts.sort(function (a, b) { return b.y - a.y; });
          ts.forEach(function (t, ti) {
            var rows = t.rows.map(function (x) { return x.cells; });
            var typed = typeTable(rows);
            var ws = {}, maxLen = [];
            typed.cells.forEach(function (row, ri) {
              row.forEach(function (cell, ci) {
                if (cell.v === '' ) return;
                var ref = XLSX.utils.encode_cell({ r: ri, c: ci });
                var o2 = { t: cell.t, v: cell.v };
                if (cell.t === 'd') o2.t = 'd';
                if (cell.z) o2.z = cell.z;
                ws[ref] = o2;
                var len = cell.t === 's' ? String(cell.v).length : 12;
                maxLen[ci] = Math.max(maxLen[ci] || 0, len);
              });
            });
            ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: typed.cells.length - 1, c: typed.nc - 1 } });
            ws['!cols'] = maxLen.map(function (l) { return { wch: Math.min(60, Math.max(8, (l || 8) + 3)) }; });
            var name = 'Page ' + (pi + 1) + ' - Table ' + (ti + 1);
            XLSX.utils.book_append_sheet(wb, ws, name);
            sheets.push({ name: name, rtl: !!t.rtl });
            tables.push({ page: pi + 1, rows: typed.cells.length, cols: typed.nc, numbers: typed.nNum, dates: typed.nDate, rtl: !!t.rtl });
          });
        });
        if (!tables.length) throw codedError(MSG_NOTABLE, 'NO_TABLE');
        var buf = XLSX.write(wb, { bookType: 'xlsx', type: 'array', cellDates: true });
        // right-to-left sheets: set the sheet view flag so column A sits on the right, as in the source
        var files = fflate.unzipSync(new Uint8Array(buf)), changed = false;
        sheets.forEach(function (s, i) {
          if (!s.rtl) return;
          var key = 'xl/worksheets/sheet' + (i + 1) + '.xml';
          if (!files[key]) return;
          var xml = fflate.strFromU8(files[key]);
          if (/<sheetViews>/.test(xml)) xml = xml.replace(/<sheetView /, '<sheetView rightToLeft="1" ');
          else if (/<dimension [^>]*\/>/.test(xml)) xml = xml.replace(/(<dimension [^>]*\/>)/, '$1<sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews>');
          else xml = xml.replace(/(<worksheet[^>]*>)/, '$1<sheetViews><sheetView rightToLeft="1" workbookViewId="0"/></sheetViews>');
          // sheetViews must come before sheetData and after sheetPr/dimension
          files[key] = fflate.strToU8(xml); changed = true;
        });
        var out = changed ? fflate.zipSync(files) : new Uint8Array(buf);
        var res = { blob: blobOf(out, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), name: base(file.name) + '.xlsx', stats: { tables: tables, pagesWithoutTable: noTable, pages: r.n } };
        if (noTable.length) res.noteText = 'لم يتم العثور على جدول في الصفحات: ' + noTable.join('، ') + '. / No table found on pages: ' + noTable.join(', ') + '.';
        return res;
      });
    });
  }

  /* ---------- Excel / CSV to PDF ---------- */
  var MSG_NOSHEETDATA = 'لا توجد بيانات في هذا الملف، فلا شيء لتحويله إلى PDF. / There is no data in this file, so there is nothing to turn into a PDF.';
  var MSG_TOOBIG = 'الجدول كبير جدًا (أكثر من 400 صفحة) ولا يمكن تحويله بأمان داخل المتصفح. قسّمه إلى ملفات أصغر وأعد المحاولة. / This table is too large (over 400 pages) to convert safely in the browser. Split it into smaller files and try again.';
  function sheetRows(ws, isCsv) {
    var rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: true, dateNF: 'yyyy-mm-dd' });
    var nc = 0, last = -1;
    rows.forEach(function (r, i) {
      for (var c = r.length - 1; c >= 0; c--) if (String(r[c]).trim() !== '') { nc = Math.max(nc, c + 1); last = i; break; }
    });
    rows = rows.slice(0, last + 1).map(function (r) { var o = []; for (var c = 0; c < nc; c++) o.push(r[c] === undefined || r[c] === null ? '' : String(r[c]).replace(/\r/g, '')); return o; });
    // drop empty rows and empty columns in the middle: they only waste space
    rows = rows.filter(function (r) { return r.some(function (v) { return v.trim() !== ''; }); });
    var keep = [];
    for (var c = 0; c < nc; c++) if (rows.some(function (r) { return r[c].trim() !== ''; })) keep.push(c);
    return rows.map(function (r) { return keep.map(function (c) { return r[c]; }); });
  }
  var NUMLIKE = /^[\s(+-]*[$€£]?\s*[\d\u0660-\u0669][\d\u0660-\u0669,.\u066B\u066C\s]*%?\s*[)]?\s*(EGP|USD|SAR|AED|ج\.م|ر\.س|د\.إ)?$/;
  var FONT_STACK = 'Tajawal, Tahoma, "Noto Naskh Arabic", Arial, sans-serif';
  function layoutSheet(ctx, rows, rtl, orient, fs) {
    var pw = orient === 'L' ? 1123 : 794, ph = orient === 'L' ? 794 : 1123;
    var M = 36, cw = pw - 2 * M, padX = Math.max(3, fs * 0.45), padY = Math.max(2.5, fs * 0.38), lh = Math.round(fs * 1.45);
    var nc = rows[0].length;
    function mw(t, bold) { ctx.font = (bold ? '700 ' : '400 ') + fs + 'px ' + FONT_STACK; return ctx.measureText(t).width; }
    var nat = [], minW = [];
    for (var c = 0; c < nc; c++) {
      var n = 0, m = 0;
      rows.forEach(function (r, ri) {
        var t = r[c], b = ri === 0;
        t.split('\n').forEach(function (line) { n = Math.max(n, mw(line, b)); });
        t.split(/\s+/).forEach(function (w) { m = Math.max(m, mw(w, b)); });
      });
      nat.push(n + 2 * padX); minW.push(Math.min(n, m) + 2 * padX);
    }
    var sumMin = minW.reduce(function (a, b) { return a + b; }, 0);
    if (sumMin > cw) return null;
    var sumNat = nat.reduce(function (a, b) { return a + b; }, 0), widths;
    if (sumNat <= cw) widths = nat.slice();
    else {
      // start from the minimum widths and share the free space in proportion to how much each column wants
      // water-filling: short columns keep their natural width, the free space goes to the long-text columns
      widths = minW.slice();
      var free = cw - sumMin, open = [];
      for (var q = 0; q < nc; q++) if (nat[q] > widths[q] + 0.5) open.push(q);
      while (open.length && free > 0.5) {
        var share = free / open.length, still = [];
        open.forEach(function (q) {
          var need = nat[q] - widths[q];
          if (need <= share) { widths[q] += need; free -= need; } else still.push(q);
        });
        if (still.length === open.length) { still.forEach(function (q) { widths[q] += share; }); free = 0; break; }
        open = still;
      }
    }
    var tot = widths.reduce(function (a, b) { return a + b; }, 0);
    // a narrow table is centred in the page width, not stretched
    function wrapCell(t, w, bold) {
      var out = [];
      t.split('\n').forEach(function (para) {
        var words = para.split(/\s+/).filter(Boolean), cur = '';
        if (!words.length) { out.push(''); return; }
        words.forEach(function (wd) {
          var test = cur ? cur + ' ' + wd : wd;
          if (cur && mw(test, bold) > w - 2 * padX) { out.push(cur); cur = wd; } else cur = test;
        });
        out.push(cur);
      });
      return out;
    }
    var laid = rows.map(function (r, ri) {
      var cells = r.map(function (t, c) { return wrapCell(t, widths[c], ri === 0); });
      var lines = Math.max.apply(null, cells.map(function (x) { return x.length; }));
      return { cells: cells, h: lines * lh + 2 * padY };
    });
    return { pw: pw, ph: ph, M: M, widths: widths, tot: tot, laid: laid, fs: fs, padX: padX, padY: padY, lh: lh, rtl: rtl };
  }
  function pickLayout(ctx, rows, rtl) {
    var tries = [['P', 12], ['P', 11], ['P', 10], ['L', 11], ['L', 10], ['P', 9], ['L', 9], ['L', 8], ['P', 8], ['L', 7], ['L', 6.5], ['L', 6]];
    for (var i = 0; i < tries.length; i++) { var L = layoutSheet(ctx, rows, rtl, tries[i][0], tries[i][1]); if (L) return L; }
    return null;
  }
  function paginate(L, hasTitle) {
    var top = L.M + (hasTitle ? 34 : 0), bottom = L.ph - L.M - 18, pages = [], cur = null, y;
    var head = L.laid[0];
    function newPage(first) { cur = { rows: [], title: first && hasTitle }; pages.push(cur); y = first && hasTitle ? top : L.M; if (!first || !hasTitle) y = L.M + 0; if (L.laid.length) { cur.rows.push({ i: 0, y: y }); y += head.h; } }
    newPage(true);
    for (var r = 1; r < L.laid.length; r++) {
      var h = L.laid[r].h;
      if (y + h > bottom && cur.rows.length > 1) newPage(false);
      cur.rows.push({ i: r, y: y }); y += h;
    }
    return pages;
  }
  function drawPage(L, pg, pi, total, title, scale) {
    var c = document.createElement('canvas');
    c.width = Math.round(L.pw * scale); c.height = Math.round(L.ph * scale);
    var ctx = c.getContext('2d');
    ctx.scale(scale, scale);
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, L.pw, L.ph);
    var x0 = (L.pw - L.tot) / 2, rtl = L.rtl, nc = L.widths.length;
    var yOff = pg.title ? 34 : 0;
    if (pg.title) {
      ctx.fillStyle = '#14162b'; ctx.font = '700 ' + Math.round(L.fs * 1.5) + 'px ' + FONT_STACK;
      ctx.direction = isRTLText(title) ? 'rtl' : 'ltr'; ctx.textAlign = isRTLText(title) ? 'right' : 'left'; ctx.textBaseline = 'alphabetic';
      ctx.fillText(title, isRTLText(title) ? L.pw - L.M : L.M, L.M + Math.round(L.fs * 1.4));
    }
    // column x positions: in an RTL table the first column is at the right
    var xs = [], acc = 0;
    for (var k = 0; k < nc; k++) { xs.push(acc); acc += L.widths[k]; }
    function colX(k) { return rtl ? x0 + L.tot - xs[k] - L.widths[k] : x0 + xs[k]; }
    pg.rows.forEach(function (pr, idx) {
      var row = L.laid[pr.i], isHead = pr.i === 0, y = pr.y + (pg.title ? 0 : 0);
      ctx.fillStyle = isHead ? '#e8eaf6' : (pr.i % 2 === 0 ? '#f6f7fb' : '#ffffff');
      ctx.fillRect(x0, y, L.tot, row.h);
      ctx.strokeStyle = '#c9cde0'; ctx.lineWidth = 0.6;
      ctx.strokeRect(x0, y, L.tot, row.h);
      for (var cc = 0; cc < nc; cc++) {
        var cx = colX(cc), w = L.widths[cc];
        if (cc > 0) { ctx.beginPath(); ctx.moveTo(cx, y); ctx.lineTo(cx, y + row.h); ctx.moveTo(cx + w, y); ctx.lineTo(cx + w, y + row.h); ctx.stroke(); }
        var lines = row.cells[cc], raw = lines.join(' ');
        var numeric = !isHead && NUMLIKE.test(raw.trim());
        var cellRtl = AR.test(raw) ? true : (numeric ? false : rtl && !/[A-Za-z]/.test(raw));
        ctx.fillStyle = isHead ? '#1c1f4a' : '#14162b';
        ctx.font = (isHead ? '700 ' : '400 ') + L.fs + 'px ' + FONT_STACK;
        ctx.textBaseline = 'alphabetic';
        lines.forEach(function (ln, li) {
          ctx.direction = cellRtl ? 'rtl' : 'ltr';
          var ty = y + L.padY + li * L.lh + L.fs * 1.1;
          // numbers sit at the right edge; text sits at the reading start of its own language
          if (numeric) { ctx.textAlign = 'right'; ctx.fillText(ln, cx + w - L.padX, ty); }
          else if (cellRtl) { ctx.textAlign = 'right'; ctx.fillText(ln, cx + w - L.padX, ty); }
          else { ctx.textAlign = 'left'; ctx.fillText(ln, cx + L.padX, ty); }
        });
      }
    });
    ctx.direction = 'ltr'; ctx.textAlign = 'center'; ctx.fillStyle = '#8a8fa8'; ctx.font = '400 10px ' + FONT_STACK;
    ctx.fillText(pi + ' / ' + total, L.pw / 2, L.ph - L.M / 2 + 4);
    return c;
  }
  function sheetToPdf(file, o) {
    var isCsv = ext(file.name) === 'csv';
    var load = isCsv
      ? libs.xlsx().then(function () { return readText(file); }).then(function (t) {
          if (!t.trim()) throw codedError(MSG_EMPTY_TEXT, 'EMPTY_TEXT');
          return XLSX.read(t.replace(/^\uFEFF/, ''), { type: 'string', raw: true });
        })
      : readWorkbook(file);
    var fonts = (document.fonts && document.fonts.load) ? Promise.all([document.fonts.load('400 12px Tajawal', 'ع A1'), document.fonts.load('700 12px Tajawal', 'ع A1')]).catch(function () {}) : Promise.resolve();
    return Promise.all([load, fonts]).then(function (res) {
      var wb = res[0], probe = document.createElement('canvas').getContext('2d'), sheets = [];
      wb.SheetNames.forEach(function (n) {
        var rows = sheetRows(wb.Sheets[n], isCsv);
        if (rows.length && rows[0].length) sheets.push({ name: n, rows: rows });
      });
      if (!sheets.length) throw codedError(MSG_NOSHEETDATA, 'EMPTY_TEXT');
      var plans = sheets.map(function (s) {
        var all = s.rows.map(function (r) { return r.join(' '); }).join(' ');
        var rtl = isRTLText(all);
        var L = pickLayout(probe, s.rows, rtl);
        if (!L) throw new Error('الجدول عريض جدًا (كثير الأعمدة) ولا يتسع في صفحة، قلّل الأعمدة وأعد المحاولة. / The table is too wide (too many columns) to fit on a page. Reduce the columns and try again.');
        var title = wb.SheetNames.length > 1 ? s.name : '';
        return { L: L, pages: paginate(L, !!title), title: title, name: s.name };
      });
      var total = plans.reduce(function (a, p) { return a + p.pages.length; }, 0);
      if (total > 400) throw codedError(MSG_TOOBIG, 'TOO_BIG');
      var out = [], chain = Promise.resolve(), done = 0, small = 0;
      plans.forEach(function (p) {
        if (p.L.fs < 8) small++;
        p.pages.forEach(function (pg, i) {
          chain = chain.then(function () {
            done++;
            var c = drawPage(p.L, pg, done, total, p.title, 2);
            return canvasBlob(c, 'image/jpeg', 0.9).then(function (b) { return b.arrayBuffer(); }).then(function (ab) {
              out.push({ w: c.width, h: c.height, data: new Uint8Array(ab), pw: p.L.pw * 0.75, ph: p.L.ph * 0.75 });
              c.width = c.height = 0;
              if (o.onProgress) o.onProgress(done / total);
            });
          });
        });
      });
      return chain.then(function () {
        var r = { blob: buildPdfFromJpegs(out), name: base(file.name) + '.pdf', note: 'pdf-raster', stats: { sheets: plans.map(function (p) { return { name: p.name, pages: p.pages.length, font: p.L.fs, landscape: p.L.pw > p.L.ph, rtl: p.L.rtl }; }), pages: total } };
        if (small) r.noteText = 'الجدول عريض فاستُخدم خط صغير (أقل من 8) ليتسع في الصفحة. / The table is wide, so a small font (under 8 pt) was used to fit it on the page.';
        return r;
      });
    });
  }

  /* ---------- Word to Markdown ---------- */
  function mdText(t) {
    return t.replace(/\u00A0/g, ' ').replace(/([\\`*_\[\]])/g, '\\$1').replace(/</g, '\\<');
  }
  function mdLineStart(l) {
    return l.replace(/^(\s*)(#{1,6}(?:\s|$)|[-+](?:\s|$)|\d+[.)](?:\s|$)|>)/, function (m, sp, tok) { return sp + '\\' + tok; });
  }
  function htmlToMdRich(html) {
    var d = htmlDoc(html), stats = { images: 0 };
    function inline(n, inCell) {
      if (n.nodeType === 3) return mdText(n.nodeValue.replace(/\s+/g, ' '));
      if (n.nodeType !== 1) return '';
      var tag = n.tagName;
      if (tag === 'IMG') { stats.images++; return '*[صورة محذوفة / image omitted]*'; }
      if (tag === 'BR') return inCell ? '<br>' : '  \n';
      var c = Array.prototype.map.call(n.childNodes, function (k) { return inline(k, inCell); }).join('');
      function wrap(mark) {
        var m = /^(\s*)([\s\S]*?)(\s*)$/.exec(c);
        return m[2] ? m[1] + mark + m[2] + mark + m[3] : c;
      }
      switch (tag) {
        case 'STRONG': case 'B': return wrap('**');
        case 'EM': case 'I': return wrap('*');
        case 'S': case 'DEL': case 'STRIKE': return wrap('~~');
        case 'CODE': return c.trim() ? '`' + n.textContent + '`' : c;
        case 'A': {
          var href = (n.getAttribute('href') || '').replace(/\s/g, '%20').replace(/\)/g, '%29').replace(/\(/g, '%28');
          return href && c.trim() ? '[' + c.trim() + '](' + href + ')' : c;
        }
        case 'SUP': return c.trim() ? '<sup>' + c + '</sup>' : c;
        case 'SUB': return c.trim() ? '<sub>' + c + '</sub>' : c;
        default: return c;
      }
    }
    function tidy(s) { return s.replace(/[ \t]+\n/g, function (m) { return m; }).replace(/^ +| +$/g, ''); }
    function listMd(n, depth) {
      var ordered = n.tagName === 'OL', i = 0, out = [], pad = new Array(depth * (ordered ? 3 : 2) + 1).join(' ');
      Array.prototype.forEach.call(n.children, function (li) {
        if (li.tagName !== 'LI') return;
        i++;
        var texts = [], subs = [];
        Array.prototype.forEach.call(li.childNodes, function (k) {
          if (k.nodeType === 1 && (k.tagName === 'UL' || k.tagName === 'OL')) subs.push(listMd(k, depth + 1));
          else texts.push(inline(k, false));
        });
        var line = texts.join('').replace(/\s*\n\s*/g, ' ').replace(/\s+/g, ' ').trim();
        out.push(pad + (ordered ? i + '. ' : '- ') + (line || ' ').replace(/^\s$/, ''));
        subs.forEach(function (sx) { out.push(sx); });
      });
      return out.join('\n');
    }
    function tableMd(t) {
      var rows = [];
      Array.prototype.forEach.call(t.querySelectorAll('tr'), function (tr) {
        var cells = [];
        Array.prototype.forEach.call(tr.children, function (td) {
          var parts = [];
          Array.prototype.forEach.call(td.childNodes, function (k) {
            var s = inline(k, true).replace(/\s+/g, ' ').trim();
            if (s) parts.push(s);
          });
          cells.push(parts.join('<br>').replace(/\|/g, '\\|'));
          var span = parseInt(td.getAttribute('colspan') || '1', 10);
          for (var q = 1; q < span; q++) cells.push('');
        });
        rows.push(cells);
      });
      rows = rows.filter(function (r) { return r.length; });
      if (!rows.length) return '';
      var w = Math.max.apply(null, rows.map(function (r) { return r.length; }));
      function line(r) { var c = []; for (var i = 0; i < w; i++) c.push(r[i] || ''); return '| ' + c.join(' | ') + ' |'; }
      var out = [line(rows[0]), '| ' + new Array(w + 1).join('--- | ').replace(/ \| $/, ' |')];
      rows.slice(1).forEach(function (r) { out.push(line(r)); });
      return out.join('\n');
    }
    function block(n) {
      if (n.nodeType === 3) { var t = n.nodeValue.replace(/\s+/g, ' ').trim(); return t ? mdLineStart(mdText(t)) + '\n\n' : ''; }
      if (n.nodeType !== 1) return '';
      var tag = n.tagName;
      if (/^H[1-6]$/.test(tag)) { var h = inline(n, false).replace(/\s+/g, ' ').trim(); return h ? new Array(+tag[1] + 1).join('#') + ' ' + h + '\n\n' : ''; }
      if (tag === 'P') { var p = inline(n, false).trim(); return p ? p.split('\n').map(mdLineStart).join('\n') + '\n\n' : ''; }
      if (tag === 'UL' || tag === 'OL') return listMd(n, 0) + '\n\n';
      if (tag === 'TABLE') return tableMd(n) + '\n\n';
      if (tag === 'BLOCKQUOTE') {
        var inner = Array.prototype.map.call(n.childNodes, block).join('').trim();
        return inner ? inner.split('\n').map(function (l) { return l ? '> ' + l : '>'; }).join('\n') + '\n\n' : '';
      }
      if (tag === 'HR') return '---\n\n';
      return Array.prototype.map.call(n.childNodes, block).join('');
    }
    var md = block(d.body).replace(/\n{3,}/g, '\n\n').trim();
    return { md: md ? md + '\n' : '', stats: stats };
  }
  function docxToMd(file, o) {
    return Promise.all([libs.mammoth(), libs.zip()]).then(function () { return readBuf(file); }).then(function (ab) {
      // Word marks bold/italic of Arabic (complex-script) text with w:bCs / w:iCs only; mammoth reads w:b / w:i, so mirror them
      try {
        var zf = fflate.unzipSync(new Uint8Array(ab), { filter: function (f) { return f.name === 'word/document.xml'; } });
        if (zf['word/document.xml']) {
          var xml = fflate.strFromU8(zf['word/document.xml']);
          var fixed = xml.replace(/<w:rPr>([\s\S]*?)<\/w:rPr>/g, function (m, inner) {
            var add = '';
            if (/<w:bCs\s*\/>/.test(inner) && !/<w:b\s*\/>/.test(inner)) add += '<w:b/>';
            if (/<w:iCs\s*\/>/.test(inner) && !/<w:i\s*\/>/.test(inner)) add += '<w:i/>';
            return add ? '<w:rPr>' + add + inner + '</w:rPr>' : m;
          });
          if (fixed !== xml) {
            var all = fflate.unzipSync(new Uint8Array(ab));
            all['word/document.xml'] = fflate.strToU8(fixed);
            ab = fflate.zipSync(all).buffer;
          }
        }
      } catch (e) { /* keep the original file if it cannot be patched */ }
      return mammoth.convertToHtml({ arrayBuffer: ab }, {
        convertImage: mammoth.images.imgElement(function () { return Promise.resolve({ src: 'about:blank' }); }),
        styleMap: ["p[style-name='Title'] => h1:fresh", "p[style-name='Subtitle'] => h2:fresh", "p[style-name='Quote'] => blockquote > p:fresh", "p[style-name='Intense Quote'] => blockquote > p:fresh", "u => u"]
      });
    }).catch(function (e) {
      if (e && e.code) throw e;
      throw codedError(MSG_BADDOCX, 'DOCX_INVALID');
    }).then(function (r) {
      var out = htmlToMdRich(r.value);
      if (!out.md.trim()) throw codedError(MSG_EMPTY_TEXT, 'EMPTY_TEXT');
      var res = { blob: textBlob(out.md, 'text/markdown'), name: base(file.name) + '.md', stats: out.stats };
      if (out.stats.images) res.noteText = 'الصور (' + out.stats.images + ') لا تُنقل إلى Markdown وتظهر كعلامة نصية. / Images (' + out.stats.images + ') are not carried into Markdown and show as a text marker.';
      return res;
    });
  }

  /* ---------- HTML to PDF ---------- */
  var MSG_HTML_EMPTY = 'ملف HTML هذا لا يحتوي على محتوى مرئي، فلا شيء لتحويله إلى PDF. / This HTML file has no visible content, so there is nothing to turn into a PDF.';
  var MSG_HTML_BIG = 'الصفحة طويلة جدًا (أكثر من 150 صفحة) ولا يمكن تحويلها بأمان داخل المتصفح. / The page is too long (over 150 pages) to convert safely in the browser.';
  function htmlToPdf(file, o) {
    return readText(file).then(function (src) {
      if (!src.trim()) throw codedError(MSG_EMPTY_TEXT, 'EMPTY_TEXT');
      var d = htmlDoc(src), info = { external: 0, scripts: 0 };
      // the file is only parsed, never run: scripts, frames and event handlers are dropped
      d.querySelectorAll('script').forEach(function (e) { info.scripts++; e.remove(); });
      d.querySelectorAll('noscript,iframe,object,embed,meta[http-equiv],base,form input[type=hidden]').forEach(function (e) { e.remove(); });
      d.querySelectorAll('link[rel~=stylesheet]').forEach(function (e) { info.external++; e.remove(); });
      d.querySelectorAll('*').forEach(function (e) {
        Array.prototype.slice.call(e.attributes).forEach(function (a) { if (/^on/i.test(a.name)) e.removeAttribute(a.name); });
      });
      d.querySelectorAll('img').forEach(function (im) {
        var s = im.getAttribute('src') || '';
        if (!/^data:image\//i.test(s)) {
          info.external++;
          var sp = d.createElement('span'); sp.textContent = '[' + (im.getAttribute('alt') || 'image') + ']'; sp.style.cssText = 'color:#777;font-style:italic';
          im.replaceWith(sp);
        } else { im.removeAttribute('srcset'); }
      });
      d.querySelectorAll('source,video,audio,canvas,svg image,script,iframe,object,embed,form,link,meta,base').forEach(function (e) { e.remove(); });
      sanitizeDom(d);
      if (!d.body || !d.body.textContent.trim() && !d.body.querySelector('img,table,hr')) throw codedError(MSG_HTML_EMPTY, 'EMPTY_TEXT');
      var css = Array.prototype.map.call(d.querySelectorAll('style'), function (s) { return s.textContent; }).join('\n');
      d.querySelectorAll('style').forEach(function (e) { e.remove(); });
      css = css.replace(/@import[^;]*;/g, '').replace(/url\(\s*(['"]?)(?!data:)[^)]*\)/gi, 'none');
      css = css.replace(/(^|[\s,{};>+~])(html|body)(?![\w-])/g, '$1.ffb').replace(/@media\s+print/g, '@media never');
      var htmlEl = d.documentElement, bodyEl = d.body;
      var dir = bodyEl.getAttribute('dir') || htmlEl.getAttribute('dir') || '';
      var lang = bodyEl.getAttribute('lang') || htmlEl.getAttribute('lang') || '';
      var text = bodyEl.textContent;
      if (!dir) dir = isRTLText(text) ? 'rtl' : 'ltr';
      d.querySelectorAll('p,li,h1,h2,h3,h4,h5,h6,td,th,blockquote,dd,dt,caption,figcaption').forEach(function (e) { if (!e.hasAttribute('dir')) e.setAttribute('dir', 'auto'); });
      var extra = (bodyEl.getAttribute('style') || '') + ';' + (htmlEl.getAttribute('style') || '');
      var bg = bodyEl.getAttribute('bgcolor') || htmlEl.getAttribute('bgcolor');
      var cls = (bodyEl.getAttribute('class') || '') + ' ' + (htmlEl.getAttribute('class') || '');
      var base0 = '.ffb{' + DOC_CSS + 'margin:0;padding:8px;box-sizing:border-box;overflow-wrap:break-word;word-wrap:break-word}.ffb table{border-collapse:separate}.ffb img{max-width:100%;height:auto}.ffb pre{white-space:pre-wrap}';
      var wrapStart = '<div class="ffb ' + esc(cls.trim()) + '" dir="' + esc(dir) + '"' + (lang ? ' lang="' + esc(lang) + '"' : '') + ' style="' + esc(extra + (bg ? ';background:' + bg : '')) + '">';
      var inner = wrapStart + bodyEl.innerHTML + '</div>';
      var styleTag = '<style>' + base0.replace(/</g, '') + '\n' + css.replace(/<\/style/gi, '') + '</style>';
      // measure in a sandboxed frame (scripts off): same markup that is drawn later
      return new Promise(function (res, rej) {
        var fr = document.createElement('iframe');
        fr.setAttribute('sandbox', 'allow-same-origin');
        fr.style.cssText = 'position:fixed;left:-99999px;top:0;width:' + PAGE_W + 'px;height:1000px;border:0;visibility:hidden';
        fr.onload = function () {
          try {
            var cd = fr.contentDocument, w = cd && cd.querySelector('.ffb');
            if (!w) return; // the empty initial document fires load first
            // the wrapper width is the page width unless the content is wider: then scale it down to fit
            var sw = Math.max(w.scrollWidth, PAGE_W), k = Math.min(1, PAGE_W / sw);
            if (k < 1) { cd.body.style.width = sw + 'px'; fr.style.width = sw + 'px'; }
            var wrect = w.getBoundingClientRect(), H = Math.max(w.scrollHeight, wrect.height), cands = [];
            cd.querySelectorAll('.ffb p,.ffb h1,.ffb h2,.ffb h3,.ffb h4,.ffb h5,.ffb h6,.ffb li,.ffb tr,.ffb img,.ffb pre,.ffb blockquote,.ffb figure,.ffb hr,.ffb dt,.ffb dd').forEach(function (e) {
              var r = e.getBoundingClientRect();
              if (r.height <= 0) return;
              var bottom = r.bottom;
              if (/^H[1-6]$/.test(e.tagName)) { var nx = e.nextElementSibling; if (nx) { var nr = nx.getBoundingClientRect(); if (nr.height > 0 && nr.bottom - r.top < PAGE_H * 0.5) bottom = nr.bottom; } }
              cands.push({ t: r.top - wrect.top, b: bottom - wrect.top });
            });
            var bgc = cd.defaultView.getComputedStyle(w).backgroundColor;
            var ink = (bgc && !/rgba\(.*,\s*0\)|transparent/.test(bgc)) ? bgc : '#ffffff';
            fr.remove();
            res({ H: H, k: k, sw: sw, cands: cands, bg: ink, off: wrect.top });
          } catch (e) { fr.remove(); rej(e); }
        };
        document.body.appendChild(fr);
        fr.srcdoc = '<!DOCTYPE html><html><head><meta charset="utf-8">' + styleTag + '</head><body style="margin:0">' + inner + '</body></html>';
      }).then(function (m) {
        if (m.H < 4) throw codedError(MSG_HTML_EMPTY, 'EMPTY_TEXT');
        var SL = PAGE_H / m.k, breaks = [0], y0 = 0, guard = 0;
        while (y0 + SL < m.H - 1 && guard++ < 400) {
          var y = y0 + SL, moved = true, n = 0;
          while (moved && n++ < 50) {
            moved = false;
            for (var i = 0; i < m.cands.length; i++) {
              var c = m.cands[i];
              if (c.t < y - 0.5 && c.b > y + 0.5 && (c.b - c.t) < SL * 0.6 && c.t > y0 + SL * 0.25) { y = c.t; moved = true; }
            }
          }
          breaks.push(y); y0 = y;
        }
        if (breaks.length > 150) throw codedError(MSG_HTML_BIG, 'TOO_BIG');
        var W = 794, Hh = 1123, out = [], chain = Promise.resolve();
        var xmlFix = function (s) { return s; };
        var tmp = document.createElement('div'); tmp.innerHTML = styleTag + inner;
        var xml = new XMLSerializer().serializeToString(tmp);
        breaks.forEach(function (y, pi) {
          chain = chain.then(function () {
            var cw = m.sw, top = -(y + m.off) * m.k, nextY = pi + 1 < breaks.length ? breaks[pi + 1] : m.H + 1, clipH = Math.min(PAGE_H, Math.ceil((nextY - y) * m.k) + 1);
            var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + Hh + '"><rect width="100%" height="100%" fill="' + m.bg + '"/><foreignObject x="' + PAD_X + '" y="' + PAD_Y + '" width="' + PAGE_W + '" height="' + PAGE_H + '">' +
              '<div xmlns="http://www.w3.org/1999/xhtml" style="width:' + PAGE_W + 'px;height:' + clipH + 'px;overflow:hidden;position:relative">' +
              '<div style="position:absolute;left:0;top:' + top + 'px;width:' + cw + 'px;transform:scale(' + m.k + ');transform-origin:0 0">' + xml.replace(/^<div[^>]*>/, '').replace(/<\/div>$/, '') + '</div></div></foreignObject></svg>';
            return svgToCanvas(svg, W, Hh, 1.8).then(function (c) {
              return canvasBlob(c, 'image/jpeg', 0.9).then(function (b) { return b.arrayBuffer(); }).then(function (ab) {
                out.push({ w: c.width, h: c.height, data: new Uint8Array(ab) });
                c.width = c.height = 0;
                if (o.onProgress) o.onProgress((pi + 1) / breaks.length);
              });
            });
          });
        });
        return chain.then(function () {
          var r = { blob: buildPdfFromJpegs(out), name: base(file.name) + '.pdf', note: 'pdf-raster', stats: { pages: out.length, scale: m.k, external: info.external, scripts: info.scripts } };
          if (info.external || info.scripts) r.noteText = 'ملاحظة: ' + (info.external ? 'الصور والأنماط الخارجية (' + info.external + ') لا تُحمّل لأن الملف يُحوَّل داخل المتصفح بلا اتصال بالمواقع. ' : '') + (info.scripts ? 'تم تجاهل السكربتات (' + info.scripts + ').' : '') + ' / Note: ' + (info.external ? info.external + ' external image(s) or stylesheet(s) were not loaded, because the file is converted inside your browser without fetching other sites. ' : '') + (info.scripts ? info.scripts + ' script(s) were ignored.' : '');
          return r;
        });
      });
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
  /* Word stores each table's column widths in w:tblGrid and marks right-to-left tables with
     w:bidiVisual. mammoth drops both, so the tables come out auto-sized and left aligned.
     Read them from word/document.xml and put them back on the HTML. */
  function docxTableFacts(ab) {
    try {
      var zf = fflate.unzipSync(new Uint8Array(ab), { filter: function (f) { return f.name === 'word/document.xml'; } });
      if (!zf['word/document.xml']) return [];
      var xml = fflate.strFromU8(zf['word/document.xml']);
      var out = [], re = /<w:tbl>([\s\S]*?)<\/w:tbl>/g, m;
      while ((m = re.exec(xml))) {
        var head = m[1].split('<w:tr')[0];
        var cols = [], gc = /<w:gridCol[^>]*w:w="(\d+)"/g, c;
        while ((c = gc.exec(head))) cols.push(+c[1]);
        out.push({ bidi: /<w:bidiVisual\s*\/>/.test(head), cols: cols });
      }
      return out;
    } catch (e) { return []; }
  }
  function applyDocxTables(html, facts) {
    if (!facts || !facts.length) return html;
    var i = 0;
    return html.replace(/<table(\s[^>]*)?>/g, function (m0, attrs) {
      var f = facts[i++];
      if (!f) return m0;
      var total = 0;
      f.cols.forEach(function (w) { total += w; });
      var style = [];
      if (total > 0) { style.push('width:' + Math.round(total / 15) + 'px'); style.push('table-layout:fixed'); style.push('word-wrap:break-word'); }
      style.push(f.bidi ? 'margin-left:auto;margin-right:0' : 'margin-right:auto;margin-left:0');
      var open = '<table' + (attrs || '') + ' dir="' + (f.bidi ? 'rtl' : 'ltr') + '" style="' + style.join(';') + '">';
      if (total > 0 && f.cols.length) {
        open += '<colgroup>' + f.cols.map(function (w) { return '<col style="width:' + (w / total * 100).toFixed(2) + '%">'; }).join('') + '</colgroup>';
      }
      return open;
    });
  }
  function docxHtmlBody(file) {
    return Promise.all([libs.mammoth(), libs.zip()]).then(function () { return readBuf(file); }).then(function (ab) {
      var facts = docxTableFacts(ab);
      return mammoth.convertToHtml({ arrayBuffer: ab }).then(function (r) { return applyDocxTables(r.value, facts); });
    }).catch(function (e) {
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
      sanitizeDom(host);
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
      var b = new Uint8Array(ab);
      var zip = b[0] === 0x50 && b[1] === 0x4b;
      var ole = b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0;
      var xml = b[0] === 0x3c;
      if (!zip && !ole && !xml) throw codedError(MSG_BADXLS, 'XLSX_INVALID');
      return XLSX.read(b, { type: 'array', cellDates: true });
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
        else if (fmt === 'webp') {
          /* WebP at the default quality can come out larger than the JPEG it
             came from. If that happens the quality steps down once, and the
             smaller of the two is kept. */
          p = canvasBlob(c, 'image/webp', q).then(function (b) {
            if (ext(file.name) === 'webp' || b.size < file.size) return b;
            return canvasBlob(c, 'image/webp', Math.min(q, 0.6)).then(function (b2) {
              return (b2 && b2.size < b.size) ? b2 : b;
            });
          });
        }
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
  function countDelims(line, d) {
    var n = 0, q = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (ch === '"') { if (q && line[i + 1] === '"') i++; else q = !q; }
      else if (!q && ch === d) n++;
    }
    return n;
  }
  function parseCsv(text) {
    text = text.replace(/^\uFEFF/, '');
    /* the delimiter is counted on the first line that has anything on it, and
       only outside quotes: a header like "Name, Full";Age is a semicolon file,
       and counting the comma inside the quotes used to turn the whole table
       into a single column */
    var lines = text.split(/\r?\n/), first = '';
    for (var li = 0; li < lines.length && li < 5; li++) { if (lines[li].trim() !== '') { first = lines[li]; break; } }
    var delim = ',';
    var best = 0;
    [',', ';', '\t'].forEach(function (d) { var n = countDelims(first, d); if (n > best) { best = n; delim = d; } });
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
    /* Two columns with the same heading, or a row with more cells than the
       heading has, used to lose data without a word: the second column
       overwrote the first, and the extra cells were dropped. Every key goes
       through one seen map, so a generated name can never land on a heading
       the file already uses. */
    var seen = {};
    function uniq(k) {
      if (!seen[k]) { seen[k] = 1; return k; }
      var n = k, i = seen[k];
      do { i++; n = k + '_' + i; } while (seen[n]);
      seen[k] = i; seen[n] = 1; return n;
    }
    var head = rows[0].map(function (h, i) { return uniq(h || 'column' + (i + 1)); });
    var extra = {};
    function extraKey(i) { if (!extra[i]) extra[i] = uniq('column' + (i + 1)); return extra[i]; }
    return rows.slice(1).map(function (r) {
      var o = {};
      head.forEach(function (h, i) { o[h] = autoValue(r[i] === undefined ? '' : r[i]); });
      for (var i = head.length; i < r.length; i++) o[extraKey(i)] = autoValue(r[i]);
      return o;
    });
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
  function mdToHtmlStr(md) {
    return libs.marked().then(function () {
      /* marked keeps raw HTML from the source, so the result is cleaned before it
         becomes a file someone will open. */
      return sanitizeHtmlStr(marked.parse(md));
    });
  }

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
  var MSG_OCR_TIMEOUT = 'توقف محرك قراءة النص (OCR) عن الاستجابة. أعد المحاولة، أو استخدم ملفًا أصغر أو أوضح. / The OCR engine stopped responding. Try again, or use a smaller or clearer file.';
  function withTimeout(pr, ms, code, msg) {
    return new Promise(function (res, rej) {
      var settled = false;
      var t = setTimeout(function () {
        if (settled) return;
        settled = true;
        rej(codedError(msg, code));
      }, ms);
      pr.then(function (v) { if (settled) return; settled = true; clearTimeout(t); res(v); },
              function (e) { if (settled) return; settled = true; clearTimeout(t); rej(e); });
    });
  }
  var MSG_OCR_OFFLINE = 'محرك OCR يُحمّل من الموقع مرة واحدة فقط، ويبدو أنك بلا اتصال الآن. اتصل بالإنترنت مرة واحدة ليعمل بعدها دون اتصال. / The OCR engine downloads from the site once, and you look offline right now. Connect once and it will work offline after that.';
  function loadTesseract() {
    return loadScript('vendor/tesseract/tesseract.min.js').catch(function () {
      throw codedError(MSG_OCR_OFFLINE, 'OCR_OFFLINE');
    });
  }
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
    }).catch(function (e) {
      if (e && e.code) throw e;
      throw codedError(MSG_OCR_OFFLINE, 'OCR_OFFLINE');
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

  /* A phone photo is not a scan. The light across it is uneven, the page is tilted,
     the ink is grey instead of black, and the digits are small: a 12 megapixel photo
     of an A4 page has digits about twelve pixels tall, and the old code shrank every
     photo to 1800 px on the long edge before the engine saw it, which left them five
     or six pixels tall and unreadable. Every page now goes through the same steps
     first: keep the pixels the digits need, take the lighting out, binarise when the
     paper is uneven, and straighten the page. */
  var OCR_MAX_PIXELS = 6e6;      // the canvas handed to the engine never exceeds this
  var OCR_TARGET_LONG = 2200;    // its long edge is grown to this when the source is smaller
  var OCR_SKEW_RANGE = 10;       // degrees of tilt searched each way
  var OCR_SKEW_MIN = 0.8;        // below this the page is left as it is
  var OCR_NUM_MAX = 120;         // numeric tokens re-read per page
  var OCR_NUM_FLOOR = 85;        // a number already read this confidently is left alone
  var OCR_NUM_WHITELIST = '0123456789\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9.,:/\u066B\u066C-+%()';

  function ocrScale(w, h, maxDim) {
    var long = Math.max(w, h) || 1;
    var target = Math.max(1200, Math.min(2600, maxDim || OCR_TARGET_LONG));
    var s = long < target ? Math.min(2, target / long) : 1;
    if (w * s * h * s > OCR_MAX_PIXELS) s = Math.sqrt(OCR_MAX_PIXELS / (w * h));
    return s;
  }

  function ocrCanvasFromImage(file, maxDim) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () {
        function draw(scale) {
          var c = document.createElement('canvas');
          c.width = Math.round(img.naturalWidth * scale); c.height = Math.round(img.naturalHeight * scale);
          var ctx = c.getContext('2d');
          ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
          ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
          ctx.drawImage(img, 0, 0, c.width, c.height);
          return c;
        }
        var scale = ocrScale(img.naturalWidth, img.naturalHeight, maxDim);
        var out = draw(scale);
        /* The picture at its own size is kept as well: the engine reads a page at some
           sizes and goes quiet at others, and the untouched size is one of the answers
           worth having when the prepared page comes back empty. */
        out.native = scale === 1 ? out : draw(1);
        URL.revokeObjectURL(url);
        res(out);
      };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('تعذر قراءة الصورة / Could not read the image')); };
      img.src = url;
    });
  }

  function ocrGrey(canvas) {
    var w = canvas.width, h = canvas.height;
    var src = canvas.getContext('2d').getImageData(0, 0, w, h).data;
    var g = new Uint8ClampedArray(w * h);
    for (var i = 0, p = 0; i < g.length; i++, p += 4) {
      g[i] = (src[p] * 77 + src[p + 1] * 150 + src[p + 2] * 29) >> 8;
    }
    return g;
  }

  /* The paper is the background: a box blur wider than the letters gives the local
     paper brightness, and dividing by it turns a shadow into white paper without
     touching the ink. Two passes with a running sum keep it linear and small. */
  function ocrFlatten(grey, w, h) {
    /* The radius has to be wider than the letters, or the paper estimate swallows the
       ink and the flattening inverts the text. It is taken from the long edge, with a
       floor, because a wide short strip (a cropped line of print) would otherwise get a
       radius of a few pixels. */
    var r = Math.max(12, Math.min(150, Math.round(Math.max(w, h) / 30)));
    var tmp = new Uint8ClampedArray(w * h), bg = new Uint8ClampedArray(w * h);
    var x, y, base, acc, span = 2 * r + 1;
    for (y = 0; y < h; y++) {
      base = y * w; acc = 0;
      for (x = -r; x <= r; x++) acc += grey[base + (x < 0 ? 0 : (x > w - 1 ? w - 1 : x))];
      for (x = 0; x < w; x++) {
        tmp[base + x] = acc / span;
        acc += grey[base + (x + r + 1 > w - 1 ? w - 1 : x + r + 1)] - grey[base + (x - r < 0 ? 0 : x - r)];
      }
    }
    for (x = 0; x < w; x++) {
      acc = 0;
      for (y = -r; y <= r; y++) acc += tmp[(y < 0 ? 0 : (y > h - 1 ? h - 1 : y)) * w + x];
      for (y = 0; y < h; y++) {
        bg[y * w + x] = acc / span;
        acc += tmp[(y + r + 1 > h - 1 ? h - 1 : y + r + 1) * w + x] - tmp[(y - r < 0 ? 0 : y - r) * w + x];
      }
    }
    var out = new Uint8ClampedArray(w * h);
    var sum = 0, sumSq = 0, n = 0;
    for (var i = 0; i < out.length; i++) {
      var b = bg[i] || 1;
      var v = grey[i] * 255 / b;
      out[i] = v > 255 ? 255 : v;
      if ((i & 7) === 0) { sum += b; sumSq += b * b; n++; }
    }
    var mean = sum / (n || 1);
    var sd = Math.sqrt(Math.max(0, sumSq / (n || 1) - mean * mean));
    /* Dividing by the paper leaves faint grey ink at 200 and the paper at 255, which is
       less contrast than the photo started with: the engine then drops the light
       numbers of an old invoice. The darkest few percent of the page is taken as the
       ink and stretched to black, so pale print comes back as print. Only pale ink is
       stretched: on a halftone newspaper the dots are already near black, and pushing
       them harder turns the screen into noise the engine reads worse. */
    var hist = new Float64Array(256), i2;
    for (i2 = 0; i2 < out.length; i2++) hist[out[i2]]++;
    var want = out.length * 0.02, run = 0, lo = 0;
    for (i2 = 0; i2 < 256; i2++) { run += hist[i2]; if (run >= want) { lo = i2; break; } }
    if (lo > 140 && lo < 220) {
      var scale = 255 / (255 - lo);
      for (i2 = 0; i2 < out.length; i2++) {
        var sv = (out[i2] - lo) * scale;
        out[i2] = sv < 0 ? 0 : (sv > 255 ? 255 : sv);
      }
    }
    return { flat: out, bgSd: sd, bgMean: mean, black: lo };
  }

  function ocrOtsu(g) {
    var hist = new Float64Array(256), total = g.length, t;
    for (var i = 0; i < total; i++) hist[g[i]]++;
    var sumAll = 0;
    for (t = 0; t < 256; t++) sumAll += t * hist[t];
    var wB = 0, sumB = 0, best = -1, thr = 128;
    for (t = 0; t < 256; t++) {
      wB += hist[t]; if (!wB) continue;
      var wF = total - wB; if (!wF) break;
      sumB += t * hist[t];
      var mB = sumB / wB, mF = (sumAll - sumB) / wF;
      var between = wB * wF * (mB - mF) * (mB - mF);
      if (between > best) { best = between; thr = t; }
    }
    return thr;
  }

  /* Text sits on straight lines, so the rows of a page fill and empty most sharply at
     the angle the page was photographed at. The score is the sum of squared changes
     between neighbouring rows: a straight page gives tall solid rows and empty gaps
     between them, a tilted one smears every line across many rows. */
  function ocrSkewScore(xs, ys, rad, offset, rows) {
    var cos = Math.cos(rad), sin = Math.sin(rad), i, r, i0, f, last = rows.length - 2;
    for (i = 0; i < rows.length; i++) rows[i] = 0;
    /* Each ink pixel is split between the two rows it falls between. Rounding to the
       nearest row instead makes the profile at exactly zero degrees artificially sharp,
       because whole pixels land on whole rows only there, and zero then wins every
       search no matter how the page is tilted. */
    for (i = 0; i < xs.length; i++) {
      r = ys[i] * cos - xs[i] * sin + offset;
      if (r < 0) { rows[0]++; continue; }
      if (r >= last) { rows[last + 1]++; continue; }
      i0 = r | 0; f = r - i0;
      rows[i0] += 1 - f; rows[i0 + 1] += f;
    }
    var s = 0;
    for (i = 1; i < rows.length; i++) { var d = rows[i] - rows[i - 1]; s += d * d; }
    return s;
  }

  function ocrSkew(bin, w, h) {
    /* The edge of the picture is a perfectly straight line and would win every time,
       so the outer few percent of the page is not measured. */
    var mx = Math.max(4, Math.round(w * 0.04)), my = Math.max(4, Math.round(h * 0.04));
    var xs = [], ys = [], i, x, y;
    for (y = my; y < h - my; y++) {
      for (x = mx; x < w - mx; x++) if (bin[y * w + x]) { xs.push(x); ys.push(y); }
    }
    if (xs.length < 300) return 0;
    /* Every ink pixel is used, and when there are more than the search needs they are
       thinned by position in the list, not on a grid: sampling a fixed grid leaves the
       rows of a straight page perfectly in phase with the sample, which scores better
       than the true angle and made every page come back as zero degrees. */
    if (xs.length > 120000) {
      var stride = Math.ceil(xs.length / 120000), kx = [], ky = [];
      for (i = 0; i < xs.length; i += stride) { kx.push(xs[i]); ky.push(ys[i]); }
      xs = kx; ys = ky;
    }
    /* The projection of a tilted page reaches w*sin(angle) past the top and bottom
       row, so the profile has to be that much taller than the page. */
    var offset = Math.ceil(w * Math.sin(OCR_SKEW_RANGE * Math.PI / 180)) + 2;
    var rows = new Float64Array(h + 2 * offset + 2);
    var best = 0, bestScore = -1, a, sc;
    for (a = -OCR_SKEW_RANGE; a <= OCR_SKEW_RANGE; a += 1) {
      sc = ocrSkewScore(xs, ys, a * Math.PI / 180, offset, rows);
      if (sc > bestScore) { bestScore = sc; best = a; }
    }
    for (a = best - 1.2; a <= best + 1.2; a += 0.1) {
      sc = ocrSkewScore(xs, ys, a * Math.PI / 180, offset, rows);
      if (sc > bestScore) { bestScore = sc; best = a; }
    }
    if (Math.abs(best) > OCR_SKEW_RANGE - 0.5) return 0;
    return Math.round(best * 10) / 10;
  }

  function ocrRotate(canvas, deg) {
    if (!deg) return canvas;
    var w = canvas.width, h = canvas.height;
    var c = document.createElement('canvas');
    c.width = w; c.height = h;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, w, h);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.translate(w / 2, h / 2);
    ctx.rotate(deg * Math.PI / 180);
    ctx.translate(-w / 2, -h / 2);
    ctx.drawImage(canvas, 0, 0);
    return c;
  }

  /* A page with one line of print near an edge can be read as noise: the engine sees a
     large empty field and decides the line is a speck. Cropping to the ink, with a
     margin, gives it a picture that is mostly print, which it reads. */
  function ocrInkCrop(canvas) {
    var w = canvas.width, h = canvas.height;
    if (!w || !h) return null;
    var grey = ocrGrey(canvas);
    var thr = ocrOtsu(grey);
    var x0 = w, y0 = h, x1 = -1, y1 = -1, x, y;
    for (y = 0; y < h; y++) {
      for (x = 0; x < w; x++) {
        if (grey[y * w + x] < thr) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < 0) return null;
    var pad = Math.max(8, Math.round(Math.max(w, h) * 0.02));
    x0 = Math.max(0, x0 - pad); y0 = Math.max(0, y0 - pad);
    x1 = Math.min(w - 1, x1 + pad); y1 = Math.min(h - 1, y1 + pad);
    var cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    /* Only worth doing when the ink is a small part of the page: on a full page the
       crop is the page and reading it again would just repeat the first answer. */
    if (cw * ch > w * h * 0.8) return null;
    var c = document.createElement('canvas');
    c.width = cw; c.height = ch;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, cw, ch);
    ctx.drawImage(canvas, x0, y0, cw, ch, 0, 0, cw, ch);
    return c;
  }

  function ocrPrep(canvas) {
    var w = canvas.width, h = canvas.height;
    if (!w || !h) return { canvas: canvas, skew: 0, binarised: false };
    var grey = ocrGrey(canvas);
    var flat = ocrFlatten(grey, w, h);
    var thr = ocrOtsu(flat.flat);
    var bin = new Uint8Array(w * h), ink = 0, i;
    for (i = 0; i < bin.length; i++) if (flat.flat[i] < thr) { bin[i] = 1; ink++; }
    var ratio = ink / bin.length;
    var angle = ocrSkew(bin, w, h);
    /* A page that is already straight, evenly lit and dark on white is a clean scan or a
       clean render: the preparation has nothing to add there and can only soften it, so
       the page is handed on untouched. A wide short page is not treated differently; it
       is a page, and the caller reads it again untouched if the preparation costs it. */
    if (Math.abs(angle) < OCR_SKEW_MIN && flat.bgSd <= 8 && (flat.black || 0) <= 60) {
      return { canvas: canvas, skew: 0, ink: ratio, bgSd: flat.bgSd, untouched: true };
    }
    /* The binary is only used to measure the tilt: the engine does its own thresholding
       and keeps more of the grey edge of a digit than a hard cut does, which is what
       decides a ٥ from a ٠ on a pale invoice. */
    var out = document.createElement('canvas');
    out.width = w; out.height = h;
    var ctx = out.getContext('2d');
    var img = ctx.createImageData(w, h);
    var p;
    for (i = 0, p = 0; i < bin.length; i++, p += 4) {
      var v = flat.flat[i];
      img.data[p] = img.data[p + 1] = img.data[p + 2] = v;
      img.data[p + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    var straight = Math.abs(angle) >= OCR_SKEW_MIN ? ocrRotate(out, -angle) : out;
    if (straight !== out) { out.width = 0; out.height = 0; }
    return { canvas: straight, skew: angle, ink: ratio, bgSd: flat.bgSd };
  }

  var OCR_NUM_RE = /[0-9\u0660-\u0669\u06F0-\u06F9]/;
  function ocrNumTokens(data) {
    var out = [], seen = {};
    function add(w) {
      if (!w || !w.text || !w.bbox) return;
      var t = String(w.text).trim();
      if (!t || !OCR_NUM_RE.test(t)) return;
      var k = w.bbox.x0 + ',' + w.bbox.y0 + ',' + w.bbox.x1 + ',' + w.bbox.y1;
      if (seen[k]) return;
      seen[k] = 1;
      out.push(w);
    }
    function walk(node) {
      if (!node) return;
      if (node.words) { node.words.forEach(add); return; }
      ['blocks', 'paragraphs', 'lines', 'symbols'].forEach(function (k) { (node[k] || []).forEach(walk); });
    }
    walk(data);
    if (data && data.words) data.words.forEach(add);
    return out;
  }

  function ocrDigitCrop(canvas, bbox) {
    var pad = Math.max(2, Math.round((bbox.y1 - bbox.y0) * 0.25));
    var x0 = Math.max(0, bbox.x0 - pad), y0 = Math.max(0, bbox.y0 - pad);
    var x1 = Math.min(canvas.width, bbox.x1 + pad), y1 = Math.min(canvas.height, bbox.y1 + pad);
    var cw = x1 - x0, ch = y1 - y0;
    if (cw < 2 || ch < 2) return null;
    var s = Math.min(4, Math.max(2, 64 / ch));
    var c = document.createElement('canvas');
    c.width = Math.round(cw * s) + 24; c.height = Math.round(ch * s) + 24;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
    ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, x0, y0, cw, ch, 12, 12, Math.round(cw * s), Math.round(ch * s));
    return c;
  }


  /* An Arabic-Indic number is where this engine fails most quietly: ٤٤٧١ came back
     as "EEV)" on a page that was 85% confident, and a Latin "0" for ٥ looks like a
     reading rather than a mistake. The second look at every number crops the word,
     grows it and reads it again with the alphabet taken away, so the engine can only
     answer with digits; the answer replaces the first reading only when it is clean
     and no worse than what it replaces. */
  function ocrRepairNumbers(w, canvas, data, st) {
    var toks = ocrNumTokens(data);
    st.tokens += toks.length;
    if (!toks.length || !w.setParameters) return Promise.resolve([]);
    var todo = toks.filter(function (t) {
      var txt = String(t.text).trim();
      if (hasArabicLetters(txt)) return false;             // a word with digits in it stays as read
      if (/[^\d\u0660-\u0669\u06F0-\u06F9.,:/\u066B\u066C%()+-]/.test(txt)) return true;  // letters where digits belong
      return (t.confidence || 0) < OCR_NUM_FLOOR;
    });
    if (!todo.length) return Promise.resolve([]);
    todo.sort(function (a, b) { return (a.confidence || 0) - (b.confidence || 0); });
    todo = todo.slice(0, OCR_NUM_MAX);
    var fixes = [];
    var chain = Promise.resolve();
    todo.forEach(function (tok) {
      chain = chain.then(function () {
        if (st.cancel && st.cancel()) return;
        var crop = ocrDigitCrop(canvas, tok.bbox);
        if (!crop) return;
        return w.recognize(crop, {}, { text: true })
          .then(function (r) {
            crop.width = 0; crop.height = 0;
            var txt = String((r && r.data && r.data.text) || '').replace(/\s+/g, '');
            var conf = (r && r.data && typeof r.data.confidence === 'number') ? r.data.confidence : 0;
            var from = String(tok.text).trim();
            if (!txt || /[^\d\u0660-\u0669\u06F0-\u06F9.,:/\u066B\u066C%()+-]/.test(txt)) { st.doubt++; return; }
            if (!OCR_NUM_RE.test(txt)) { st.doubt++; return; }
            if (conf + 15 < (tok.confidence || 0)) { st.doubt++; return; }
            /* A longer reading of a number that already looked like a number is the
               engine adding a digit it cannot see, so it is not taken; only a number
               that came out with letters in it, or an equally long read of the same
               shape, replaces what the page said. */
            var mangled = /[^\d\u0660-\u0669\u06F0-\u06F9.,:/\u066B\u066C%()+-]/.test(from);
            if (txt.length > from.length && !mangled) { st.doubt++; return; }
            if (txt !== from) { fixes.push({ from: from, to: txt }); st.fixed++; }
          })
          .then(null, function () { st.doubt++; });
      });
    });
    return chain.then(function () { return fixes; });
  }

  function ocrApplyFixes(text, fixes) {
    if (!fixes || !fixes.length) return text;
    var out = text, at = 0;
    fixes.forEach(function (f) {
      var i = out.indexOf(f.from, at);
      if (i < 0) i = out.indexOf(f.from);
      if (i < 0) return;
      out = out.slice(0, i) + f.to + out.slice(i + f.from.length);
      at = i + f.to.length;
    });
    return out;
  }

  // Runs OCR page by page, keeping only text in memory. Returns {promise, cancel}.
  function ocrJob(file, o) {
    o = o || {};
    var langs = o.ocrLang || 'ara+eng';
    var maxDim = o.ocrDim || OCR_TARGET_LONG;
    var isPdf = /\.pdf$/i.test(file.name);
    var cancelled = false, worker = null, total = 0, done = 0, started = Date.now(), lastPage = Date.now();
    var collected = [], confSum = 0, confCount = 0, weakPages = 0, skewPages = 0, numPages = 0, pageStats = [];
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

    /* One page through the whole chain: prepare, read, give the numbers a second look,
       and note what was doubtful. */
    function readPage(w, raw, tag) {
      var prep = ocrPrep(raw);
      var tries = [prep.canvas];
      if (prep.canvas !== raw) tries.push(raw);
      /* The engine goes quiet at some sizes on a sparse page, so a single read is not
         allowed to be the only answer: the page is tried again untouched, then cropped
         to its ink at the size it arrived in and at the prepared size, and the first
         read that finds text wins. */
      var cropped = ocrInkCrop(raw);
      if (cropped) tries.push(cropped);
      var croppedNative = raw.native && raw.native !== raw ? ocrInkCrop(raw.native) : null;
      if (croppedNative) tries.push(croppedNative);
      var st = { tokens: 0, fixed: 0, doubt: 0, cancel: function () { return cancelled; } };

      function attempt(i) {
        return withTimeout(w.recognize(tries[i], {}, { blocks: true }), 120000, 'OCR_TIMEOUT', MSG_OCR_TIMEOUT).then(function (r) {
          var data = (r && r.data) || {};
          /* The engine can come back with nothing from a prepared page that it read
             before the preparation touched it, so an empty first answer is not the end
             of the page: the untouched page is tried before anything is called empty. */
          if (!String(data.text || '').replace(/\s/g, '') && i + 1 < tries.length) return attempt(i + 1);
          return { data: data, canvas: tries[i] };
        });
      }

      return attempt(0).then(function (res) {
        var data = res.data;
        return ocrRepairNumbers(w, res.canvas, data, st).then(function (fixes) {
          var text = ocrApplyFixes(data.text || '', fixes);
          /* The second read may correct a number and may never take the page away: if
             it leaves nothing behind, the first reading stands. */
          if (!String(text).trim() && String(data.text || '').trim()) text = data.text;
          for (var t = 0; t < tries.length; t++) { tries[t].width = 0; tries[t].height = 0; }
          if (raw.native && raw.native !== raw) { raw.native.width = 0; raw.native.height = 0; }
          if (typeof data.confidence === 'number') { confSum += data.confidence; confCount++; }
          if (weakNumbers(data) || st.doubt > 0) weakPages++;
          if (Math.abs(prep.skew) >= OCR_SKEW_MIN) skewPages++;
          if (st.tokens > 0) numPages++;
          pageStats.push({ skew: prep.skew, tokens: st.tokens, fixed: st.fixed, doubt: st.doubt, conf: data.confidence });
          return { text: text, skew: prep.skew, st: st, conf: data.confidence };
        });
      });
    }

    var run = Promise.resolve().then(function () {
      check();
      return withTimeout(ocrWorker(langs, logger), 90000, 'OCR_TIMEOUT', MSG_OCR_TIMEOUT);
    }).then(function (w) {
      worker = w;
      check();
      if (!isPdf) {
        total = 1;
        return ocrCanvasFromImage(file, maxDim).then(function (raw) {
          check();
          return readPage(w, raw, 1).then(function (out) {
            return [out.text || ''];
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
              return readPage(w, c, n).then(function (out) {
                done = n;
                var t = (out.text || '').replace(/\f/g, '\n').trim();
                collected.push(t);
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

    function done2(out, partial) {
      if (worker) { try { worker.terminate(); } catch (e) {} worker = null; }
      settle.res({
        pages: out, partial: !!partial,
        weak: weakPages > 0,
        doubt: weakPages > 0,
        skewed: skewPages > 0,
        numbers: numPages > 0,
        conf: confCount ? confSum / confCount : null,
        stats: pageStats
      });
    }

    run.then(function (out) {
      if (cancelled) { settle.rej(new Error(MSG_CANCEL)); return; }
      done2(out, false);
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
        if (collected.length) done2(collected, true);
        else settle.rej(new Error(MSG_CANCEL));
      }
    };
  }

  /* A page can average a high confidence while one number on it was misread, and a wrong
     number is the failure nobody notices. An Arabic invoice in the tests read 4471 in
     Arabic-Indic digits as "EEV)" with the page at 85% and that one word at 48%. Numbers are
     where a quiet mistake costs the most, so a low-confidence word that contains a digit is
     worth saying out loud; a word with no digit can be misspelled without changing what the
     file means. */
  var OCR_WORD_FLOOR = 50;
  function weakNumbers(data) {
    var weak = false;
    function check(w) {
      if (weak || !w || w.text === undefined || w.confidence === undefined) return;
      var t = String(w.text).trim();
      if (t.length < 2) return;
      if (!/[0-9\u0660-\u0669\u06F0-\u06F9]/.test(t)) return;
      if (w.confidence < OCR_WORD_FLOOR) weak = true;
    }
    function walk(node) {
      if (!node || weak) return;
      if (node.words) { node.words.forEach(check); return; }
      ['blocks', 'paragraphs', 'lines', 'symbols'].forEach(function (k) { (node[k] || []).forEach(walk); });
    }
    walk(data);
    if (data && data.words) data.words.forEach(check);
    return weak;
  }
  function ocrNote(r) {
    if (r.partial) return 'ocr-partial';
    if (r.doubt) return 'ocr-numbers';
    if (r.skewed && r.numbers) return 'ocr-skew';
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
    }).catch(function (e) { throw pdfLibFail(e); });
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

  /* ---------- ODT and RTF: read them into HTML, then reuse the Word paths ---------- */
  var MSG_BADODT = 'ملف ODT غير مقروء. افتحه في LibreOffice واحفظه من جديد. / This ODT cannot be read. Open it in LibreOffice and save it again.';
  var MSG_BADRTF = 'ملف RTF غير مقروء. افتحه في Word أو LibreOffice واحفظه من جديد. / This RTF cannot be read. Open it in Word or LibreOffice and save it again.';

  function odtStyles(xml) {
    var map = {};
    var d = new DOMParser().parseFromString(xml, 'application/xml');
    var styles = d.getElementsByTagName('style:style');
    for (var i = 0; i < styles.length; i++) {
      var name = styles[i].getAttribute('style:name');
      var tp = styles[i].getElementsByTagName('style:text-properties')[0];
      if (!name || !tp) continue;
      var bold = /bold|6\d\d|7\d\d|8\d\d|9\d\d/.test(tp.getAttribute('fo:font-weight') || '') || tp.getAttribute('style:text-position') === 'super';
      var ital = /italic|oblique/.test(tp.getAttribute('fo:font-style') || '');
      if (bold || ital) map[name] = { b: bold, i: ital };
    }
    return map;
  }

  function odtNodeToHtml(node, styles, out) {
    var kids = node.childNodes;
    for (var i = 0; i < kids.length; i++) {
      var n = kids[i];
      if (n.nodeType === 3) { out.push(esc(n.nodeValue)); continue; }
      if (n.nodeType !== 1) continue;
      var tag = n.tagName;
      if (tag === 'text:h') {
        var lvl = Math.min(6, Math.max(1, +(n.getAttribute('text:outline-level') || 1)));
        out.push('<h' + lvl + '>'); odtNodeToHtml(n, styles, out); out.push('</h' + lvl + '>');
      } else if (tag === 'text:p') {
        out.push('<p>'); odtNodeToHtml(n, styles, out); out.push('</p>');
      } else if (tag === 'text:span') {
        var st = styles[n.getAttribute('text:style-name')] || {};
        if (st.b) out.push('<strong>');
        if (st.i) out.push('<em>');
        odtNodeToHtml(n, styles, out);
        if (st.i) out.push('</em>');
        if (st.b) out.push('</strong>');
      } else if (tag === 'text:s') {
        var c = +(n.getAttribute('text:c') || 1);
        out.push(new Array(c + 1).join('&nbsp;'));
      } else if (tag === 'text:tab') out.push('&nbsp;&nbsp;&nbsp;&nbsp;');
      else if (tag === 'text:line-break') out.push('<br>');
      else if (tag === 'text:a') {
        out.push('<a href="' + esc(n.getAttribute('xlink:href') || '#') + '">');
        odtNodeToHtml(n, styles, out);
        out.push('</a>');
      } else if (tag === 'text:list') {
        out.push('<ul>');
        var items = n.getElementsByTagName('text:list-item');
        for (var j = 0; j < items.length; j++) { out.push('<li>'); odtNodeToHtml(items[j], styles, out); out.push('</li>'); }
        out.push('</ul>');
      } else if (tag === 'table:table') {
        out.push('<table>');
        var rows = n.getElementsByTagName('table:table-row');
        for (var r = 0; r < rows.length; r++) {
          out.push('<tr>');
          var cells = rows[r].getElementsByTagName('table:table-cell');
          for (var c2 = 0; c2 < cells.length; c2++) {
            var span = +(cells[c2].getAttribute('table:number-columns-spanned') || 1);
            out.push('<td' + (span > 1 ? ' colspan="' + span + '"' : '') + '>');
            odtNodeToHtml(cells[c2], styles, out);
            out.push('</td>');
          }
          out.push('</tr>');
        }
        out.push('</table>');
      } else if (tag === 'text:note') {
        out.push('<sup>[^]</sup>');
      } else {
        odtNodeToHtml(n, styles, out);
      }
    }
  }

  function odtToHtml(file) {
    return Promise.all([libs.zip(), readBuf(file)]).then(function (r) {
      var zip;
      try { zip = fflate.unzipSync(new Uint8Array(r[1])); }
      catch (e) { throw codedError(MSG_BADODT, 'ODT_INVALID'); }
      var dec = new TextDecoder('utf-8');
      var content = zip['content.xml'] ? dec.decode(zip['content.xml']) : null;
      if (!content) throw codedError(MSG_BADODT, 'ODT_INVALID');
      var stylesXml = zip['styles.xml'] ? dec.decode(zip['styles.xml']) : '';
      var styles = odtStyles(content + stylesXml);
      var d = new DOMParser().parseFromString(content, 'application/xml');
      var body = d.getElementsByTagName('office:text')[0] || d.getElementsByTagName('office:body')[0];
      if (!body) throw codedError(MSG_BADODT, 'ODT_INVALID');
      var out = [];
      odtNodeToHtml(body, styles, out);
      var html = out.join('');
      if (!html.replace(/<[^>]+>/g, '').trim()) throw codedError(MSG_BADODT, 'ODT_EMPTY');
      return html;
    });
  }

  var CP1256 = (function () {
    try { return new TextDecoder('windows-1256'); } catch (e) { return null; }
  })();

  function rtfToHtml(buf) {
    var bytes = new Uint8Array(buf);
    var head = '';
    for (var q = 0; q < Math.min(bytes.length, 64); q++) head += String.fromCharCode(bytes[q]);
    if (head.indexOf('{\\rtf') !== 0) throw codedError(MSG_BADRTF, 'RTF_INVALID');
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    var out = [], bold = 0, ital = 0, under = 0, stack = [], inFontTbl = false, skipDepth = 0, ucskip = 1;
    var pending = [], par = [], cellOpen = false;
    var i2 = 0;
    function flushPar(tag) {
      var text = pending.join('');
      pending = [];
      if (!text.trim() && tag !== 'p') return;
      var open = (bold > 0 ? '<strong>' : '') + (ital > 0 ? '<em>' : '') + (under > 0 ? '<u>' : '');
      var close = (under > 0 ? '</u>' : '') + (ital > 0 ? '</em>' : '') + (bold > 0 ? '</strong>' : '');
      out.push('<' + tag + '>' + open + text + close + '</' + tag + '>');
    }
    while (i2 < s.length) {
      var ch = s[i2];
      if (ch === '{') {
        // groups that only carry metadata are dropped whole
        var ahead = s.substr(i2 + 1, 24);
        var skipWord = /^\\(\*|[a-zA-Z]+)/.exec(ahead);
        var SKIP = { fonttbl: 1, colortbl: 1, stylesheet: 1, info: 1, pict: 1, object: 1, header: 1, footer: 1, listtable: 1, listoverridetable: 1, revtbl: 1, generator: 1, themedata: 1, datastore: 1, xmlnstbl: 1, '*': 1, filetbl: 1, rsidtbl: 1 };
        if (skipWord && SKIP[skipWord[1]]) {
          var depth = 0, j2 = i2;
          while (j2 < s.length) {
            var cj = s[j2];
            if (cj === '\\') { j2 += 2; continue; }
            if (cj === '{') depth++;
            else if (cj === '}') { depth--; if (!depth) { j2++; break; } }
            j2++;
          }
          i2 = j2;
          continue;
        }
        stack.push({ b: bold, i: ital, u: under, f: inFontTbl });
        i2++;
        continue;
      }
      if (ch === '}') {
        var st = stack.pop();
        if (st) { bold = st.b; ital = st.i; under = st.u; inFontTbl = st.f; }
        i2++; continue;
      }
      if (ch === '\\') {
        var nx = s[i2 + 1];
        if (nx === '\\' || nx === '{' || nx === '}') { pending.push(nx); i2 += 2; continue; }
        if (nx === "'") {
          var hex = s.substr(i2 + 2, 2);
          i2 += 4;
          if (inFontTbl) continue;
          var code = parseInt(hex, 16);
          var decoded = CP1256 ? CP1256.decode(new Uint8Array([code])) : String.fromCharCode(code);
          pending.push(decoded);
          continue;
        }
        if (nx === '*') { i2 += 2; continue; }
        var m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(s.substr(i2, 40));
        if (m) {
          var word = m[1], arg = m[2] != null ? parseInt(m[2], 10) : null;
          i2 += m[0].length;
          if (word === 'fonttbl') { inFontTbl = true; continue; }
          if (word === 'uc') { ucskip = arg == null ? 1 : arg; continue; }
          if (word === 'par' || word === 'pard') { flushPar('p'); continue; }
          if (word === 'line') { pending.push('<br>'); continue; }
          if (word === 'tab') { pending.push('&nbsp;&nbsp;&nbsp;&nbsp;'); continue; }
          if (word === 'b') { bold += (arg === 0 ? -1 : 1); continue; }
          if (word === 'i') { ital += (arg === 0 ? -1 : 1); continue; }
          if (word === 'ul') { under += (arg === 0 ? -1 : 1); continue; }
          if (word === 'ulnone') { under = 0; continue; }
          if (word === 'u') {
            var cp = arg < 0 ? arg + 65536 : arg;
            pending.push(String.fromCharCode(cp));
            for (var sk = 0; sk < (ucskip || 1); sk++) {
              if (s[i2] === '\\' && s[i2 + 1] === "'") { i2 += 4; continue; }
              if (s[i2] && s[i2] !== '\\' && s[i2] !== '{' && s[i2] !== '}') i2 += 1;
            }
            continue;
          }
          if (word === 'cell' || word === 'row') { flushPar('p'); continue; }
          if (word === 'trowd' || word === 'cellx' || word === 'fs' || word === 'f' || word === 'cf' || word === 'highlight' ||
            word === 'qc' || word === 'ql' || word === 'qr' || word === 'li' || word === 'ri' || word === 'sa' || word === 'sb') continue;
          continue;
        }
        i2 += 2;
        continue;
      }
      if (ch === '\r' || ch === '\n') { i2++; continue; }
      if (!inFontTbl) pending.push(esc(ch));
      i2++;
    }
    flushPar('p');
    var html = out.join('');
    if (!html.replace(/<[^>]+>/g, '').trim()) throw codedError(MSG_BADRTF, 'RTF_EMPTY');
    return html;
  }

  function htmlToText(html) {
    var d = document.createElement('div');
    d.innerHTML = html;
    sanitizeDom(d);
    var blocks = [];
    function walk(node) {
      var kids = node.childNodes;
      for (var i = 0; i < kids.length; i++) {
        var n = kids[i];
        if (n.nodeType === 3) { blocks.push(n.nodeValue); continue; }
        if (n.nodeType !== 1) continue;
        var t = n.tagName;
        if (/^(P|H[1-6]|LI|TR|DIV)$/.test(t)) {
          blocks.push('\n');
          walk(n);
          blocks.push('\n');
        } else if (t === 'BR') blocks.push('\n');
        else if (t === 'TD' || t === 'TH') { walk(n); blocks.push('\t'); }
        else walk(n);
      }
    }
    walk(d);
    return blocks.join('').replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim() + '\n';
  }

  function fileFromHtml(html, name) {
    return new File([html], name.replace(/\.[^.]+$/, '') + '.html', { type: 'text/html' });
  }

  function odtToPdf(file, o) {
    return odtToHtml(file).then(function (html) { return htmlToPdf(fileFromHtml(html, file.name), o); });
  }
  function odtToText(file) {
    return odtToHtml(file).then(function (html) {
      return { blob: textBlob(htmlToText(html)), name: base(file.name) + '.txt' };
    });
  }
  function rtfToPdf(file, o) {
    return readBuf(file).then(function (ab) {
      return htmlToPdf(fileFromHtml(rtfToHtml(ab), file.name), o);
    });
  }
  function rtfToText(file) {
    return readBuf(file).then(function (ab) {
      return { blob: textBlob(htmlToText(rtfToHtml(ab))), name: base(file.name) + '.txt' };
    });
  }

  /* ---------- TIFF: decode with the browser's own PDF renderer ---------- */
  var MSG_BADTIFF = 'ملف TIFF غير مقروء. جرّب حفظه كـ PNG أو JPG من برنامج المسح. / This TIFF cannot be read. Try saving it as PNG or JPG from the scanning app.';
  var MSG_TIFFFAX = 'هذا الملف TIFF مقسّم إلى شرائط بضغط فاكس، وهو نادر ولا يدعمه المتصفح. أعِد حفظه من برنامج المسح كـ PDF أو PNG. / This TIFF stores its data in fax-compressed strips, which is rare and unsupported here. Re-save it as PDF or PNG from the scanning app.';

  function tiffCanvases(file, maxDim, onProgress) {
    return Promise.all([libs.pdf(), loadScript('js/tiff.js')]).then(function () {
      return readBuf(file);
    }).then(function (ab) {
      var bytes = new Uint8Array(ab);
      return global.FFTIFF.decode(bytes, function (pdfBytes) {
        return pdfOpen({ data: pdfBytes, isEvalSupported: false }).promise.then(function (doc) {
          var canvases = [], chain = Promise.resolve();
          for (var p = 1; p <= doc.numPages; p++) (function (p) {
            chain = chain.then(function () { return doc.getPage(p); }).then(function (page) {
              var vp = page.getViewport({ scale: 1 });
              var lim = maxDim || 2400;
              var scale = Math.min(3, lim / Math.max(vp.width, vp.height));
              vp = page.getViewport({ scale: scale });
              var c = document.createElement('canvas');
              c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
              var ctx = c.getContext('2d');
              ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
              return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
                canvases.push(c);
                if (onProgress) onProgress(p / doc.numPages);
              });
            });
          })(p);
          return chain.then(function () { return canvases; });
        });
      });
    }).catch(function (e) {
      var m = String((e && e.message) || '');
      if (/MULTISTRIP_FAX/.test(m)) throw codedError(MSG_TIFFFAX, 'TIFF_FAX_STRIPS');
      if (e && e.code) throw e;
      throw codedError(MSG_BADTIFF, 'TIFF_INVALID');
    });
  }

  function tiffToImages(fmt) {
    return function (file, o) {
      o = o || {};
      var mime = fmt === 'jpg' ? 'image/jpeg' : 'image/png';
      return tiffCanvases(file, o.maxDim || 2400, o.onProgress).then(function (canvases) {
        var chain = Promise.resolve(), out = [];
        canvases.forEach(function (c, i) {
          chain = chain.then(function () {
            return canvasBlob(c, mime, 0.92).then(function (b) {
              var name = canvases.length === 1 ? base(file.name) + '.' + fmt : base(file.name) + '-' + (i + 1) + '.' + fmt;
              out.push({ name: name, data: b });
              c.width = 0; c.height = 0;
            });
          });
        });
        return chain.then(function () {
          if (out.length === 1) return { blob: out[0].data, name: out[0].name, pages: 1 };
          return Promise.all(out.map(function (f) {
            return f.data.arrayBuffer().then(function (ab) { return { name: f.name, data: new Uint8Array(ab) }; });
          })).then(function (list) {
            return zipFiles(list).then(function (blob) {
              return { blob: blob, name: base(file.name) + '-' + fmt + '.zip', pages: out.length };
            });
          });
        });
      });
    };
  }

  // A scanned TIFF cannot be drawn by the browser, so it becomes a PDF first and then goes through
  // the same OCR job as a scanned PDF (progress, cancel and the empty-result message included).
  function tiffOcr(kind) {
    return function (file, o) {
      return tiffToPdf(file, { quality: 92 }).then(function (r) {
        var f = new File([r.blob], base(file.name) + '.pdf', { type: 'application/pdf' });
        return (kind === 'docx' ? ocrWord : ocrText)(f, o);
      }).then(function (r) {
        r.name = base(file.name) + (kind === 'docx' ? '.ocr.docx' : '.ocr.txt');
        return r;
      });
    };
  }

  function tiffToPdf(file, o) {
    o = o || {};
    var q = (o.quality || 85) / 100;
    return tiffCanvases(file, o.maxDim || 2400, o.onProgress).then(function (canvases) {
      var pages = [], chain = Promise.resolve();
      canvases.forEach(function (c) {
        chain = chain.then(function () {
          return canvasBlob(c, 'image/jpeg', q).then(function (b) {
            return b.arrayBuffer().then(function (ab) {
              var long = Math.max(c.width, c.height);
              var k = 842 / long;
              pages.push({ data: new Uint8Array(ab), w: c.width, h: c.height, pw: c.width * k, ph: c.height * k });
              c.width = 0; c.height = 0;
            });
          });
        });
      });
      return chain.then(function () {
        var blob = buildPdfFromJpegs(pages);
        return { blob: blob, name: base(file.name) + '.pdf', pages: pages.length, note: 'pdf-raster' };
      });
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
    /* an Arabic keyboard types ٠١٢٣٤٥٦٧٨٩, and every other number field in this
       file already goes through normDigits first; the page range did not, so
       "١-٣" came back as an invalid range */
    str = normDigits(String(str == null ? '' : str));
    /* "1 - 3" is how people type a range, and the space split used to cut it into
       "1", "-", "3" before the range pattern below could see it, so a typed range
       with spaces came back as a bad-range error. Close the spaces first. */
    var norm = String(str || '').replace(/(\d)[\s\u00a0]*[-\u2013][\s\u00a0]*(\d)/g, '$1-$2');
    var out = [], parts = norm.split(/[,،\s]+/).filter(Boolean);
    if (!parts.length) throw codedError(MSG_BADRANGE.replace('NUM', max), 'BAD_RANGE');
    parts.forEach(function (part) {
      var m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part);
      if (m) {
        var a = +m[1], b = +m[2];
        if (a > b) { var t = a; a = b; b = t; }
        // A range that starts at 0 would ask pdf-lib for page index -1, and the failure
        // surfaced as "not a valid PDF", which blames the user's file for a typed range.
        if (a < 1) throw badRange(max);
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
        if (!o.perPage && o.perRange) return splitByGroups(file, src, PDFLib, parseRangeGroups(o.ranges, n), o);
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

  /* ---------- password protect and unlock ---------- */
  function loadCrypt() {
    return loadScript('js/pdfcrypt.js').then(function () { return global.PDFCrypt; });
  }
  var MSG_WRONGPW = 'كلمة السر غير صحيحة. لا يمكن فتح الملف بدون الكلمة الصحيحة، وهذا التطبيق لا يحاول تخمينها. / Wrong password. The file cannot be opened without the right one, and this app does not try to guess it.';
  var MSG_ALREADY_OPEN = 'هذا الملف غير محمي بكلمة سر أصلًا. / This file is not password protected.';
  var MSG_NEEDPW = 'اكتب كلمة سر أولًا. / Type a password first.';
  var MSG_PW_FIRST = 'هذا الملف محمي بكلمة سر بالفعل، ولا يمكن تشفيره مرة ثانية قبل فك حمايته. استخدم أداة «إزالة كلمة السر» واكتب كلمته، ثم احمِ النسخة الناتجة من جديد. / This file is already password protected and cannot be encrypted again until it is unlocked. Use "Remove password", type its password, then lock the copy that comes out.';

  function protectPdf(file, o) {
    o = o || {};
    var pw = String(o.password || '');
    if (!pw) return Promise.reject(codedError(MSG_NEEDPW, 'NEED_PW'));
    return Promise.all([loadCrypt(), readBuf(file)]).then(function (r) {
      var bytes = new Uint8Array(r[1]);
      // An already encrypted file is decrypted first, otherwise the new encryption wraps
      // streams that are still encrypted with the old key and the result is unreadable.
      // A file that needs a real user password cannot be decrypted here, so it is refused
      // instead of being wrapped: that output opened with the new password and every page
      // was corrupt.
      var pre = r[0].isEncrypted(bytes)
        ? r[0].unlock(bytes, '').then(function (u) { return (u && u.wasEncrypted) ? u.bytes : bytes; })
          .catch(function () { throw codedError(MSG_PW_FIRST, 'PDF_LOCKED'); })
        : Promise.resolve(bytes);
      return pre.then(function (bytes2) { return r[0].protect(new Uint8Array(bytes2), {
        userPassword: pw,
        ownerPassword: String(o.ownerPassword || pw),
        permissions: typeof o.permissions === 'number' ? o.permissions : -1065,
        aes256: o.level !== 'rc4'
      }); });
    }).then(function (bytes) {
      var blob = blobOf(bytes, 'application/pdf');
      return { blob: blob, name: base(file.name) + '-locked.pdf', note: o.level === 'rc4' ? 'pdf-locked-rc4' : 'pdf-locked', level: o.level === 'rc4' ? 'rc4' : 'aes256', after: blob.size, before: file.size };
    });
  }

  function unlockPdf(file, o) {
    o = o || {};
    // An owner-password-only file has an empty user password, so an empty box is a real attempt.
    var pw = String(o.password || '');
    return Promise.all([loadCrypt(), readBuf(file)]).then(function (r) {
      return r[0].unlock(new Uint8Array(r[1]), pw).then(function (res) {
        if (!res.wasEncrypted) throw codedError(MSG_ALREADY_OPEN, 'NOT_LOCKED');
        return res;
      });
    }).catch(function (e) {
      if (e && e.code === 'WRONGPW') throw codedError(MSG_WRONGPW, 'PDF_WRONGPW');
      if (e && e.code) throw e;
      throw codedError(MSG_BADPDF, 'PDF_INVALID');
    }).then(function (res) {
      var blob = blobOf(res.bytes, 'application/pdf');
      return { blob: blob, name: base(file.name) + '-unlocked.pdf', note: 'pdf-unlocked', after: blob.size, before: file.size, rev: res.revision };
    });
  }

  /* ---------- page numbers and watermark (canvas stamps) ---------- */
  function fontReady() {
    if (!document.fonts || !document.fonts.load) return Promise.resolve();
    return document.fonts.load('700 40px Tajawal').catch(function () {}).then(function () {
      return document.fonts.load('40px Tajawal').catch(function () {});
    });
  }
  function arDigits(str) {
    return String(str).replace(/[0-9]/g, function (d) { return '\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669'[+d]; });
  }
  function textPng(text, opt) {
    opt = opt || {};
    var fs = opt.size || 40, pad = opt.pad == null ? 12 : opt.pad;
    var c = document.createElement('canvas');
    var ctx = c.getContext('2d');
    var font = (opt.weight ? opt.weight + ' ' : '') + fs + 'px ' + (opt.family || 'Tajawal, Tahoma, Arial, sans-serif');
    ctx.font = font;
    var w = Math.ceil(ctx.measureText(text).width) + pad * 2;
    var h = Math.ceil(fs * 1.45) + pad * 2;
    c.width = Math.max(2, w); c.height = Math.max(2, h);
    ctx = c.getContext('2d');
    ctx.font = font;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = opt.color || '#000';
    if (opt.direction) ctx.direction = opt.direction;
    ctx.fillText(text, c.width / 2, c.height / 2);
    if (opt.rotateDeg) {
      var th2 = opt.rotateDeg * Math.PI / 180;
      var side = Math.ceil(Math.sqrt(c.width * c.width + c.height * c.height)) + 2;
      var rot = document.createElement('canvas');
      rot.width = side; rot.height = side;
      var rctx = rot.getContext('2d');
      rctx.translate(side / 2, side / 2);
      rctx.rotate(th2);
      rctx.drawImage(c, -c.width / 2, -c.height / 2);
      c = rot;
    }
    return new Promise(function (res, rej) {
      c.toBlob(function (b) { b ? res({ blob: b, w: c.width, h: c.height }) : rej(new Error('PNG')); }, 'image/png');
    });
  }
  var MSG_PW_OWNER = 'هذا الملف محمي بكلمة سر ولا يمكن فتحه بدونها. استخدم أداة «إزالة كلمة السر» واكتب الكلمة. / This file is password protected and cannot be opened without its password. Use the "Remove password" tool and type it.';
  var wasDecrypted = false;

  // Every pdf-lib based tool goes through here. An encrypted PDF cannot be edited directly:
  // pdf-lib copies encrypted bytes as they are and the saved file comes out corrupt. Files that
  // only carry an owner password (empty user password) are decrypted silently and the work goes on.
  function pdfPagesReady(PDFLib, file) {
    return readBuf(file).then(function (ab) {
      var bytes = new Uint8Array(ab);
      return PDFLib.PDFDocument.load(bytes, { ignoreEncryption: true }).then(function (doc) {
        if (!doc.isEncrypted) return doc;
        return loadCrypt().then(function (C) { return C.unlock(bytes, ''); }).then(function (res) {
          if (!res || !res.wasEncrypted) throw codedError(MSG_PW_OWNER, 'PDF_LOCKED');
          wasDecrypted = true;
          return PDFLib.PDFDocument.load(new Uint8Array(res.bytes), { ignoreEncryption: true });
        }).catch(function (e) {
          if (e && e.code === 'PDF_LOCKED') throw e;
          throw codedError(MSG_PW_OWNER, 'PDF_LOCKED');
        });
      }).then(function (doc) {
        if (!doc || doc.getPageCount() < 1) throw codedError(MSG_BADPDF, 'PDF_INVALID');
        return doc;
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  /* ---------- real text inside the PDF (page numbers, watermark) ----------
     A PNG of the digits cannot be selected, searched or copied, and it puts an
     image on every page. pdf-lib can write real text, but only with an embedded
     font: its own fonts are Latin-1 and have no Arabic. Tajawal is already the
     font of the interface, so the same shapes go into the PDF, and fontkit is
     what pdf-lib uses to turn a string into glyphs. */
  var MSG_FONT_FAIL = 'تعذر تجهيز خط النص، فلم يُكتب الرقم كنص. الخط يُحمّل من الموقع مرة واحدة؛ إن كنت بلا اتصال فاتصل مرة واحدة ثم أعد المحاولة، وإلا أعد تحميل الصفحة. / Could not prepare the text font, so nothing was written as text. The font downloads once from the site: if you are offline, connect once and try again; otherwise reload the page.';
  var MSG_NEED_WM_TEXT = '\u0627\u0643\u062a\u0628 \u0646\u0635 \u0627\u0644\u0639\u0644\u0627\u0645\u0629 \u0627\u0644\u0645\u0627\u0626\u064a\u0629 \u0623\u0648\u0644\u064b\u0627. / Type the watermark text first.';
  var fontBytesCache = {};
  function fontBytes(weight) {
    var key = weight === 'bold' ? 'bold' : 'regular';
    if (fontBytesCache[key]) return fontBytesCache[key];
    var file = key === 'bold' ? 'fonts/tajawal-700.ttf' : 'fonts/tajawal-400.ttf';
    fontBytesCache[key] = fetch(ROOT + file).then(function (r) {
      if (!r.ok) throw new Error('font ' + r.status);
      return r.arrayBuffer();
    }).then(function (ab) { return new Uint8Array(ab); });
    return fontBytesCache[key];
  }
  function pdfFont(PDFLib, doc, weight) {
    var key = weight === 'bold' ? 'bold' : 'regular';
    doc.__ffFonts = doc.__ffFonts || {};
    if (doc.__ffFonts[key]) return Promise.resolve(doc.__ffFonts[key]);
    return Promise.all([loadScript('vendor/fontkit.umd.min.js'), fontBytes(key)]).then(function (r) {
      var fk = global.fontkit;
      if (!fk) throw codedError(MSG_FONT_FAIL, 'FONT_FAIL');
      if (!doc.__ffFk) { doc.registerFontkit(fk); doc.__ffFk = 1; }
      return doc.embedFont(r[1], { subset: true }).then(function (f) { doc.__ffFonts[key] = f; return f; });
    }).catch(function (e) {
      if (e && e.code === 'FONT_FAIL') throw e;
      throw codedError(MSG_FONT_FAIL, 'FONT_FAIL');
    });
  }
  var AR_LETTER = /[\u0621-\u063A\u0641-\u064A\u066E-\u06D3\u06FA-\u06FF\u0750-\u077F\u08A0-\u08FF\uFB50-\uFDFF\uFE70-\uFEFF]/;
  function hasArabicLetters(s) { return AR_LETTER.test(String(s || '')); }
  /* pdf-lib gives the whole string to fontkit, and fontkit's Arabic shaper turns
     a run of digits around: 12 in Arabic-Indic digits comes out reversed. Arabic
     words have to be drawn as one run or the letters do not join, so the string
     is cut into runs here: Arabic runs go in whole, digits and punctuation one
     character at a time. */
  function textRuns(s) {
    var out = [], cur = null;
    for (var i = 0; i < s.length; i++) {
      var ch = s.charAt(i);
      var kind = AR_LETTER.test(ch) ? 'a' : 'o';
      if (!cur || cur.kind !== kind) { cur = { kind: kind, text: '' }; out.push(cur); }
      cur.text += ch;
    }
    return out;
  }
  function charWidth(font, ch, size) {
    try { return font.widthOfTextAtSize(ch, size); } catch (e) { return size * 0.5; }
  }
  function runWidth(font, run, size) {
    if (run.kind === 'a') {
      try { return font.widthOfTextAtSize(run.text, size); } catch (e) { return size * 0.5 * run.text.length; }
    }
    var w = 0;
    for (var i = 0; i < run.text.length; i++) w += charWidth(font, run.text.charAt(i), size);
    return w;
  }
  function measureRich(font, text, size) {
    return textRuns(text).reduce(function (a, r) { return a + runWidth(font, r, size); }, 0);
  }
  function drawRichText(page, text, o) {
    var font = o.font, size = o.size, rot = o.rotate || 0;
    /* With no digits in it the whole string can go in one piece: fontkit shapes
       it and orders it correctly, and the words stay words when the text is
       copied out. Digits are the only reason to cut a string into runs. */
    if (!/[0-9\u0660-\u0669\u06F0-\u06F9]/.test(text)) {
      var only = { x: o.x, y: o.y, size: size, font: font, color: o.color, opacity: o.opacity == null ? 1 : o.opacity, rotate: o.PDFLib.degrees(rot) };
      if (o.align === 'center') only.x = o.x - measureRich(font, text, size) / 2;
      else if (o.align === 'right') only.x = o.x - measureRich(font, text, size);
      page.drawText(text, only);
      return;
    }
    var runs = textRuns(text);
    var widths = runs.map(function (r) { return runWidth(font, r, size); });
    var total = widths.reduce(function (a, b) { return a + b; }, 0);
    var startX = o.x;
    if (o.align === 'center') startX = o.x - total / 2;
    else if (o.align === 'right') startX = o.x - total;
    var a = rot * Math.PI / 180;
    function place(px, py) {
      if (!rot) return { x: px, y: py };
      var dx = px - o.x, dy = py - o.y;
      return { x: o.x + dx * Math.cos(a) - dy * Math.sin(a), y: o.y + dx * Math.sin(a) + dy * Math.cos(a) };
    }
    var order = runs.map(function (r, i) { return i; });
    if (hasArabicLetters(text)) order.reverse();
    var cursor = startX;
    order.forEach(function (i) {
      var run = runs[i], pos = place(cursor, o.y);
      if (run.kind === 'a') {
        page.drawText(run.text, { x: pos.x, y: pos.y, size: size, font: font, color: o.color, opacity: o.opacity == null ? 1 : o.opacity, rotate: o.PDFLib.degrees(rot) });
      } else {
        var cx = cursor;
        for (var k = 0; k < run.text.length; k++) {
          var ch = run.text.charAt(k);
          var p2 = place(cx, o.y);
          page.drawText(ch, { x: p2.x, y: p2.y, size: size, font: font, color: o.color, opacity: o.opacity == null ? 1 : o.opacity, rotate: o.PDFLib.degrees(rot) });
          cx += charWidth(font, ch, size);
        }
      }
      cursor += widths[i];
    });
  }

  function addPageNumbers(file, o) {
    o = o || {};
    var pos = o.position || 'bottom-center';
    var start = (o.start === '' || o.start == null) ? 1 : Math.max(0, +o.start || 0);
    var style = o.style || 'n';           // n, n-of-total, dash
    var arabic = !!o.arabicDigits;
    var size = Math.max(8, Math.min(36, +o.size || 12));
    return loadPdfLib().then(function (PDFLib) {
      return pdfPagesReady(PDFLib, file).then(function (doc) {
        return pdfFont(PDFLib, doc, 'regular').then(function (font) {
          var pages = doc.getPages();
          var total = start + pages.length - 1;
          var color = PDFLib.rgb(0.2, 0.2, 0.2);
          var margin = 24;
          pages.forEach(function (page, idx) {
            var n = start + idx;
            var label = style === 'n-of-total' ? n + ' / ' + total : style === 'dash' ? '- ' + n + ' -' : String(n);
            if (arabic) label = arDigits(label);
            var w = measureRich(font, label, size);
            var pw = page.getWidth(), ph = page.getHeight();
            var x = pos.indexOf('left') >= 0 ? margin : pos.indexOf('right') >= 0 ? pw - w - margin : (pw - w) / 2;
            var y = pos.indexOf('top') === 0 ? ph - size - margin : margin;
            drawRichText(page, label, { x: x, y: y, size: size, font: font, color: color, PDFLib: PDFLib });
          });
          return doc.save().then(function (bytes) {
            var blob = blobOf(bytes, 'application/pdf');
            return { blob: blob, name: base(file.name) + '-numbered.pdf', note: 'pdf-numbers', pages: pages.length, after: blob.size, before: file.size };
          });
        });
      });
    });
  }
  function addWatermark(file, o) {
    o = o || {};
    var text = String(o.text || '').trim();
    if (!text) return Promise.reject(codedError(MSG_NEED_WM_TEXT, 'NEED_TEXT'));
    var opacity = Math.max(0.05, Math.min(0.6, o.opacity == null ? 0.18 : +o.opacity));
    var size = Math.max(12, Math.min(120, o.size || 48));
    var angle = 45;
    return loadPdfLib().then(function (PDFLib) {
      return pdfPagesReady(PDFLib, file).then(function (doc) {
        return pdfFont(PDFLib, doc, 'bold').then(function (font) {
          var black = PDFLib.rgb(0, 0, 0);
          doc.getPages().forEach(function (page) {
            var pw = page.getWidth(), ph = page.getHeight();
            var diag = Math.sqrt(pw * pw + ph * ph);
            /* A long watermark has to fit across the page, so the size gives way
               rather than the text running off both edges. */
            var w = measureRich(font, text, size);
            if (w > diag * 0.8) {
              size = Math.max(8, size * (diag * 0.8) / w);
              w = measureRich(font, text, size);
            }
            var a = angle * Math.PI / 180;
            var ux = Math.cos(a), uy = Math.sin(a), vx = -Math.sin(a), vy = Math.cos(a);
            var cx = pw / 2, cy = ph / 2;
            var hw = w / 2, hh = size * 0.35;
            var x = cx - hw * ux - hh * vx;
            var y = cy - hw * uy - hh * vy;
            drawRichText(page, text, { x: x, y: y, size: size, font: font, color: black, opacity: opacity, rotate: angle, PDFLib: PDFLib });
          });
          return doc.save().then(function (bytes) {
            var blob = blobOf(bytes, 'application/pdf');
            return { blob: blob, name: base(file.name) + '-watermark.pdf', note: 'pdf-watermark', pages: doc.getPageCount(), after: blob.size, before: file.size };
          });
        });
      });
    });
  }
  /* ---------- signing and forms ---------- */
  var MSG_NEED_SIGN = 'أنشئ التوقيع أولًا (ارسمه أو اكتبه) ثم اضغط الزر. / Create the signature first (draw it or type it), then press the button.';
  var MSG_NO_FIELDS = 'هذا الملف لا يحتوي على حقول نموذج قابلة للتعبئة، فلا يوجد ما يُملأ. لو كان النموذج صورة ممسوحة ضوئيًا فلا يمكن تعبئته هنا؛ املأه يدويًا أو استخدم نسخة فيها حقول حقيقية. / This file has no fillable form fields, so there is nothing to fill. If the form is a scanned image it cannot be filled here: fill it by hand, or use a version that has real fields.';

  function isAsciiText(v) { return /^[\x20-\x7E\t\r\n]*$/.test(String(v)); }

  function fieldKind(L, f) {
    if (L.PDFTextField && f instanceof L.PDFTextField) return 'text';
    if (L.PDFCheckBox && f instanceof L.PDFCheckBox) return 'check';
    if (L.PDFRadioGroup && f instanceof L.PDFRadioGroup) return 'radio';
    if (L.PDFDropdown && f instanceof L.PDFDropdown) return 'dropdown';
    if (L.PDFOptionList && f instanceof L.PDFOptionList) return 'optionlist';
    return 'other';
  }

  // One page of a PDF as a PNG the page can show, for placing things on it.
  function pagePreview(file, index, maxWidth) {
    return openPdf(file).then(function (pdf) {
      var n = Math.max(1, Math.min(pdf.numPages, (index || 0) + 1));
      return pdf.getPage(n).then(function (page) {
        var b0 = page.getViewport({ scale: 1 });
        var scale = Math.min(3, Math.max(0.5, (maxWidth || 620) / b0.width));
        var vp = page.getViewport({ scale: scale });
        var c = document.createElement('canvas');
        c.width = Math.round(vp.width); c.height = Math.round(vp.height);
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        return page.render({ canvasContext: ctx, viewport: vp, intent: 'print' }).promise.then(function () {
          var out = { dataUrl: c.toDataURL('image/png'), width: c.width, height: c.height, pageWidth: b0.width, pageHeight: b0.height, pages: pdf.numPages, page: n };
          c.width = 0; c.height = 0;
          return out;
        });
      });
    });
  }

  function signPdf(file, o) {
    o = o || {};
    if (!o.png) return Promise.reject(codedError(MSG_NEED_SIGN, 'NEED_SIGN'));
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      var PDFLib = r[0];
      return pdfPagesReady(PDFLib, file).then(function (doc) {
        var pages = doc.getPages();
        /* o.pages signs several pages with the same placement; without it the
           tool signs the one page that is on screen. */
        var want = (o.pages && o.pages.length)
          ? o.pages.map(function (i) { return Math.round(+i); }).filter(function (i) { return i >= 0 && i < pages.length; })
          : [Math.max(0, Math.min(pages.length - 1, o.page || 0))];
        if (!want.length) want = [Math.max(0, Math.min(pages.length - 1, o.page || 0))];
        return doc.embedPng(new Uint8Array(o.png)).then(function (img) {
          var rect = o.rect || { x: 0.6, y: 0.75, w: 0.25, h: 0.08 };
          // Keep the signature's own proportions inside the chosen box, centred, so it is never stretched.
          var ar = (img.width && img.height) ? img.width / img.height : 4;
          want.forEach(function (idx) {
            var page = pages[idx];
            var pw = page.getWidth(), ph = page.getHeight();
            var boxW = rect.w * pw, boxH = rect.h * ph;
            var w = boxW, h = w / ar;
            if (h > boxH) { h = boxH; w = h * ar; }
            var x = rect.x * pw + (boxW - w) / 2;
            var y = ph - (rect.y * ph) - boxH + (boxH - h) / 2;
            page.drawImage(img, { x: x, y: y, width: w, height: h });
          });
          return doc.save().then(function (bytes) {
            var blob = blobOf(bytes, 'application/pdf');
            return { blob: blob, name: base(file.name) + '-signed.pdf', note: 'pdf-signed', pages: pages.length, signed: want.length, page: want[0] + 1, after: blob.size, before: file.size };
          });
        });
      });
    });
  }

  function formFields(file) {
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      return pdfPagesReady(r[0], file).then(function (doc) {
        var L = r[0];
        /* pdf-lib drops the XFA layer the first time the form is touched, so the
           question has to be asked before getForm() is called. */
        var xfa = false;
        try {
          var af0 = doc.catalog.lookupMaybe(L.PDFName.of('AcroForm'), L.PDFDict);
          xfa = !!(af0 && af0.get(L.PDFName.of('XFA')));
        } catch (e) { xfa = false; }
        var form = doc.getForm();
        /* A form field's name is often a path ("topmostSubform[0].Page1[0].f1_01[0]").
           What people recognise is the description the form author wrote (the
           tooltip, /TU), or the short name at the end of the path, so that is what
           the panel shows. The tooltip is sometimes a hex string, so it is decoded
           rather than read as plain text. */
        function pdfText(obj) {
          if (!obj) return '';
          var v = obj;
          try { if (v && v.constructor && v.constructor.name === 'PDFRef') v = doc.context.lookup(v); } catch (e) {}
          try { if (v && v.decodeText) return String(v.decodeText()); } catch (e) {}
          try { return v && v.asString ? String(v.asString()) : ''; } catch (e) { return ''; }
        }
        function fieldLabel(f) {
          var full = f.getName() || '';
          var alt = '';
          try {
            var dict = f.acroField && f.acroField.dict;
            if (dict) alt = pdfText(dict.get(L.PDFName.of('TU'))) || pdfText(dict.get(L.PDFName.of('TM')));
            if (!alt && f.acroField && f.acroField.getWidgets) {
              var ws = f.acroField.getWidgets();
              for (var wi = 0; wi < ws.length && !alt; wi++) {
                try { alt = pdfText(ws[wi].dict.get(L.PDFName.of('TU'))); } catch (e2) {}
              }
            }
          } catch (e) { alt = ''; }
          if (alt.trim()) return alt.trim();
          var part = full.split('.').pop() || full;
          return part.replace(/\[\d+\]$/, '') || full;
        }
        var fields = form.getFields().map(function (f) {
          var t = fieldKind(L, f);
          var info = { name: f.getName(), label: fieldLabel(f), type: t, value: '', options: null, multiline: false };
          try {
            if (t === 'text') { info.value = f.getText() || ''; info.multiline = f.isMultiline(); }
            else if (t === 'check') { info.value = f.isChecked(); }
            else if (t === 'radio') { info.options = f.getOptions() || []; info.value = f.getSelected() || ''; }
            else if (t === 'dropdown' || t === 'optionlist') { info.options = f.getOptions() || []; var sel = f.getSelected(); info.value = (sel && sel[0]) || ''; }
          } catch (e) { info.error = true; }
          return info;
        });
        return { count: fields.length, fields: fields, pages: doc.getPageCount(), xfa: xfa };
      });
    });
  }

  function fillForm(file, o) {
    o = o || {};
    var vals = o.values || {};
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      var PDFLib = r[0];
      return pdfPagesReady(PDFLib, file).then(function (doc) {
        var form = doc.getForm();
        var pending = [], drawn = [], applied = 0, failed = [];
        form.getFields().forEach(function (f) {
          var name = f.getName();
          if (!(name in vals)) return;
          var v = vals[name], t = fieldKind(PDFLib, f);
          try {
            if (t === 'text') {
              var txt = String(v == null ? '' : v);
              // The form posts every field it shows, so an untouched box arrives as an empty
              // value. Writing it back changed nothing but still counted as a filled field,
              // and a form where only Arabic was typed said "0 fields filled".
              var cur = '';
              try { cur = f.getText() || ''; } catch (e) {}
              if (txt === cur) return;
              if (!txt) { f.setText(''); applied++; return; }
              if (isAsciiText(txt)) { f.setText(txt); applied++; }
              else {
                // Resolve the widget rectangle now: flattening removes the field afterwards.
                var w0 = null, rc = null;
                try { w0 = (f.acroField.getWidgets() || [])[0] || null; if (w0) rc = w0.getRectangle(); } catch (e) {}
                pending.push({ field: f, text: txt, rect: rc, widget: w0 });
              }
            } else if (t === 'check') {
              var on = !!v, was = false;
              try { was = f.isChecked(); } catch (e) {}
              if (on === was) return;
              if (on) f.check(); else f.uncheck();
              applied++;
            } else if (t === 'radio') {
              if (v) { f.select(String(v)); applied++; }
            } else if (t === 'dropdown' || t === 'optionlist') {
              if (v) { f.select(String(v)); applied++; }
            }
          } catch (e) { failed.push(name); }
        });
        try { form.updateFieldAppearances(); } catch (e) {}
        // Flatten first: a widget annotation paints over the page, so an image drawn
        // underneath it would be hidden. After flattening the box is part of the page.
        var flattened = false;
        try { form.flatten(); flattened = true; } catch (e) {}
        var pages = doc.getPages();
        var chain = Promise.resolve();
        // A PDF form field cannot carry shaped Arabic from the browser, so those values are
        // drawn on the page as an image instead: the visible text is correct and right to left.
        pending.forEach(function (p) {
          chain = chain.then(function () {
            if (!p.rect) return;
            var rect = p.rect, ref = null;
            try { ref = p.widget.P(); } catch (e) {}
            var page = pages.filter(function (pg) { return pg.ref === ref; })[0] || pages[0];
            return textPng(p.text, { size: 40, color: '#111111', pad: 6, direction: 'rtl' }).then(function (img) {
              return readBlob(img.blob).then(function (buf) {
                return doc.embedPng(new Uint8Array(buf)).then(function (png) {
                  var maxW = Math.max(4, rect.width - 6), maxH = Math.max(4, rect.height * 0.8);
                  var scale = Math.min(maxW / img.w, maxH / img.h);
                  var dw = img.w * scale, dh = img.h * scale;
                  page.drawImage(png, {
                    x: rect.x + rect.width - dw - 3,
                    y: rect.y + (rect.height - dh) / 2,
                    width: dw, height: dh
                  });
                  drawn.push(p.field.getName());
                });
              });
            });
          });
        });
        return chain.then(function () { return doc.save(); }).then(function (bytes) {
          var blob = blobOf(bytes, 'application/pdf');
          return {
            blob: blob, name: base(file.name) + '-filled.pdf',
            note: drawn.length ? 'pdf-filled-drawn' : 'pdf-filled',
            filled: applied + drawn.length, drawn: drawn, failed: failed,
            after: blob.size, before: file.size, flattened: flattened
          };
        });
      });
    });
  }

  function readBlob(b) {
    return new Response(b).arrayBuffer().then(function (ab) { return new Uint8Array(ab); });
  }


  function compressPdf(file, o) {
    o = o || {};
    return rasterPages(file, { quality: o.quality || 70, maxDim: o.maxDim || 1600, onProgress: o.onProgress }).then(function (pages) {
      var blob = buildPdfFromJpegs(pages);
      /* Rasterising a short text PDF can come out bigger than the source and lose
         its text layer. Handing that back is a worse file than the one that went
         in, so return the original untouched and say so. */
      if (blob.size >= file.size) {
        return { blob: file, name: file.name, note: 'pdf-no-gain', before: file.size, after: file.size, pages: pages.length };
      }
      return { blob: blob, name: base(file.name) + '-compressed.pdf', note: 'pdf-raster', before: file.size, after: blob.size, pages: pages.length };
    });
  }
  var R = {};
  function add(from, to, label, fn) { (R[from] = R[from] || []).push({ to: to, label: label, fn: fn }); }

  add('pdf', 'txt', 'TXT', pdfToText);
  add('pdf', 'docx', 'Word', pdfToWord);
  add('pdf', 'xlsx', 'Excel', pdfToExcel);
  add('pdf', 'ocr-txt', 'TXT (OCR)', ocrText);
  add('pdf', 'ocr-docx', 'Word (OCR)', ocrWord);
  add('pdf', 'png', 'PNG', pdfToImages('png'));
  add('pdf', 'jpg', 'JPG', pdfToImages('jpg'));

  ['odt'].forEach(function (e) { add(e, 'pdf', 'PDF', odtToPdf); add(e, 'txt', 'TXT', odtToText); });
  ['rtf'].forEach(function (e) { add(e, 'pdf', 'PDF', rtfToPdf); add(e, 'txt', 'TXT', rtfToText); });

  ['tif', 'tiff'].forEach(function (e) {
    add(e, 'pdf', 'PDF', tiffToPdf);
    add(e, 'jpg', 'JPG', tiffToImages('jpg'));
    add(e, 'png', 'PNG', tiffToImages('png'));
    add(e, 'ocr-txt', 'TXT (OCR)', tiffOcr('txt'));
    add(e, 'ocr-docx', 'Word (OCR)', tiffOcr('docx'));
  });

  add('docx', 'pdf', 'PDF', docxToPdf);
  add('docx', 'txt', 'TXT', docxToText);
  add('docx', 'html', 'HTML', docxToHtml);
  add('docx', 'md', 'Markdown', docxToMd);

  ['xlsx', 'xls'].forEach(function (e) { add(e, 'pdf', 'PDF', sheetToPdf); });
  add('csv', 'pdf', 'PDF', sheetToPdf);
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


  /* ---------- PowerPoint (.pptx) ---------- */
  var MSG_BADPPTX = 'هذا الملف ليس عرض PowerPoint صالحًا (تالف أو امتداده خاطئ). جرّب فتحه في PowerPoint أو استخدم الملف الأصلي. / This file is not a valid PowerPoint presentation (damaged, or the extension is wrong). Try opening it in PowerPoint, or use the original file.';
  var EMU_PX = 9525, EMU_PT = 12700;
  var PPT_SCHEME = { bg1: '#ffffff', tx1: '#000000', bg2: '#eeeeee', tx2: '#1f1f1f', lt1: '#ffffff', dk1: '#000000', lt2: '#e7e6e6', dk2: '#44546a', accent1: '#4472c4', accent2: '#ed7d31', accent3: '#a5a5a5', accent4: '#ffc000', accent5: '#5b9bd5', accent6: '#70ad47', hlink: '#0563c1', folHlink: '#954f72' };
  function pptB64(bytes) {
    var s = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return btoa(s);
  }
  function pptColor(el) {
    if (!el) return null;
    var c = el.getElementsByTagName('a:srgbClr')[0];
    if (c) return '#' + c.getAttribute('val');
    var sc = el.getElementsByTagName('a:schemeClr')[0];
    if (sc) {
      var base = PPT_SCHEME[sc.getAttribute('val')];
      if (!base) return null;
      var tint = sc.getElementsByTagName('a:tint')[0];
      var sh = sc.getElementsByTagName('a:shade')[0];
      var lm = sc.getElementsByTagName('a:lumMod')[0], lo = sc.getElementsByTagName('a:lumOff')[0];
      var r = parseInt(base.substr(1, 2), 16), g = parseInt(base.substr(3, 2), 16), b = parseInt(base.substr(5, 2), 16);
      function hx(v) { var h = Math.round(Math.max(0, Math.min(255, v))).toString(16); return h.length < 2 ? '0' + h : h; }
      if (tint) {
        var t = (+tint.getAttribute('val')) / 100000;
        return '#' + [r, g, b].map(function (c) { return hx(c * (1 - t) + 255 * t); }).join('');
      }
      if (sh) {
        var k = (+sh.getAttribute('val')) / 100000;
        return '#' + [r, g, b].map(function (c) { return hx(c * k); }).join('');
      }
      if (lm || lo) {
        var mod = lm ? (+lm.getAttribute('val')) / 100000 : 1, off = lo ? (+lo.getAttribute('val')) / 100000 : 0;
        return '#' + [r, g, b].map(function (c) { return hx(c * mod + 255 * off); }).join('');
      }
      return base;
    }
    return null;
  }
  function pptTxStyles(xml) {
    var r = { title: [], body: [], other: [] };
    if (!xml) return r;
    var d = new DOMParser().parseFromString(xml, 'application/xml');
    ['title', 'body', 'other'].forEach(function (k) {
      var st = d.getElementsByTagName('p:' + k + 'Style')[0];
      if (!st) return;
      for (var lv = 1; lv <= 9; lv++) {
        var lp = st.getElementsByTagName('a:lvl' + lv + 'pPr')[0];
        if (!lp) { r[k].push(null); continue; }
        var dr = lp.getElementsByTagName('a:defRPr')[0];
        var bu = lp.getElementsByTagName('a:buChar')[0];
        r[k].push({
          algn: lp.getAttribute('algn'),
          sz: dr && dr.getAttribute('sz') ? +dr.getAttribute('sz') : null,
          color: dr ? pptColor(dr.getElementsByTagName('a:solidFill')[0]) : null,
          bullet: bu ? (bu.getAttribute('char') || '\u2022') : null,
          noBullet: !!lp.getElementsByTagName('a:buNone')[0]
        });
      }
    });
    return r;
  }
  function pptParaHtml(p, out, def) {
    var pPr = p.getElementsByTagName('a:pPr')[0];
    var algn = pPr && pPr.getAttribute('algn');
    var rtl = !!(pPr && pPr.getAttribute('rtl') === '1');
    var lvl = pPr && pPr.getAttribute('lvl') ? +pPr.getAttribute('lvl') : 0;
    var bullet = '', bset = false;
    if (pPr) {
      var bu = pPr.getElementsByTagName('a:buChar')[0];
      if (bu) { bullet = bu.getAttribute('char') || '\u2022'; bset = true; }
      else if (pPr.getElementsByTagName('a:buAutoNum')[0]) { bullet = '\u2022'; bset = true; }
      if (pPr.getElementsByTagName('a:buNone')[0]) { bullet = ''; bset = true; }
    }
    if (!bset && def && def.bullet) bullet = lvl >= 1 ? '\u2013' : def.bullet;
    var runs = p.getElementsByTagName('a:r'), html = '', text = '';
    for (var i = 0; i < runs.length; i++) {
      var r = runs[i], t = r.getElementsByTagName('a:t')[0];
      if (!t) continue;
      var rPr = r.getElementsByTagName('a:rPr')[0], st = [];
      var sz = rPr && rPr.getAttribute('sz') ? +rPr.getAttribute('sz') : (def && def.sz ? def.sz : 1800);
      st.push('font-size:' + sz / 75 + 'px');
      if (rPr) {
        if (rPr.getAttribute('b') === '1') st.push('font-weight:700');
        if (rPr.getAttribute('i') === '1') st.push('font-style:italic');
        if (rPr.getAttribute('u') && rPr.getAttribute('u') !== 'none') st.push('text-decoration:underline');
      }
      var col = rPr ? pptColor(rPr.getElementsByTagName('a:solidFill')[0]) : null;
      if (col) st.push('color:' + col);
      else if (def && def.color) st.push('color:' + def.color);
      var tx = t.textContent;
      text += tx;
      html += st.length ? '<span style="' + st.join(';') + '">' + esc(tx) + '</span>' : esc(tx);
    }
    if (!text) return '';
    if (bullet) {
      out.bullets = (out.bullets || 0) + 1;
      html = '<span class="pb">' + bullet + '</span>' + html;
    }
    var dir = rtl ? 'rtl' : 'ltr';
    var da = algn || (def && def.algn);
    var ta = da === 'ctr' ? 'center' : da === 'r' ? 'right' : da === 'just' ? 'justify' : da === 'l' ? 'left' : (rtl ? 'right' : 'left');
    return '<p dir="' + dir + '" style="text-align:' + ta + ';margin:0;padding-' + (dir === 'rtl' ? 'right' : 'left') + ':' + (lvl * 18) + 'px">' + html + '</p>';
  }
  function pptTextHtml(txBody, out, def) {
    if (!txBody) return '';
    var bodyPr = txBody.getElementsByTagName('a:bodyPr')[0];
    var anchor = (bodyPr && bodyPr.getAttribute('anchor')) || (def && def.anchor);
    var paras = txBody.getElementsByTagName('a:p'), inner = '';
    for (var i = 0; i < paras.length; i++) inner += pptParaHtml(paras[i], out, def);
    if (!inner) return '';
    var just = anchor === 'ctr' ? 'center' : anchor === 'b' ? 'flex-end' : 'flex-start';
    return '<div class="ptx" style="justify-content:' + just + '">' + inner + '</div>';
  }
  function pptxToPdf(file, o) {
    return libs.zip().then(function () { return readBuf(file); }).then(function (ab) {
      var zip;
      try { zip = fflate.unzipSync(new Uint8Array(ab)); }
      catch (e) { throw codedError(MSG_BADPPTX, 'PPTX_INVALID'); }
      function zt(n) { return zip[n] ? fflate.strFromU8(zip[n]) : null; }
      function relsFor(path) {
        var dir = path.replace(/[^\/]+$/, ''), base = path.split('/').pop();
        var raw = zt(dir + '_rels/' + base + '.rels') || '', map = {};
        raw.replace(/<Relationship\b[^>]*>/g, function (m) {
          var id = /Id="([^"]+)"/.exec(m), t = /Target="([^"]+)"/.exec(m);
          if (id && t) {
            var tg = t[1];
            if (tg.charAt(0) === '/') tg = tg.slice(1);
            else if (tg.indexOf('../') === 0) tg = 'ppt/' + tg.slice(3);
            else tg = dir + tg;
            map[id[1]] = tg;
          }
          return m;
        });
        return map;
      }
      function phMap(xml) {
        var map = {};
        if (!xml) return map;
        var d = new DOMParser().parseFromString(xml, 'application/xml');
        var sps = d.getElementsByTagName('p:sp');
        for (var i = 0; i < sps.length; i++) {
          var sp = sps[i], ph = sp.getElementsByTagName('p:ph')[0];
          if (!ph) continue;
          var key = (ph.getAttribute('type') || 'body') + '|' + (ph.getAttribute('idx') || '0');
          var spPr = sp.getElementsByTagName('p:spPr')[0];
          var off = spPr ? spPr.getElementsByTagName('a:off')[0] : null;
          var ext = spPr ? spPr.getElementsByTagName('a:ext')[0] : null;
          var lvl = sp.getElementsByTagName('a:lvl1pPr')[0];
          var def = lvl ? lvl.getElementsByTagName('a:defRPr')[0] : null;
          var bodyPr = sp.getElementsByTagName('a:bodyPr')[0];
          map[key] = {
            x: off ? (+off.getAttribute('x')) / EMU_PX : null, y: off ? (+off.getAttribute('y')) / EMU_PX : null,
            w: ext ? (+ext.getAttribute('cx')) / EMU_PX : null, h: ext ? (+ext.getAttribute('cy')) / EMU_PX : null,
            sz: def && def.getAttribute('sz') ? +def.getAttribute('sz') : null,
            algn: lvl ? lvl.getAttribute('algn') : null,
            anchor: bodyPr ? bodyPr.getAttribute('anchor') : null,
            color: def ? pptColor(def.getElementsByTagName('a:solidFill')[0]) : null,
            bullet: lvl && lvl.getElementsByTagName('a:buChar')[0] ? (lvl.getElementsByTagName('a:buChar')[0].getAttribute('char') || '\u2022') : null,
            noBullet: !!(lvl && lvl.getElementsByTagName('a:buNone')[0])
          };
        }
        return map;
      }
      var DEF_SZ = { ctrTitle: 4400, title: 4400, subTitle: 3200, body: 2800, obj: 2800, tx: 1800 };
      var pres = zt('ppt/presentation.xml');
      if (!pres) throw codedError(MSG_BADPPTX, 'PPTX_INVALID');
      var prels = relsFor('ppt/presentation.xml');
      var m = /<p:sldSz[^>]*cx="(\d+)"[^>]*cy="(\d+)"/.exec(pres);
      var SW = m ? +m[1] : 9144000, SH = m ? +m[2] : 6858000;
      var order = [], lst = /<p:sldIdLst>([\s\S]*?)<\/p:sldIdLst>/.exec(pres);
      if (lst) lst[1].replace(/<p:sldId[^>]*r:id="([^"]+)"/g, function (mm, id) { if (prels[id]) order.push(prels[id]); return mm; });
      if (!order.length) {
        order = Object.keys(zip).filter(function (k) { return /^ppt\/slides\/slide\d+\.xml$/.test(k); })
          .sort(function (a, b) { return (+a.replace(/\D+/g, '')) - (+b.replace(/\D+/g, '')); });
      }
      if (!order.length) throw codedError(MSG_BADPPTX, 'PPTX_INVALID');
      var masterXml = '';
      (function () {
        Object.keys(prels).forEach(function (id) { if (/slideMaster\d+\.xml$/.test(prels[id])) masterXml = zt(prels[id]) || masterXml; });
      })();
      var masterMap = phMap(masterXml);
      var masterTx = pptTxStyles(masterXml);
      var stats = { slides: order.length, charts: 0, chartsDrawn: 0, smartart: 0, media: 0, notes: 0, anims: 0, other: 0, images: 0, tables: 0 };
      var PPC = ['#4472c4', '#ed7d31', '#a5a5a5', '#ffc000', '#5b9bd5', '#70ad47', '#264478', '#9e480e', '#636363', '#997300'];
      function chartCachePts(ref) {
        if (!ref) return [];
        var cache = ref.getElementsByTagName('c:strCache')[0] || ref.getElementsByTagName('c:numCache')[0];
        if (!cache) return [];
        var out = [], ps = cache.getElementsByTagName('c:pt');
        for (var i = 0; i < ps.length; i++) {
          var v = ps[i].getElementsByTagName('c:v')[0];
          out.push(v ? v.textContent : '');
        }
        return out;
      }
      function chartSeries(el) {
        var ss = el.getElementsByTagName('c:ser'), out = [];
        for (var i = 0; i < ss.length; i++) {
          var se = ss[i];
          var txRef = se.getElementsByTagName('c:tx')[0];
          var name = '';
          if (txRef) {
            var sv = txRef.getElementsByTagName('c:v')[0];
            var np = chartCachePts(txRef.getElementsByTagName('c:strRef')[0]);
            name = sv ? sv.textContent : (np[0] || '');
          }
          var catEl = se.getElementsByTagName('c:cat')[0];
          var cats = catEl ? chartCachePts(catEl.getElementsByTagName('c:strRef')[0] || catEl.getElementsByTagName('c:numRef')[0]) : [];
          var valEl = se.getElementsByTagName('c:val')[0] || se.getElementsByTagName('c:yVal')[0];
          var vals = valEl ? chartCachePts(valEl.getElementsByTagName('c:numRef')[0] || valEl.getElementsByTagName('c:numLit')[0]) : [];
          var spPr = se.getElementsByTagName('c:spPr')[0];
          var col = spPr ? pptColor(spPr.getElementsByTagName('a:solidFill')[0]) : null;
          var nums = [];
          for (var k = 0; k < vals.length; k++) { var n = parseFloat(vals[k]); nums.push(isFinite(n) ? n : 0); }
          out.push({ name: name, cats: cats, vals: nums, color: col || PPC[i % PPC.length] });
        }
        return out;
      }
      function chartSvg(el) {
        var cd = el.getElementsByTagName('a:graphicData')[0];
        var cref = cd ? cd.getElementsByTagName('c:chart')[0] : null;
        var rid = cref && (cref.getAttribute('r:id') || cref.getAttribute('r:embed'));
        return rid || null;
      }
      function renderChart(gf, srels, g) {
        var rid = chartSvg(gf);
        var path = rid && srels[rid];
        if (!path || !zip[path]) return null;
        var xml = zt(path);
        if (!xml) return null;
        var d = new DOMParser().parseFromString(xml, 'application/xml');
        var plot = d.getElementsByTagName('c:plotArea')[0];
        if (!plot) return null;
        var kind = '', host = null;
        ['c:barChart', 'c:lineChart', 'c:pieChart', 'c:areaChart', 'c:doughnutChart'].forEach(function (t) {
          if (!host && plot.getElementsByTagName(t)[0]) { host = plot.getElementsByTagName(t)[0]; kind = t; }
        });
        if (!host) return null;
        var ser = chartSeries(host);
        if (!ser.length || !ser[0].vals.length) return null;
        var titleEl = d.getElementsByTagName('c:title')[0];
        var title = '';
        if (titleEl) {
          var ts = titleEl.getElementsByTagName('a:t');
          for (var i = 0; i < ts.length; i++) title += ts[i].textContent;
        }
        var dirBar = (host.getElementsByTagName('c:barDir')[0] || {}).getAttribute ? (host.getElementsByTagName('c:barDir')[0].getAttribute('val') || 'col') : 'col';
        var W = 640, H = 400, L = 62, R = 16, T = title ? 40 : 16, B = 54;
        var pw = W - L - R, phh = H - T - B;
        var out = [];
        var fam = 'Tahoma,Arial,sans-serif';
        function esc2(t) { return String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
        if (title) out.push('<text x="' + (W / 2) + '" y="24" text-anchor="middle" font-family="' + fam + '" font-size="19" font-weight="700" fill="#404040">' + esc2(title) + '</text>');
        var isPie = kind === 'c:pieChart' || kind === 'c:doughnutChart';
        if (isPie) {
          var vals = ser[0].vals, cats = ser[0].cats;
          var tot = vals.reduce(function (a, b) { return a + Math.abs(b); }, 0) || 1;
          var cx = W / 2, cy = T + phh / 2, rad = Math.min(pw, phh) / 2 - 10, ang = -Math.PI / 2;
          for (var i = 0; i < vals.length; i++) {
            var frac = Math.abs(vals[i]) / tot, a2 = ang + frac * Math.PI * 2;
            var x1 = cx + rad * Math.cos(ang), y1 = cy + rad * Math.sin(ang);
            var x2 = cx + rad * Math.cos(a2), y2 = cy + rad * Math.sin(a2);
            var large = frac > 0.5 ? 1 : 0;
            var col = ser[0].color ? (i === 0 ? ser[0].color : PPC[i % PPC.length]) : PPC[i % PPC.length];
            if (frac >= 0.999) out.push('<circle cx="' + cx + '" cy="' + cy + '" r="' + rad + '" fill="' + col + '"/>');
            else out.push('<path d="M' + cx + ' ' + cy + ' L' + x1.toFixed(1) + ' ' + y1.toFixed(1) + ' A' + rad + ' ' + rad + ' 0 ' + large + ' 1 ' + x2.toFixed(1) + ' ' + y2.toFixed(1) + ' Z" fill="' + col + '" stroke="#fff" stroke-width="1.5"/>');
            var mid = (ang + a2) / 2, lx = cx + (rad * 0.62) * Math.cos(mid), ly = cy + (rad * 0.62) * Math.sin(mid);
            var pct = Math.round(frac * 100);
            if (pct >= 6) out.push('<text x="' + lx.toFixed(1) + '" y="' + (ly + 5).toFixed(1) + '" text-anchor="middle" font-family="' + fam + '" font-size="14" fill="#fff">' + pct + '%</text>');
            ang = a2;
          }
          out.push('</svg>');
          return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" width="' + Math.round(g.w) + '" height="' + Math.round(g.h) + '" style="display:block;width:100%;height:100%">' + out.join('');
        }
        var max = 0, min = 0;
        ser.forEach(function (sr) { sr.vals.forEach(function (v) { if (v > max) max = v; if (v < min) min = v; }); });
        if (max === 0 && min === 0) max = 1;
        var nice = Math.pow(10, Math.floor(Math.log(Math.abs(max || 1)) / Math.LN10));
        var top = Math.ceil(max / nice) * nice;
        if (top === max) top = max + nice;
        var lo = min < 0 ? Math.floor(min / nice) * nice : 0;
        var range = top - lo || 1;
        function yOf(v) { return T + phh - ((v - lo) / range) * phh; }
        out.push('<line x1="' + L + '" y1="' + (T + phh) + '" x2="' + (L + pw) + '" y2="' + (T + phh) + '" stroke="#b0b0b0"/>');
        out.push('<line x1="' + L + '" y1="' + T + '" x2="' + L + '" y2="' + (T + phh) + '" stroke="#b0b0b0"/>');
        for (var t = 0; t <= 5; t++) {
          var vv = lo + (range * t) / 5, yy = yOf(vv);
          out.push('<line x1="' + L + '" y1="' + yy.toFixed(1) + '" x2="' + (L + pw) + '" y2="' + yy.toFixed(1) + '" stroke="#e6e6e6"/>');
          out.push('<text x="' + (L - 8) + '" y="' + (yy + 4).toFixed(1) + '" text-anchor="end" font-family="' + fam + '" font-size="12" fill="#595959">' + (Math.round(vv * 100) / 100) + '</text>');
        }
        var cats0 = ser[0].cats, ncat = Math.max(cats0.length, ser[0].vals.length);
        var horiz = kind === 'c:barChart' && dirBar === 'bar';
        if (horiz) {
          var bandH = phh / ncat;
          for (var c2 = 0; c2 < ncat; c2++) {
            var bw = bandH / (ser.length + 1);
            for (var si2 = 0; si2 < ser.length; si2++) {
              var v2 = ser[si2].vals[c2] || 0;
              var x0 = L + ((v2 - lo) / range) * pw;
              out.push('<rect x="' + L + '" y="' + (T + c2 * bandH + bw * 0.6 + si2 * bw).toFixed(1) + '" width="' + Math.max(0, x0 - L).toFixed(1) + '" height="' + (bw * 0.8).toFixed(1) + '" fill="' + ser[si2].color + '"/>');
            }
            var lbl = cats0[c2] || '';
            out.push('<text x="' + (L - 8) + '" y="' + (T + c2 * bandH + bandH / 2 + 4).toFixed(1) + '" text-anchor="end" font-family="' + fam + '" font-size="12" fill="#404040" style="display:none">' + esc2(lbl) + '</text>');
          }
          for (var c3 = 0; c3 < ncat; c3++) {
            out.push('<text x="' + (L + 4) + '" y="' + (T + c3 * bandH + bandH / 2 + 4).toFixed(1) + '" font-family="' + fam + '" font-size="12" fill="#404040">' + esc2(cats0[c3] || '') + '</text>');
          }
        } else if (kind === 'c:lineChart' || kind === 'c:areaChart') {
          var bandW = pw / ncat;
          for (var s3 = 0; s3 < ser.length; s3++) {
            var pts2 = [], area = [];
            for (var c4 = 0; c4 < ncat; c4++) {
              var px = L + bandW * (c4 + 0.5), py = yOf(ser[s3].vals[c4] || 0);
              pts2.push(px.toFixed(1) + ',' + py.toFixed(1));
              area.push(px.toFixed(1) + ' ' + py.toFixed(1));
            }
            if (kind === 'c:areaChart') out.push('<polygon points="' + (L + bandW * 0.5) + ' ' + (T + phh) + ' ' + area.join(' ') + ' ' + (L + bandW * (ncat - 0.5)) + ' ' + (T + phh) + '" fill="' + ser[s3].color + '" opacity="0.65"/>');
            out.push('<polyline points="' + pts2.join(' ') + '" fill="none" stroke="' + ser[s3].color + '" stroke-width="2.5"/>');
            for (var p3 = 0; p3 < pts2.length; p3++) {
              var xy = pts2[p3].split(',');
              out.push('<circle cx="' + xy[0] + '" cy="' + xy[1] + '" r="3.2" fill="' + ser[s3].color + '"/>');
            }
          }
          for (var c5 = 0; c5 < ncat; c5++) {
            out.push('<text x="' + (L + bandW * (c5 + 0.5)).toFixed(1) + '" y="' + (T + phh + 18) + '" text-anchor="middle" font-family="' + fam + '" font-size="12" fill="#404040">' + esc2(cats0[c5] || '') + '</text>');
          }
        } else {
          var band = pw / ncat, bw2 = band / (ser.length + 1);
          for (var c6 = 0; c6 < ncat; c6++) {
            for (var s4 = 0; s4 < ser.length; s4++) {
              var v4 = ser[s4].vals[c6] || 0;
              var yTop = yOf(Math.max(v4, 0)), yBot = yOf(Math.min(v4, 0));
              var x4 = L + band * c6 + bw2 * 0.6 + s4 * bw2;
              out.push('<rect x="' + x4.toFixed(1) + '" y="' + yTop.toFixed(1) + '" width="' + (bw2 * 0.8).toFixed(1) + '" height="' + Math.max(0.5, yBot - yTop).toFixed(1) + '" fill="' + ser[s4].color + '"/>');
            }
            out.push('<text x="' + (L + band * (c6 + 0.5)).toFixed(1) + '" y="' + (T + phh + 18) + '" text-anchor="middle" font-family="' + fam + '" font-size="12" fill="#404040">' + esc2(cats0[c6] || '') + '</text>');
          }
        }
        out.push('</svg>');
        return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="xMidYMid meet" width="' + Math.round(g.w) + '" height="' + Math.round(g.h) + '" style="display:block;width:100%;height:100%">' + out.join('');
      }
      var PXW = SW / EMU_PX, PXH = SH / EMU_PX;
      var W = Math.round(PXW), H = Math.round(PXH);
      var CSS = '*{box-sizing:border-box}.ffslide{position:relative;overflow:hidden;background:#fff;font-family:Tahoma,"Noto Naskh Arabic","Segoe UI",Arial,sans-serif;line-height:1.2;color:#000}.ffslide .sh{position:absolute}.ffslide .ptx{display:flex;flex-direction:column;width:100%;height:100%;overflow:visible}.ffslide .ptx p{font-size:18px}.ffslide .pb{display:inline-block;margin:0 6px;color:inherit}.ffslide img{width:100%;height:100%;object-fit:contain}.ffslide table{border-collapse:collapse;width:100%;height:100%;table-layout:fixed}.ffslide td{border:1px solid #b7b7b7;padding:4px 6px;vertical-align:top;font-size:16px;overflow:hidden}';
      var pagesHtml = [];
      order.forEach(function (path, si) {
        var xml = zt(path);
        if (!xml) return;
        var doc = new DOMParser().parseFromString(xml, 'application/xml');
        var srels = relsFor(path);
        var layoutPath = '', layoutXml = '';
        Object.keys(srels).forEach(function (id) { if (/slideLayout\d+\.xml$/.test(srels[id])) layoutPath = srels[id]; });
        if (layoutPath) layoutXml = zt(layoutPath) || '';
        var layoutMap = phMap(layoutXml);
        var out = {};
        var bg = doc.getElementsByTagName('p:bg')[0];
        var bgc = bg ? pptColor(bg.getElementsByTagName('p:bgPr')[0] ? bg.getElementsByTagName('p:bgPr')[0].getElementsByTagName('a:solidFill')[0] : null) : null;
        if (doc.getElementsByTagName('p:timing').length) stats.anims++;
        var tree = doc.getElementsByTagName('p:spTree')[0];
        var html = '';
        function geom(el) {
          var off = el.getElementsByTagName('a:off')[0], ext = el.getElementsByTagName('a:ext')[0];
          if (!off || !ext) return null;
          return { x: (+off.getAttribute('x')) / EMU_PX, y: (+off.getAttribute('y')) / EMU_PX, w: (+ext.getAttribute('cx')) / EMU_PX, h: (+ext.getAttribute('cy')) / EMU_PX };
        }
        function box(g, style, inner) {
          if (!g) return '';
          var st = 'left:' + g.x.toFixed(1) + 'px;top:' + g.y.toFixed(1) + 'px;width:' + Math.max(1, g.w).toFixed(1) + 'px;height:' + Math.max(1, g.h).toFixed(1) + 'px;' + (style || '');
          return '<div class="sh" style="' + st + '">' + inner + '</div>';
        }
        function shapeOf(sp) {
          var spPr = sp.getElementsByTagName('p:spPr')[0];
          var g = spPr ? geom(spPr) : null;
          var ph = sp.getElementsByTagName('p:ph')[0];
          var def = null;
          if (ph) {
            var ptype = ph.getAttribute('type') || 'body';
            var pidx = ph.getAttribute('idx') || '0';
            var cand = [layoutMap[ptype + '|' + pidx], layoutMap[ptype + '|0'], masterMap[ptype + '|' + pidx], masterMap[ptype + '|0'], masterMap[ptype + '|1'], masterMap['body|1']].filter(Boolean);
            var dsz = null, dalgn = null, danchor = null, dcol = null, dbul = null, geo = null;
            cand.forEach(function (c) {
              if (!dsz && c.sz) dsz = c.sz;
              if (!dalgn && c.algn) dalgn = c.algn;
              if (!danchor && c.anchor) danchor = c.anchor;
              if (!dcol && c.color) dcol = c.color;
              if (dbul === null) { if (c.noBullet) dbul = ''; else if (c.bullet) dbul = c.bullet; }
              if (!geo && c.x != null && c.w) geo = c;
            });
            var tsKey = /^(ctrTitle|title)$/.test(ptype) ? 'title' : /^(subTitle|body|obj)$/.test(ptype) ? 'body' : 'other';
            var tsl = (masterTx[tsKey] && masterTx[tsKey][0]) || {};
            if (!dsz && tsl.sz) dsz = tsl.sz;
            if (!dalgn && tsl.algn) dalgn = tsl.algn;
            if (!dcol && tsl.color) dcol = tsl.color;
            if (dbul === null) dbul = /^(body|obj)$/.test(ptype) ? (tsl.noBullet ? '' : (tsl.bullet || '\u2022')) : '';
            def = { sz: dsz || DEF_SZ[ptype] || 1800, algn: dalgn, anchor: danchor, color: dcol, bullet: dbul };
            if (!g && geo) g = { x: geo.x, y: geo.y, w: geo.w, h: geo.h };
          }
          if (!g) { stats.other++; return ''; }
          var prst = spPr.getElementsByTagName('a:prstGeom')[0];
          var kind = prst ? prst.getAttribute('prst') : 'rect';
          var fill = pptColor(spPr.getElementsByTagName('a:solidFill')[0]);
          var ln = spPr.getElementsByTagName('a:ln')[0];
          var lnCol = ln ? pptColor(ln.getElementsByTagName('a:solidFill')[0]) : null;
          var radius = kind === 'ellipse' ? '50%' : (kind === 'roundRect' ? '8px' : '0');
          if (kind !== 'rect' && kind !== 'roundRect' && kind !== 'ellipse' && kind !== 'line' && kind !== 'flowChartProcess') stats.other++;
          var st = 'background:' + (fill || 'transparent') + ';border-radius:' + radius + ';' + (lnCol ? 'border:1px solid ' + lnCol + ';' : '');
          var txt = pptTextHtml(sp.getElementsByTagName('p:txBody')[0], out, def);
          if (kind === 'line') return box(g, 'border-top:1px solid ' + (lnCol || '#000') + ';', '');
          return box(g, st, txt);
        }
        function picOf(pic) {
          var spPr = pic.getElementsByTagName('p:spPr')[0];
          var g = spPr ? geom(spPr) : null;
          if (!g) return '';
          var blip = pic.getElementsByTagName('a:blip')[0];
          var rid = blip && blip.getAttribute('r:embed');
          var target = rid && srels[rid];
          if (!target || !zip[target]) { stats.other++; return ''; }
          var ext = (target.split('.').pop() || '').toLowerCase();
          var mime = ext === 'jpg' || ext === 'jpeg' ? 'image/jpeg' : ext === 'gif' ? 'image/gif' : ext === 'svg' ? 'image/svg+xml' : ext === 'webp' ? 'image/webp' : 'image/png';
          stats.images++;
          return box(g, '', '<img src="data:' + mime + ';base64,' + pptB64(zip[target]) + '" alt=""/>');
        }
        function tableOf(gf) {
          var tbl = gf.getElementsByTagName('a:tbl')[0];
          if (!tbl) return '';
          var spPr = gf.getElementsByTagName('p:xfrm')[0];
          var g = null;
          if (spPr) {
            var off = spPr.getElementsByTagName('a:off')[0], ext = spPr.getElementsByTagName('a:ext')[0];
            if (off && ext) g = { x: (+off.getAttribute('x')) / EMU_PX, y: (+off.getAttribute('y')) / EMU_PX, w: (+ext.getAttribute('cx')) / EMU_PX, h: (+ext.getAttribute('cy')) / EMU_PX };
          }
          if (!g) return '';
          stats.tables++;
          var cols = tbl.getElementsByTagName('a:gridCol'), total = 0, widths = [];
          for (var i = 0; i < cols.length; i++) { var w = +cols[i].getAttribute('w'); widths.push(w); total += w; }
          var rows = tbl.getElementsByTagName('a:tr'), body = '';
          for (var ri = 0; ri < rows.length; ri++) {
            var tcs = rows[ri].getElementsByTagName('a:tc'), tr = '';
            for (var ci = 0; ci < tcs.length; ci++) {
              var tc = tcs[ci], tcPr = tc.getElementsByTagName('a:tcPr')[0];
              var fill = tcPr ? pptColor(tcPr.getElementsByTagName('a:solidFill')[0]) : null;
              var cellTxt = pptTextHtml(tc.getElementsByTagName('a:txBody')[0] || tc.getElementsByTagName('p:txBody')[0], out);
              tr += '<td style="' + (fill ? 'background:' + fill + ';' : '') + (widths[ci] && total ? 'width:' + (widths[ci] / total * 100).toFixed(2) + '%;' : '') + '">' + cellTxt + '</td>';
            }
            body += '<tr>' + tr + '</tr>';
          }
          return box(g, '', '<table>' + body + '</table>');
        }
        function walk(node) {
          for (var i = 0; i < node.children.length; i++) {
            var el = node.children[i], tag = el.tagName;
            if (tag === 'p:sp') html += shapeOf(el);
            else if (tag === 'p:pic') html += picOf(el);
            else if (tag === 'p:graphicFrame') {
              var uri = el.getElementsByTagName('a:graphicData')[0];
              var u = uri ? uri.getAttribute('uri') || '' : '';
              if (/table/.test(u)) html += tableOf(el);
              else if (/chart/.test(u)) {
                var svg = renderChart(el, srels, geom(el.getElementsByTagName('p:xfrm')[0] ? el : el));
                var cg = el.getElementsByTagName('p:xfrm')[0];
                var cgeo = cg ? geom(el) : null;
                if (svg && cgeo) { stats.chartsDrawn++; html += box(cgeo, 'background:#fff;', svg); }
                else stats.charts++;
              }
              else if (/diagram/.test(u)) stats.smartart++;
              else stats.other++;
            } else if (tag === 'p:grpSp') {
              stats.other++;
              walk(el);
            } else if (tag === 'p:cxnSp') html += shapeOf(el);
            else if (tag === 'p:contentPart' || tag === 'mc:AlternateContent') stats.other++;
          }
        }
        if (tree) walk(tree);
        if (zt('ppt/notesSlides/notesSlide' + (si + 1) + '.xml')) stats.notes++;
        pagesHtml.push('<div class="ffslide" style="width:' + W + 'px;height:' + H + 'px;' + (bgc ? 'background:' + bgc + ';' : '') + '">' + html + '</div>');
      });
      if (!pagesHtml.length) throw codedError(MSG_BADPPTX, 'PPTX_INVALID');
      var scale = Math.min(1.5, 2400 / Math.max(W, H));
      var outPages = [], chain = Promise.resolve();
      pagesHtml.forEach(function (slideHtml, i) {
        chain = chain.then(function () {
          var xml = '<div xmlns="http://www.w3.org/1999/xhtml"><style>' + CSS + '</style>' + slideHtml + '</div>';
          var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="' + W + '" height="' + H + '"><foreignObject x="0" y="0" width="' + W + '" height="' + H + '">' + xml + '</foreignObject></svg>';
          return svgToCanvas(svg, W, H, scale).then(function (c) {
            return canvasBlob(c, 'image/jpeg', 0.88).then(function (b) { return b.arrayBuffer(); }).then(function (ab) {
              outPages.push({ w: c.width, h: c.height, data: new Uint8Array(ab), pw: SW / EMU_PT, ph: SH / EMU_PT });
              c.width = c.height = 0;
              if (o.onProgress) o.onProgress((i + 1) / pagesHtml.length);
            });
          });
        });
      });
      return chain.then(function () {
        var res = { blob: buildPdfFromJpegs(outPages), name: base(file.name) + '.pdf', note: 'pdf-raster', stats: stats };
        var skipped = [];
        if (stats.charts) skipped.push(stats.charts + ' chart(s)');
        if (stats.smartart) skipped.push(stats.smartart + ' SmartArt');
        if (stats.media) skipped.push(stats.media + ' video/audio');
        if (stats.other) skipped.push(stats.other + ' other object(s)');
        var ar = 'الشرائح تُرسم صورًا، فالنص غير قابل للتحديد.';
        var en = 'Slides are drawn as images, so the text is not selectable.';
        if (skipped.length) {
          ar += ' لم تُنقل: ' + skipped.join('، ') + '.';
          en += ' Not carried over: ' + skipped.join(', ') + '.';
        }
        if (stats.chartsDrawn) {
          ar += ' أُعيد رسم ' + stats.chartsDrawn + ' مخطط بأعمدة أو خطوط مبسطة، وقد يختلف التنسيق عن PowerPoint.';
          en += ' ' + stats.chartsDrawn + ' chart(s) redrawn as simple bars/lines, styling may differ from PowerPoint.';
        }
        if (stats.anims) {
          ar += ' الرسوم المتحركة والانتقالات غير موجودة في PDF.';
          en += ' Animations and transitions do not exist in a PDF.';
        }
        ar += ' الخطوط هي خطوط الجهاز، وقد يختلف التنسيق قليلًا عن PowerPoint.';
        en += ' Fonts are the device fonts, so spacing can differ slightly from PowerPoint.';
        res.noteText = ar + ' / ' + en;
        return res;
      });
    }).catch(function (e) {
      if (e && e.code) throw e;
      throw codedError(MSG_BADPPTX, 'PPTX_INVALID');
    });
  }

  function textToPdf(file, o) {
    return readText(file).then(function (t) {
      if (!t.trim()) throw codedError(MSG_EMPTY_TEXT, 'EMPTY_TEXT');
      var rtl = isRTLText(t);
      var paras = t.replace(/\r\n/g, '\n').split('\n').map(function (line) {
        return '<p>' + (line.trim() ? esc(line) : '&nbsp;') + '</p>';
      }).join('');
      var html = '<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:Tajawal,Tahoma,Arial,sans-serif;font-size:12pt;line-height:1.7;direction:' +
        (rtl ? 'rtl' : 'ltr') + ';text-align:' + (rtl ? 'right' : 'left') + ';padding:0;margin:0}p{margin:0 0 6pt}</style></head><body>' + paras + '</body></html>';
      return htmlToPdf(fileFromHtml(html, file.name), o);
    });
  }
  add('txt', 'pdf', 'PDF', textToPdf);

  add('html', 'pdf', 'PDF', htmlToPdf);
  add('pptx', 'pdf', 'PDF', pptxToPdf);
  var ALIASES = { jpeg: 'jpg', htm: 'html', markdown: 'md', text: 'txt' };
  function norm(e) { return ALIASES[e] || e; }

  /* ================= Added PDF tools =================
     crop, paper size, insert pages, metadata, and one file per page range.
     Everything here keeps the page's own content stream (no rasterising), so
     text stays selectable and Arabic keeps its shaping. */

  var MSG_CROP_SMALL = 'منطقة القص صغيرة جدًا. اسحب المربع ليغطي ما تريد الاحتفاظ به. / The crop area is too small. Drag the box to cover what you want to keep.';
  var MSG_NEED_OTHER = 'أضف الملف الثاني أولًا. / Add the second file first.';
  var MSG_NO_META = 'لم تُكتب أي قيمة، فلا يوجد ما يُحفظ. / Nothing was typed, so there is nothing to save.';

  function clampFrac(v) { var n = +v; if (!isFinite(n)) return 0; return Math.max(0, Math.min(1, n)); }

  function cropPdf(file, o) {
    o = o || {};
    var r0 = o.rect || {};
    var rect = { x: clampFrac(r0.x), y: clampFrac(r0.y), w: clampFrac(r0.w), h: clampFrac(r0.h) };
    if (rect.w < 0.02 || rect.h < 0.02) return Promise.reject(codedError(MSG_CROP_SMALL, 'CROP_SMALL'));
    if (rect.x + rect.w > 1) rect.w = 1 - rect.x;
    if (rect.y + rect.h > 1) rect.h = 1 - rect.y;
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      var PDFLib = r[0];
      return pdfPagesReady(PDFLib, file).then(function (doc) {
        var pages = doc.getPages();
        var want = (o.pages && o.pages.length)
          ? o.pages.map(function (p) { return Math.round(+p) - 1; }).filter(function (i) { return i >= 0 && i < pages.length; })
          : pages.map(function (_, i) { return i; });
        if (!want.length) throw codedError(MSG_CROP_SMALL, 'CROP_SMALL');
        want.forEach(function (i) {
          var page = pages[i];
          /* Crop from the area the reader already sees, so cropping a page that
             was cropped before does not add the offset twice. */
          var base = page.getCropBox();
          if (!(base && base.width > 0 && base.height > 0)) base = page.getMediaBox();
          var w = Math.max(1, rect.w * base.width), h = Math.max(1, rect.h * base.height);
          var x = base.x + rect.x * base.width;
          var y = base.y + (1 - rect.y - rect.h) * base.height;
          page.setCropBox(x, y, w, h);
          /* Print dialogs and some viewers only honour MediaBox, so it follows the
             crop box. The content stream is untouched: text stays selectable. */
          page.setMediaBox(x, y, w, h);
        });
        return doc.save().then(function (bytes) {
          var blob = blobOf(bytes, 'application/pdf');
          return { blob: blob, name: base(file.name) + '-cropped.pdf', note: 'pdf-cropped', pages: want.length, total: pages.length, after: blob.size, before: file.size };
        });
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  /* Crop that really removes. The kept part of each page it is asked to crop is drawn
     into an image and that page is rebuilt from the image, so nothing outside the box
     survives there. Pages it was not asked to crop are copied through untouched, in their
     place: a crop of one page must never drop the rest of the document. The price is the
     one every flattened page pays, and only the cropped pages pay it: their text stops
     being selectable. The editable crop above is unchanged and stays the default. */
  function cropPdfFlatten(file, o) {
    o = o || {};
    var r0 = o.rect || {};
    var rect = { x: clampFrac(r0.x), y: clampFrac(r0.y), w: clampFrac(r0.w), h: clampFrac(r0.h) };
    if (rect.w < 0.02 || rect.h < 0.02) return Promise.reject(codedError(MSG_CROP_SMALL, 'CROP_SMALL'));
    if (rect.x + rect.w > 1) rect.w = 1 - rect.x;
    if (rect.y + rect.h > 1) rect.h = 1 - rect.y;
    var dpi = Math.max(72, Math.min(300, +o.dpi || 150));
    return Promise.all([loadPdfLib(), openPdf(file)]).then(function (r) {
      var PDFLib = r[0], pj = r[1];
      return pdfPagesReady(PDFLib, file).then(function (src) {
        var pages = src.getPages();
        var total = pages.length;
        var wanted = (o.pages && o.pages.length)
          ? o.pages.map(function (p) { return Math.round(+p) - 1; }).filter(function (i) { return i >= 0 && i < total; })
          : pages.map(function (_, i) { return i; });
        if (!wanted.length) throw codedError(MSG_CROP_SMALL, 'CROP_SMALL');
        var want = {};
        wanted.forEach(function (i) { want[i] = 1; });
        return PDFLib.PDFDocument.create().then(function (out) {
          var chain = Promise.resolve(), done = 0;
          for (var i = 0; i < total; i++) (function (idx) {
            chain = chain.then(function () {
              if (!want[idx]) {
                /* Not selected: carried over as it is, still text, still selectable. */
                return out.copyPages(src, [idx]).then(function (cp) { out.addPage(cp[0]); });
              }
              return pj.getPage(idx + 1).then(function (page) {
                var v0 = page.getViewport({ scale: 1 });
                var vp = page.getViewport({ scale: dpi / 72 });
                var c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(vp.width));
                c.height = Math.max(1, Math.round(vp.height));
                var ctx = c.getContext('2d');
                ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
                return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
                  var sx = Math.round(rect.x * c.width), sy = Math.round(rect.y * c.height);
                  var sw = Math.max(1, Math.round(rect.w * c.width)), sh = Math.max(1, Math.round(rect.h * c.height));
                  var kept = document.createElement('canvas');
                  kept.width = sw; kept.height = sh;
                  kept.getContext('2d').drawImage(c, sx, sy, sw, sh, 0, 0, sw, sh);
                  c.width = 0; c.height = 0;
                  return canvasBlob(kept, 'image/jpeg', 0.9).then(function (b) {
                    return b.arrayBuffer().then(function (ab) {
                      kept.width = 0; kept.height = 0;
                      var wPt = v0.width * rect.w, hPt = v0.height * rect.h;
                      var pg = out.addPage([wPt, hPt]);
                      return out.embedJpg(new Uint8Array(ab)).then(function (img) {
                        pg.drawImage(img, { x: 0, y: 0, width: wPt, height: hPt });
                      });
                    });
                  });
                });
              }).then(function () { done++; if (o.onProgress) o.onProgress(done / total); });
            });
          })(i);
          return chain.then(function () { return out.save(); }).then(function (bytes) {
            var blob = blobOf(bytes, 'application/pdf');
            return { blob: blob, name: base(file.name) + '-cropped-flat.pdf', note: 'pdf-cropped-flat', pages: total, cropped: wanted.length, total: total, after: blob.size, before: file.size };
          });
        });
      });
    }).catch(function (e) { throw (e && e.code) ? e : pdfLibFail(e); });
  }

  var PAPERS = { a4: [595.28, 841.89], a3: [841.89, 1190.55], a5: [419.53, 595.28], letter: [612, 792], legal: [612, 1008] };

  function paperSize(name, orient, vw, vh) {
    var p = PAPERS[name] || PAPERS.a4;
    var portrait = p[0] <= p[1] ? [p[0], p[1]] : [p[1], p[0]];
    var land = [portrait[1], portrait[0]];
    if (orient === 'portrait') return portrait;
    if (orient === 'landscape') return land;
    return vw > vh ? land : portrait;
  }

  function resizePdf(file, o) {
    o = o || {};
    var name = o.paper || 'a4';
    var orient = o.orient || 'auto';
    var margin = Math.max(0, Math.min(72, o.margin == null ? 0 : +o.margin));
    var mode = o.mode === 'paper' ? 'paper' : 'fit';
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      var PDFLib = r[0];
      return pdfPagesReady(PDFLib, file).then(function (src) {
        return PDFLib.PDFDocument.create().then(function (out) {
          var pages = src.getPages();
          var chain = Promise.resolve();
          pages.forEach(function (sp) {
            chain = chain.then(function () {
              /* The page is embedded as a form XObject, so its vectors and text
                 survive: the result is a real scaled page, not a picture of one.
                 The bundled pdf-lib has embedPages (plural) only. */
              return out.embedPages([sp]).then(function (emb) {
                var embPage = emb[0];
                var mb = sp.getMediaBox();
                var rot = ((sp.getRotation().angle % 360) + 360) % 360;
                var vw = mb.width, vh = mb.height;
                if (rot === 90 || rot === 270) { vw = mb.height; vh = mb.width; }
                var tw = paperSize(name, orient, vw, vh);
                var box = { x: margin, y: margin, w: Math.max(1, tw[0] - 2 * margin), h: Math.max(1, tw[1] - 2 * margin) };
                var s = mode === 'paper' ? 1 : Math.min(box.w / vw, box.h / vh);
                var dw = vw * s, dh = vh * s;
                var bx = box.x + (box.w - dw) / 2, by = box.y + (box.h - dh) / 2;
                var page = out.addPage([tw[0], tw[1]]);
                /* A page's own /Rotate turns it clockwise when it is displayed;
                   drawPage turns counter-clockwise, so the angle is negated.
                   drawPage also turns the page around the point it is given, so
                   each angle needs its own anchor and its own width/height; the
                   naive version puts a rotated page half off the sheet. */
                var turn = (360 - rot) % 360;
                if (turn === 90) page.drawPage(embPage, { x: bx + dw, y: by, width: dh, height: dw, rotate: PDFLib.degrees(90) });
                else if (turn === 180) page.drawPage(embPage, { x: bx + dw, y: by + dh, width: dw, height: dh, rotate: PDFLib.degrees(180) });
                else if (turn === 270) page.drawPage(embPage, { x: bx, y: by + dh, width: dh, height: dw, rotate: PDFLib.degrees(270) });
                else page.drawPage(embPage, { x: bx, y: by, width: dw, height: dh });
              });
            });
          });
          return chain.then(function () { return out.save(); }).then(function (bytes) {
            var blob = blobOf(bytes, 'application/pdf');
            return { blob: blob, name: base(file.name) + '-' + name + '.pdf', note: 'pdf-paper', pages: pages.length, paper: name, after: blob.size, before: file.size };
          });
        });
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  function insertPages(file, other, o) {
    o = o || {};
    if (!other) return Promise.reject(codedError(MSG_NEED_OTHER, 'NEED_OTHER'));
    var after = Math.max(0, Math.round(o.after == null ? 1 : +o.after));
    return Promise.all([loadPdfLib(), readBuf(file), readBuf(other)]).then(function (r) {
      var PDFLib = r[0];
      return Promise.all([pdfPagesReady(PDFLib, file), pdfPagesReady(PDFLib, other)]).then(function (d) {
        var main = d[0], add = d[1];
        var total = main.getPageCount();
        var at = Math.min(after, total);
        return main.copyPages(add, add.getPageIndices()).then(function (copied) {
          copied.forEach(function (p, i) { main.insertPage(at + i, p); });
          return main.save().then(function (bytes) {
            var blob = blobOf(bytes, 'application/pdf');
            return { blob: blob, name: base(file.name) + '-inserted.pdf', note: 'pdf-inserted', pages: main.getPageCount(), inserted: copied.length, at: at, total: total, after: blob.size, before: file.size };
          });
        });
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  function getMeta(file) {
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      return pdfPagesReady(r[0], file).then(function (doc) {
        function safe(fn) { try { var v = fn(); return v == null ? '' : String(v); } catch (e) { return ''; } }
        return {
          title: safe(function () { return doc.getTitle(); }),
          author: safe(function () { return doc.getAuthor(); }),
          subject: safe(function () { return doc.getSubject(); }),
          keywords: safe(function () { return doc.getKeywords(); }),
          pages: doc.getPageCount()
        };
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  var MSG_NO_META_TEXT = 'لم تكتب شيئًا في أي حقل، فلا يوجد ما يُحفط. اكتب عنوانًا أو اسم مؤلف أو غيره أولًا. / Nothing was typed in any field, so there is nothing to save. Fill in a title, an author or another field first.';
  function setMeta(file, o) {
    o = o || {};
    /* Four empty boxes used to save a file whose metadata was wiped and still
       say it was saved. Nothing typed means nothing to do. */
    var anyText = ['title', 'author', 'subject', 'keywords'].some(function (k) {
      return o[k] != null && String(o[k]).trim() !== '';
    });
    if (!anyText) return Promise.reject(codedError(MSG_NO_META_TEXT, 'NO_META_TEXT'));
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      return pdfPagesReady(r[0], file).then(function (doc) {
        var changed = 0;
        if (o.title != null) { doc.setTitle(String(o.title)); changed++; }
        if (o.author != null) { doc.setAuthor(String(o.author)); changed++; }
        if (o.subject != null) { doc.setSubject(String(o.subject)); changed++; }
        if (o.keywords != null) {
          /* pdf-lib wants the keyword list as an array, not one string. */
          var kw = String(o.keywords).split(/[,،;]+/).map(function (x) { return x.trim(); }).filter(Boolean);
          doc.setKeywords(kw);
          changed++;
        }
        if (!changed) throw codedError(MSG_NO_META, 'NO_META');
        return doc.save().then(function (bytes) {
          var blob = blobOf(bytes, 'application/pdf');
          return { blob: blob, name: base(file.name) + '-meta.pdf', note: 'pdf-meta', pages: doc.getPageCount(), after: blob.size, before: file.size };
        });
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  /* "1-3,5" as three groups: [[1,2,3],[5]]. parseRanges flattens the same text
     into one page list, which is right for "take these pages into one file" and
     wrong for "one file per range". */
  function parseRangeGroups(str, max) {
    str = normDigits(String(str == null ? '' : str));
    var norm = str.replace(/(\d)[\s\u00a0]*[-\u2013][\s\u00a0]*(\d)/g, '$1-$2');
    var parts = norm.split(/[,،\s]+/).filter(Boolean);
    if (!parts.length) throw badRange(max);
    var groups = [];
    parts.forEach(function (part) {
      var m = /^(\d+)\s*[-–]\s*(\d+)$/.exec(part);
      var g = [];
      if (m) {
        var a = +m[1], b = +m[2];
        if (a > b) { var t = a; a = b; b = t; }
        if (a < 1 || a > max) throw badRange(max);
        if (b > max) b = max;
        for (var i = a; i <= b; i++) g.push(i);
      } else if (/^\d+$/.test(part)) {
        var v = +part;
        if (v < 1 || v > max) throw badRange(max);
        g.push(v);
      } else {
        throw badRange(max);
      }
      groups.push(g);
    });
    return groups;
  }

  function rangeLabel(g) { return g.length > 1 ? (g[0] + '-' + g[g.length - 1]) : String(g[0]); }

  function splitNamedGroups(file, PDFLib, groups, o) {
    var parts = [];
    function finish() {
      if (!parts.length) return Promise.reject(codedError(MSG_BADRANGE.replace(/NUM/g, '?'), 'BAD_RANGE'));
      if (parts.length === 1) return { blob: new Blob([parts[0].data], { type: 'application/pdf' }), name: parts[0].name, note: 'pdf-split-ranges', pages: 1 };
      return zipFiles(parts).then(function (z) {
        return { blob: z, name: base(file.name) + '-ranges.zip', note: 'zip-ranges', pages: parts.length, files: parts.length };
      });
    }
    return pdfPagesReady(PDFLib, file).then(function (src) {
      if (src.isEncrypted) {
        /* pdf-lib cannot copy the pages of an encrypted file, so they are drawn
           once and the groups are rebuilt from those images. */
        return rasterPages(file, { quality: 85, maxDim: 1600, onProgress: o.onProgress }).then(function (imgs) {
          var chain = Promise.resolve();
          groups.forEach(function (g) {
            chain = chain.then(function () {
              var pages = g.pages.map(function (p) { return imgs[p - 1]; }).filter(Boolean);
              if (!pages.length) return;
              return buildPdfFromJpegs(pages).arrayBuffer().then(function (ab) {
                parts.push({ name: safeName(base(file.name), 'file') + '-' + safeName(g.label, 'part') + '.pdf', data: new Uint8Array(ab) });
              });
            });
          });
          return chain;
        }).then(finish);
      }
      var chain = Promise.resolve();
      groups.forEach(function (g, gi) {
        chain = chain.then(function () {
          return PDFLib.PDFDocument.create().then(function (doc) {
            return doc.copyPages(src, g.pages.map(function (p) { return p - 1; })).then(function (pp) {
              pp.forEach(function (x) { doc.addPage(x); });
              return doc.save();
            });
          }).then(function (bytes) {
            parts.push({ name: safeName(base(file.name), 'file') + '-' + safeName(g.label, 'part') + '.pdf', data: new Uint8Array(bytes) });
            if (o.onProgress) o.onProgress((gi + 1) / groups.length);
          });
        });
      });
      return chain.then(finish);
    });
  }

  function splitByGroups(file, src, PDFLib, groups, o) {
    return splitNamedGroups(file, PDFLib, groups.map(function (g) {
      return { pages: g, label: rangeLabel(g) };
    }), o);
  }

  /* ================= Batch 2: bookmarks, split by bookmarks, long image, embedded images ================= */
  var MSG_NO_BOOKMARKS = 'هذا الملف لا يحتوي فهرسًا (إشارات مرجعية). / This file has no bookmarks.';

  /* Any name that ends up in a ZIP entry or a download goes through this first:
     a bookmark title is file content, and file content must never be able to
     write a path ("../x.pdf") or a hidden file. */
  function safeName(s, fallback) {
    var out = String(s == null ? '' : s)
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .replace(/[\\/:*?"<>|\u202a-\u202e]/g, ' ')
      .replace(/\s+/g, ' ')
      .replace(/^[.\s]+/, '')
      .replace(/[.\s]+$/, '')
      .trim();
    if (out.length > 60) out = out.slice(0, 60).replace(/[.\s]+$/, '');
    // Windows refuses these names outright, whatever extension follows them.
    if (/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(out)) out += '-file';
    if (!out || /^\.+$/.test(out)) out = fallback || 'file';
    return out;
  }

  function destPageNum(pdf, dest) {
    var p = Promise.resolve(dest);
    if (typeof dest === 'string') p = pdf.getDestination(dest);
    return p.then(function (d) {
      if (!d || !d.length) return 0;
      var ref = d[0];
      if (typeof ref === 'number') return ref + 1;
      return pdf.getPageIndex(ref).then(function (i) { return i + 1; });
    }).catch(function () { return 0; });
  }

  function readBookmarks(file) {
    return openPdf(file).then(function (pdf) {
      return pdf.getOutline().then(function (outline) {
        if (!outline || !outline.length) return { count: 0, items: [], pages: pdf.numPages };
        var items = [];
        function walk(nodes, depth) {
          var chain = Promise.resolve();
          nodes.forEach(function (n) {
            chain = chain.then(function () {
              return destPageNum(pdf, n.dest).then(function (page) {
                items.push({ title: String(n.title || ''), page: page, depth: depth });
                if (n.items && n.items.length) return walk(n.items, depth + 1);
              });
            });
          });
          return chain;
        }
        return walk(outline, 0).then(function () {
          return { count: items.length, items: items, pages: pdf.numPages };
        });
      });
    });
  }

  function setBookmarks(file, o) {
    o = o || {};
    var items = (o.items || []).filter(function (it) { return it && String(it.title || '').trim(); });
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      var PDFLib = r[0];
      return pdfPagesReady(PDFLib, file).then(function (doc) {
        var ctx = doc.context;
        var pages = doc.getPages();
        var Name = PDFLib.PDFName, Dict = PDFLib.PDFDict, Arr = PDFLib.PDFArray,
          Num = PDFLib.PDFNumber, Hex = PDFLib.PDFHexString;
        var outlinesRef = ctx.nextRef();
        var total = 0;
        function build(list, parentRef, level) {
          var refs = [];
          list.forEach(function (it) {
            var ref = ctx.nextRef();
            var d = Dict.withContext(ctx);
            d.set(Name.of('Title'), Hex.fromText(String(it.title).slice(0, 200)));
            d.set(Name.of('Parent'), parentRef);
            var pageIdx = Math.max(0, Math.min(pages.length - 1, Math.round(+it.page || 1) - 1));
            var dest = Arr.withContext(ctx);
            dest.push(pages[pageIdx].ref);
            dest.push(Name.of('Fit'));
            d.set(Name.of('Dest'), dest);
            var kids = (it.children && it.children.length) ? build(it.children, ref, level + 1) : null;
            if (kids && kids.length) {
              d.set(Name.of('First'), kids[0]);
              d.set(Name.of('Last'), kids[kids.length - 1]);
              var n = 0;
              (function count(node) { node.children.forEach(function (c) { n++; count(c); }); })(it);
              d.set(Name.of('Count'), Num.of(n));
            }
            ctx.assign(ref, d);
            refs.push(ref);
            total++;
          });
          /* Every viewer walks First then Next, so siblings have to point at
             each other; without this only the first bookmark is visible. */
          for (var k = 0; k < refs.length; k++) {
            var dd = ctx.lookup(refs[k], Dict);
            if (k > 0) dd.set(Name.of('Prev'), refs[k - 1]);
            if (k < refs.length - 1) dd.set(Name.of('Next'), refs[k + 1]);
          }
          return refs;
        }
        /* The list arrives flat with a depth per row; rebuild the tree from it so
           an untouched outline keeps its nesting. */
        var roots = [];
        var stack = [];
        items.forEach(function (it) {
          var depth = Math.max(0, Math.min(stack.length, Math.round(+it.depth || 0)));
          var node = { title: it.title, page: it.page, depth: depth, children: [] };
          if (depth === 0) roots.push(node);
          else (stack[depth - 1] || roots[roots.length - 1] || node).children.push(node);
          stack[depth] = node;
          stack.length = depth + 1;
        });
        var top = build(roots, outlinesRef, 0);
        if (!top.length) return Promise.reject(codedError(MSG_NO_BOOKMARKS, 'NO_BOOKMARKS'));
        var root = Dict.withContext(ctx);
        root.set(Name.of('Type'), Name.of('Outlines'));
        root.set(Name.of('First'), top[0]);
        root.set(Name.of('Last'), top[top.length - 1]);
        root.set(Name.of('Count'), Num.of(total));
        ctx.assign(outlinesRef, root);
        doc.catalog.set(Name.of('Outlines'), outlinesRef);
        return doc.save().then(function (bytes) {
          var blob = blobOf(bytes, 'application/pdf');
          return { blob: blob, name: base(file.name) + '-bookmarks.pdf', note: 'pdf-bookmarks', count: total, pages: pages.length, after: blob.size, before: file.size };
        });
      });
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  function splitByBookmarks(file, o) {
    o = o || {};
    return Promise.all([loadPdfLib(), readBookmarks(file)]).then(function (r) {
      var PDFLib = r[0], bm = r[1];
      var marks = bm.items.filter(function (it) { return it.page > 0 && (!o.topOnly || it.depth === 0); });
      if (!marks.length) throw codedError(MSG_NO_BOOKMARKS, 'NO_BOOKMARKS');
      marks.sort(function (a, b) { return a.page - b.page; });
      /* Several bookmarks usually start on the same page (a section and its first
         subsections, for instance). Treating each as its own chapter produced one
         file per bookmark, and those files were identical copies of the same page:
         on a real 15-page paper, 22 bookmarks gave 22 files. Bookmarks that start
         on the same page now share one group, named after the first of them. */
      var groups = [];
      marks.forEach(function (m) {
        var last = groups[groups.length - 1];
        if (last && last.start === m.page) { last.titles.push(m.title); return; }
        groups.push({ start: m.page, titles: [m.title] });
      });
      groups.forEach(function (g, i) {
        var start = g.start;
        var end = (i + 1 < groups.length) ? Math.max(start, groups[i + 1].start - 1) : bm.pages;
        var pages = [];
        for (var p = start; p <= end; p++) pages.push(p);
        groups[i] = { pages: pages, label: safeName(g.titles[0], 'chapter') + '-' + (start === end ? start : start + '-' + end) };
      });
      return splitNamedGroups(file, PDFLib, groups, o);
    }).catch(function (e) { throw pdfLibFail(e); });
  }

  function longImage(file, o) {
    o = o || {};
    var width = Math.max(240, Math.min(2000, Math.round(o.width || 900)));
    var q = (o.quality || 80) / 100;
    var type = o.type === 'png' ? 'image/png' : 'image/jpeg';
    var MAX_PX = 12e6;          // about 48 MB of canvas memory: the phone limit
    return openPdf(file).then(function (pdf) {
      var n = pdf.numPages;
      var sizes = [], chain = Promise.resolve(), scale = null;
      for (var i = 1; i <= n; i++) (function (num) {
        chain = chain.then(function () { return pdf.getPage(num); }).then(function (page) {
          var v0 = page.getViewport({ scale: 1 });
          if (scale == null) scale = width / v0.width;
          sizes.push({ w: Math.max(1, Math.round(v0.width * scale)), h: Math.max(1, Math.round(v0.height * scale)) });
        });
      })(i);
      return chain.then(function () {
        var totalH = sizes.reduce(function (a, s) { return a + s.h; }, 0);
        if (width * totalH > MAX_PX) {
          /* Saying "36 / 393" told nobody anything: the second number was the width
             that would fit, printed as if it were a page count. The message now
             names the width to try, which is the one thing the reader can act on. */
          var fitW = Math.max(120, Math.floor(MAX_PX / totalH));
          throw codedError(
            'هذا الملف طويل جدًا لصورة واحدة بعرض ' + width + ' بكسل: ' + n + ' صفحة تحتاج مساحة أكبر من حد الجهاز. جرّب عرضًا أصغر، مثل ' + fitW + ' بكسل، أو اقصص الملف إلى صفحات أقل. / ' +
            'This file is too long for one image at ' + width + ' px wide: ' + n + ' pages need more than this device can hold. Try a smaller width, about ' + fitW + ' px, or split the file into fewer pages.',
            'LONG_TOO_BIG');
        }
        var c = document.createElement('canvas');
        c.width = width; c.height = totalH;
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        var y = 0;
        var draw = Promise.resolve();
        for (var k = 1; k <= n; k++) (function (num, idx) {
          draw = draw.then(function () { return pdf.getPage(num); }).then(function (page) {
            var vp = page.getViewport({ scale: scale });
            var tmp = document.createElement('canvas');
            tmp.width = Math.max(1, Math.round(vp.width)); tmp.height = Math.max(1, Math.round(vp.height));
            var tctx = tmp.getContext('2d');
            tctx.fillStyle = '#fff'; tctx.fillRect(0, 0, tmp.width, tmp.height);
            return page.render({ canvasContext: tctx, viewport: vp }).promise.then(function () {
              ctx.drawImage(tmp, 0, y, sizes[idx].w, sizes[idx].h);
              y += sizes[idx].h;
              tmp.width = 0; tmp.height = 0;
              if (o.onProgress) o.onProgress((idx + 1) / n);
            });
          });
        })(k, k - 1);
        return draw.then(function () {
          return canvasBlob(c, type, q).then(function (blob) {
            c.width = 0; c.height = 0;
            return { blob: blob, name: base(file.name) + '-long.' + (type === 'image/png' ? 'png' : 'jpg'), note: 'pdf-long', pages: n, w: width, h: totalH };
          });
        });
      });
    }).catch(function (e) { if (e && e.code) throw e; throw codedError(MSG_BADPDF, 'PDF_INVALID'); });
  }

  /* ---- embedded images ---- */
  function pdfNameText(v) {
    if (!v) return '';
    try { return PDFLib_().PDFName.decodeText(v); } catch (e) {}
    try { return String(v.asString ? v.asString() : v).replace(/^\//, ''); } catch (e) { return ''; }
  }
  function PDFLib_() { return global.PDFLib; }

  var CRC_TABLE = null;
  function crc32(buf) {
    if (!CRC_TABLE) {
      CRC_TABLE = new Int32Array(256);
      for (var n = 0; n < 256; n++) {
        var c = n;
        for (var k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
        CRC_TABLE[n] = c;
      }
    }
    var crc = -1;
    for (var i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xFF];
    return (crc ^ -1) >>> 0;
  }

  function pngChunk(type, data) {
    var out = new Uint8Array(12 + data.length);
    var dv = new DataView(out.buffer);
    dv.setUint32(0, data.length);
    for (var i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    var crcBuf = new Uint8Array(4 + data.length);
    crcBuf.set(out.subarray(4, 8 + data.length));
    dv.setUint32(8 + data.length, crc32(crcBuf));
    return out;
  }

  function pngEncode(w, h, rgb, channels, zlib) {
    var stride = w * channels;
    var raw = new Uint8Array((stride + 1) * h);
    for (var y = 0; y < h; y++) {
      raw[y * (stride + 1)] = 0;
      raw.set(rgb.subarray(y * stride, (y + 1) * stride), y * (stride + 1) + 1);
    }
    var ihdr = new Uint8Array(13);
    var dv = new DataView(ihdr.buffer);
    dv.setUint32(0, w); dv.setUint32(4, h);
    ihdr[8] = 8; ihdr[9] = channels === 1 ? 0 : 2; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
    var parts = [
      new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]),
      pngChunk('IHDR', ihdr),
      pngChunk('IDAT', zlib(raw)),
      pngChunk('IEND', new Uint8Array(0))
    ];
    var len = parts.reduce(function (a, p) { return a + p.length; }, 0);
    var out = new Uint8Array(len), off = 0;
    parts.forEach(function (p) { out.set(p, off); off += p.length; });
    return out;
  }

  /* PDF's Flate images may be stored with PNG or TIFF prediction; without this
     the pixels come out as diagonal noise. */
  function unpredict(data, parms, colors, bpc, columns) {
    if (!parms) return data;
    var pred = +parms.Predictor || 1;
    if (pred <= 1) return data;
    var bpp = Math.max(1, Math.ceil(colors * bpc / 8));
    var rowLen = Math.ceil(columns * colors * bpc / 8);
    var rows = Math.floor(data.length / rowLen);
    var out = new Uint8Array(rows * rowLen);
    if (pred === 2) {
      for (var r = 0; r < rows; r++) {
        for (var i = 0; i < rowLen; i++) {
          var left = (i >= bpp) ? out[r * rowLen + i - bpp] : 0;
          out[r * rowLen + i] = (data[r * rowLen + i] + left) & 0xFF;
        }
      }
      return out;
    }
    /* PNG prediction: each row starts with its filter byte. */
    var prev = new Uint8Array(rowLen);
    var pos = 0;
    for (var y = 0; y < rows; y++) {
      if (pos >= data.length) break;
      var ft = data[pos++];
      var row = data.subarray(pos, pos + rowLen);
      pos += rowLen;
      var cur = out.subarray(y * rowLen, (y + 1) * rowLen);
      for (var x = 0; x < rowLen; x++) {
        var a = x >= bpp ? cur[x - bpp] : 0;
        var b = prev[x];
        var c = x >= bpp ? prev[x - bpp] : 0;
        var v = row[x];
        if (ft === 1) v = v + a;
        else if (ft === 2) v = v + b;
        else if (ft === 3) v = v + ((a + b) >> 1);
        else if (ft === 4) {
          var p = a + b - c, pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
          v = v + ((pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c));
        }
        cur[x] = v & 0xFF;
      }
      prev = cur;
    }
    return out;
  }

  function extractImages(file, o) {
    o = o || {};
    var minSide = Math.max(0, +(o.minSide || 0));
    return Promise.all([loadPdfLib(), libs.zip()]).then(function (r) {
      /* libs.zip() resolves with the script element; the library itself lands on
         the global, which is how the rest of this file already calls it. */
      var PDFLib = r[0], zlib = global.fflate;
      return pdfPagesReady(PDFLib, file).then(function (doc) {
        var ctx = doc.context;
        var Name = PDFLib.PDFName, Dict = PDFLib.PDFDict;
        var seen = {}, out = [], skipped = {}, pending = [];
        function num(v) { try { return v == null ? 0 : +v.asNumber(); } catch (e) { return 0; } }
        /* Names come back as "/DCTDecode" from some pdf-lib builds and as
           "DCTDecode" from others, so the slash is stripped here rather than
           trusting one shape. */
        function nm(v) {
          var t = '';
          try { t = PDFLib.PDFName.decodeText(v); } catch (e) {}
          if (!t) { try { t = v.asString ? v.asString() : String(v); } catch (e) { t = ''; } }
          return String(t).replace(/^\//, '');
        }
        /* A resource entry is often an indirect reference, and PDFDict.lookup
           asserts the type it finds, which throws instead of returning nothing. */
        function resolve(v) {
          if (!v) return null;
          try { if (PDFLib.PDFRef && v instanceof PDFLib.PDFRef) return ctx.lookup(v); } catch (e) { return null; }
          return v;
        }
        function get(d, key) { try { return resolve(d.get(Name.of(key))); } catch (e) { return null; } }
        function arrOf(v) {
          v = resolve(v);
          if (!v) return [];
          try { return v.asArray ? v.asArray().map(function (x) { return resolve(x); }) : [v]; } catch (e) { return [v]; }
        }
        /* A figure on a page is usually two objects: a colour image and a
           soft mask that says which pixels show through. Skipping every image
           that carries a mask dropped exactly the pictures people wanted, so
           the base image is decoded here and its mask is applied as alpha. */
        function parmsOf(d, w, ch) {
          try {
            var dp = get(d, 'DecodeParms');
            if (dp && dp.asArray) {
              var list = dp.asArray();
              dp = list.length ? resolve(list[list.length - 1]) : null;
            }
            if (!dp || !dp.get) return null;
            return {
              Predictor: num(dp.get(Name.of('Predictor'))),
              Colors: num(dp.get(Name.of('Colors'))) || ch,
              Columns: num(dp.get(Name.of('Columns'))) || w,
              BitsPerComponent: num(dp.get(Name.of('BitsPerComponent'))) || 8
            };
          } catch (e) { return null; }
        }
        /* Real files rarely say /DeviceRGB: a JPEG that went through a print
           driver or a converter usually says /ICCBased with a profile stream.
           Refusing those refused most ordinary pictures, so the number of
           components in the profile is read instead of the name. */
        function iccComponents(obj) {
          /* the ICC entry is a stream, and a stream keeps its entries on .dict */
          try {
            var tgt = obj && obj.dict ? obj.dict : obj;
            if (!tgt || !tgt.get) return 0;
            return num(tgt.get(Name.of('N')));
          } catch (e) { return 0; }
        }
        function csInfo(d) {
          var raw = get(d, 'ColorSpace');
          var name = nm(raw);
          if (name === 'DeviceGray' || name === 'CalGray') return { ch: 1, name: name };
          if (name === 'DeviceRGB' || name === 'CalRGB') return { ch: 3, name: name };
          if (name === 'ICCBased') {
            var n = iccComponents(raw);
            return (n === 1 || n === 3) ? { ch: n, name: 'ICCBased' } : { ch: 0, name: 'ICCBased' };
          }
          var arr = arrOf(d.get(Name.of('ColorSpace')));
          if (arr.length) {
            var first = nm(arr[0]);
            if (first === 'ICCBased') {
              var n2 = iccComponents(arr[1]);
              return (n2 === 1 || n2 === 3) ? { ch: n2, name: 'ICCBased' } : { ch: 0, name: 'ICCBased' };
            }
            if (first === 'DeviceGray' || first === 'CalGray') return { ch: 1, name: first };
            if (first === 'DeviceRGB' || first === 'CalRGB') return { ch: 3, name: first };
            return { ch: 0, name: first };
          }
          if (!name) return { ch: 3, name: '' };
          return { ch: 0, name: name };
        }
        function asciiHex(src) {
          var out = [], hi = -1;
          for (var i = 0; i < src.length; i++) {
            var c = src[i], v;
            if (c === 62) break;
            if (c >= 48 && c <= 57) v = c - 48;
            else if (c >= 65 && c <= 70) v = c - 55;
            else if (c >= 97 && c <= 102) v = c - 87;
            else continue;
            if (hi < 0) hi = v; else { out.push(hi * 16 + v); hi = -1; }
          }
          if (hi >= 0) out.push(hi * 16);
          return new Uint8Array(out);
        }
        function ascii85(src) {
          var out = [], s = '';
          for (var k = 0; k < src.length; k++) {
            var c = src[k];
            if (c === 126) break;            // "~>"
            if (c <= 32) continue;
            s += String.fromCharCode(c);
          }
          var vals = [];
          for (var j = 0; j < s.length; j++) {
            var ch = s.charAt(j);
            if (ch === 'z' && !vals.length) { out.push(0, 0, 0, 0); continue; }
            vals.push(ch.charCodeAt(0) - 33);
            if (vals.length === 5) {
              var v = (((vals[0] * 85 + vals[1]) * 85 + vals[2]) * 85 + vals[3]) * 85 + vals[4];
              out.push((v >>> 24) & 255, (v >>> 16) & 255, (v >>> 8) & 255, v & 255);
              vals = [];
            }
          }
          if (vals.length) {
            var m = vals.length;
            while (vals.length < 5) vals.push(84);
            var v2 = (((vals[0] * 85 + vals[1]) * 85 + vals[2]) * 85 + vals[3]) * 85 + vals[4];
            var tail = [(v2 >>> 24) & 255, (v2 >>> 16) & 255, (v2 >>> 8) & 255, v2 & 255];
            for (var q = 0; q < m - 1; q++) out.push(tail[q]);
          }
          return new Uint8Array(out);
        }
        /* ASCII85 and ASCIIHex are wrappers around the real encoding, not image
           formats, so they are peeled off before the image is read. */
        function stripAscii(bytes, filters) {
          var fl = filters.slice(), data = bytes;
          while (fl.length && (fl[0] === 'ASCII85Decode' || fl[0] === 'A85' || fl[0] === 'ASCIIHexDecode' || fl[0] === 'AHx')) {
            var kind = fl.shift();
            try { data = (kind === 'ASCIIHexDecode' || kind === 'AHx') ? asciiHex(data) : ascii85(data); }
            catch (e) { return { bytes: bytes, filters: filters }; }
          }
          return { bytes: data, filters: fl };
        }
        function streamBytes(stream) {
          try { return stream.contents || (stream.getContents ? stream.getContents() : null); } catch (e) { return null; }
        }
        function toRGBA(d, stream, w, h) {
          var pre = stripAscii(streamBytes(stream) || new Uint8Array(0), arrOf(d.get(Name.of('Filter'))).map(nm));
          var filters = pre.filters;
          var info = csInfo(d);
          var bpc = num(d.get(Name.of('BitsPerComponent'))) || 8;
          var bytes = pre.bytes;
          if (!bytes || !bytes.length) return Promise.resolve(null);
          if (filters.length === 1 && filters[0] === 'DCTDecode') {
            var blob = new Blob([bytes], { type: 'image/jpeg' });
            var draw = function (img) {
              var c = document.createElement('canvas');
              c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h));
              var g = c.getContext('2d');
              g.drawImage(img, 0, 0, c.width, c.height);
              var id = g.getImageData(0, 0, c.width, c.height);
              c.width = 0; c.height = 0;
              return id;
            };
            if (typeof createImageBitmap === 'function') {
              return createImageBitmap(blob).then(function (bmp) {
                var id = draw(bmp);
                try { bmp.close && bmp.close(); } catch (e) {}
                return id;
              }).catch(function () { return null; });
            }
            return new Promise(function (res) {
              var img = new Image();
              img.onload = function () { try { res(draw(img)); } catch (e) { res(null); } };
              img.onerror = function () { res(null); };
              img.src = URL.createObjectURL(blob);
            });
          }
          if (bpc !== 8) return Promise.resolve(null);
          var ch = info.ch;
          if (!ch) return Promise.resolve(null);
          var raw;
          if (!filters.length) raw = bytes;
          else if (filters.length === 1 && filters[0] === 'FlateDecode') {
            try { raw = zlib.unzlibSync(bytes); } catch (e) { return Promise.resolve(null); }
          } else return Promise.resolve(null);
          var parms = parmsOf(d, w, ch);
          if (parms && parms.Predictor) {
            try { raw = unpredict(raw, parms, ch, 8, w); } catch (e) { return Promise.resolve(null); }
          }
          if (raw.length < w * h * ch) return Promise.resolve(null);
          var px = new Uint8ClampedArray(w * h * 4);
          for (var i = 0; i < w * h; i++) {
            if (ch === 3) { px[i * 4] = raw[i * 3]; px[i * 4 + 1] = raw[i * 3 + 1]; px[i * 4 + 2] = raw[i * 3 + 2]; }
            else { px[i * 4] = px[i * 4 + 1] = px[i * 4 + 2] = raw[i]; }
            px[i * 4 + 3] = 255;
          }
          return Promise.resolve(new ImageData(px, w, h));
        }
        /* The soft mask is an 8-bit grey image: 0 is invisible, 255 is solid. */
        function alphaOf(stream, w, h) {
          try {
            var d = stream.dict;
            if (!d) return null;
            var pre = stripAscii(streamBytes(stream) || new Uint8Array(0), arrOf(d.get(Name.of('Filter'))).map(nm));
            var filters = pre.filters;
            var bpc = num(d.get(Name.of('BitsPerComponent'))) || 8;
            if (bpc !== 8) return null;
            var bytes = pre.bytes;
            if (!bytes || !bytes.length) return null;
            var raw;
            if (!filters.length) raw = bytes;
            else if (filters.length === 1 && filters[0] === 'FlateDecode') raw = zlib.unzlibSync(bytes);
            else return null;
            var parms = parmsOf(d, w, 1);
            if (parms && parms.Predictor) raw = unpredict(raw, parms, 1, 8, w);
            if (raw.length < w * h) return null;
            return raw;
          } catch (e) { return null; }
        }
        function compositeMasked(job) {
          return toRGBA(job.d, job.stream, job.w, job.h).then(function (id) {
            if (!id) { skipped.other = (skipped.other || 0) + 1; return null; }
            var px = id.data, n = job.w * job.h;
            if (job.soft) {
              var alpha = alphaOf(job.soft, job.w, job.h);
              if (!alpha) { skipped.other = (skipped.other || 0) + 1; return null; }
              for (var i = 0; i < n; i++) px[i * 4 + 3] = alpha[i];
            } else if (job.key) {
              /* A colour-key mask names one colour that should disappear. */
              var k = job.key;
              var r0 = Math.round(k[0] * 255), r1 = Math.round(k[1] * 255);
              var g0 = Math.round(k[2] * 255), g1 = Math.round(k[3] * 255);
              var b0 = Math.round(k[4] * 255), b1 = Math.round(k[5] * 255);
              for (var j = 0; j < n; j++) {
                var o = j * 4;
                if (px[o] >= r0 && px[o] <= r1 && px[o + 1] >= g0 && px[o + 1] <= g1 && px[o + 2] >= b0 && px[o + 2] <= b1) px[o + 3] = 0;
              }
            }
            var c = document.createElement('canvas');
            c.width = job.w; c.height = job.h;
            c.getContext('2d').putImageData(id, 0, 0);
            return new Promise(function (res) {
              c.toBlob(function (b) { res(b); }, 'image/png');
            }).then(function (blob) {
              c.width = 0; c.height = 0;
              if (!blob) { skipped.other = (skipped.other || 0) + 1; return null; }
              return blob.arrayBuffer().then(function (buf) {
                return { name: job.label + '.png', data: new Uint8Array(buf) };
              });
            });
          }).catch(function () { skipped.other = (skipped.other || 0) + 1; return null; });
        }
        doc.getPages().forEach(function (page, pi) {
          var res = page.node.Resources();
          if (!res) return;
          var xo = get(res, 'XObject');
          if (!xo || !xo.entries) return;
          xo.entries().forEach(function (en) {
            var key = en[0].asString ? en[0].asString() : String(en[0]);
            var ref = en[1];
            var refKey = ref && ref.toString ? ref.toString() : key;
            if (seen[refKey]) return;
            seen[refKey] = 1;
            var stream = resolve(ref);
            if (!stream || !stream.dict) return;
            var d = stream.dict;
            if (nm(d.get(Name.of('Subtype'))) !== 'Image') return;
            var mask = d.get(Name.of('ImageMask'));
            if (mask && String(mask) !== 'false') { skipped.mask = (skipped.mask || 0) + 1; return; }
            var softMask = null, keyMask = null;
            try {
              var smv = resolve(d.get(Name.of('SMask')));
              if (smv && smv.dict) softMask = smv;
              else {
                var mkv = resolve(d.get(Name.of('Mask')));
                if (mkv && mkv.asArray) {
                  var ka = mkv.asArray().map(function (x) { return +x.asNumber(); });
                  if (ka.length === 6) keyMask = ka;
                }
              }
            } catch (e) { softMask = null; keyMask = null; }
            var w = num(d.get(Name.of('Width'))), h = num(d.get(Name.of('Height')));
            if (!w || !h || Math.min(w, h) < minSide) { skipped.small = (skipped.small || 0) + 1; return; }
            var bpc = num(d.get(Name.of('BitsPerComponent'))) || 8;
            var info = csInfo(d);
            var pre = stripAscii(stream.contents || (stream.getContents ? stream.getContents() : new Uint8Array(0)), arrOf(d.get(Name.of('Filter'))).map(nm));
            var filters = pre.filters, bytes = pre.bytes;
            if (!bytes || !bytes.length) { skipped.other = (skipped.other || 0) + 1; return; }
            var label = 'p' + (pi + 1) + '-' + safeName(key.replace(/^\//, ''), 'image');
            if (softMask || keyMask) {
              pending.push({ d: d, stream: stream, w: w, h: h, label: label, soft: softMask, key: keyMask });
              return;
            }
            if (filters.length === 1 && filters[0] === 'DCTDecode' && bpc === 8 && info.ch) {
              out.push({ name: label + '.jpg', data: bytes });
              return;
            }
            /* Some writers (pdf-lib among them) store a PNG as raw pixels with no
               filter at all, so an unfiltered image is a real case, not a corrupt one. */
            if (!filters.length && bpc === 8 && info.ch) {
              var chRaw = info.ch;
              if (bytes.length >= w * h * chRaw) {
                out.push({ name: label + '.png', data: pngEncode(w, h, bytes, chRaw, zlib.zlibSync) });
                return;
              }
            }
            if (filters.length === 1 && filters[0] === 'FlateDecode' && bpc === 8 && info.ch) {
              var parms = null;
              try {
                var dp = get(d, 'DecodeParms');
                if (dp && dp.get) {
                  parms = {
                    Predictor: num(dp.get(Name.of('Predictor'))),
                    Colors: num(dp.get(Name.of('Colors'))) || info.ch,
                    Columns: num(dp.get(Name.of('Columns'))) || w,
                    BitsPerComponent: num(dp.get(Name.of('BitsPerComponent'))) || 8
                  };
                }
              } catch (e) { parms = null; }
              var raw;
              try { raw = zlib.unzlibSync(bytes); } catch (e) {
                if (global.FF_DEBUG) console.log('unzlib failed', e && e.message, 'fflate?', !!(zlib && zlib.unzlibSync));
                skipped.other = (skipped.other || 0) + 1; return;
              }
              if (global.FF_DEBUG) console.log('inflated', raw.length, 'need', w * h * info.ch, 'parms', JSON.stringify(parms));
              var ch = info.ch;
              try { raw = unpredict(raw, parms, ch, 8, w); } catch (e) { skipped.other = (skipped.other || 0) + 1; return; }
              if (raw.length < w * h * ch) { skipped.other = (skipped.other || 0) + 1; return; }
              out.push({ name: label + '.png', data: pngEncode(w, h, raw, ch, zlib.zlibSync) });
              return;
            }
            skipped.other = (skipped.other || 0) + 1;
          });
        });
        var chain = Promise.resolve();
        pending.forEach(function (job) {
          chain = chain.then(function () { return compositeMasked(job); }).then(function (f) { if (f) out.push(f); });
        });
        return chain.then(function () {
        if (!out.length) {
          var why = (skipped.mask ? 'masked ' : '') + (skipped.small ? 'tiny ' : '') + (skipped.other ? 'unsupported ' : '');
          throw codedError('لا توجد صور قابلة للاستخراج في هذا الملف' + (why ? ' (' + why.trim() + ')' : '') + '. / No extractable images in this file' + (why ? ' (' + why.trim() + ')' : '') + '.', 'NO_IMAGES');
        }
        var files = out.map(function (f) { return { name: f.name, data: f.data }; });
        if (files.length === 1) {
          var only = files[0];
          return { blob: new Blob([only.data], { type: /\.png$/.test(only.name) ? 'image/png' : 'image/jpeg' }), name: base(file.name) + '-' + only.name, note: 'pdf-images', count: 1, skipped: skipped };
        }
        return zipFiles(files).then(function (z) {
          return { blob: z, name: base(file.name) + '-images.zip', note: 'zip-images', count: files.length, skipped: skipped };
        });
        });
      });
    }).catch(function (e) {
      if (global.FF_DEBUG) console.log('extract images error', e && e.message);
      throw (e && e.code) ? e : pdfLibFail(e);
    });
  }

  /* ================= Batch 3: redaction, target-size compression, comparison ================= */
  var MSG_REDACT_NONE = 'لم تحدد أي منطقة للحجب. اسحب على الصفحة لتحديد ما تريد حجبه. / No area marked. Drag on the page to mark what should be hidden.';
  var MSG_TARGET_BAD = 'اكتب حجمًا مستهدفًا أكبر من صفر. / Type a target size above zero.';
  var MSG_CMP_BIG = 'المقارنة ترسم كل صفحة من الملفين، فلا تعمل على أكثر من 150 صفحة على الهاتف. / The comparison draws every page of both files, so it does not run on more than 150 pages on a phone.';

  /* Redaction is the one tool where "cover" is not good enough: a black box drawn
     over a live text page leaves the words underneath, and any text extraction
     pulls them straight back out. The marked pages are therefore drawn to an
     image and the original page is dropped, so the hidden text is really gone. */
  function redactPdf(file, o) {
    o = o || {};
    var boxes = (o.boxes || []).filter(function (b) {
      return b && b.w > 0.002 && b.h > 0.002;
    });
    if (!boxes.length) return Promise.reject(codedError(MSG_REDACT_NONE, 'REDACT_NONE'));
    var all = !!o.allPages;
    var only = Math.max(1, Math.round(+o.page || 1));
    var quality = Math.max(40, Math.min(95, +o.quality || 82));
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      var PDFLib = r[0];
      return Promise.all([pdfPagesReady(PDFLib, file), openPdf(file)]).then(function (d) {
        var doc = d[0], pdf = d[1];
        var n = doc.getPageCount();
        var targets = {};
        if (all) { for (var i = 1; i <= n; i++) targets[i] = 1; }
        else targets[Math.min(n, only)] = 1;
        return PDFLib.PDFDocument.create().then(function (out) {
          var chain = Promise.resolve();
          var redacted = 0;
          for (var p = 1; p <= n; p++) (function (num) {
            chain = chain.then(function () {
              if (!targets[num]) {
                /* Pages are copied from the source into the new document; asking
                   the source to copy into itself fails across documents. */
                return out.copyPages(doc, [num - 1]).then(function (pp) { out.addPage(pp[0]); });
              }
              return pdf.getPage(num).then(function (page) {
                var v0 = page.getViewport({ scale: 1 });
                var longest = Math.max(v0.width, v0.height) || 1;
                var scale = Math.min(3, Math.max(1, 1800 / longest));
                var vp = page.getViewport({ scale: scale });
                var c = document.createElement('canvas');
                c.width = Math.max(1, Math.round(vp.width));
                c.height = Math.max(1, Math.round(vp.height));
                var ctx = c.getContext('2d');
                ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
                return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
                  ctx.fillStyle = '#000';
                  boxes.forEach(function (b) {
                    var x = Math.max(0, b.x) * c.width;
                    var y = Math.max(0, b.y) * c.height;
                    var w = Math.min(1 - b.x, b.w) * c.width;
                    var h = Math.min(1 - b.y, b.h) * c.height;
                    ctx.fillRect(Math.round(x), Math.round(y), Math.ceil(w), Math.ceil(h));
                  });
                  return canvasBlob(c, 'image/jpeg', quality / 100).then(function (blob) {
                    c.width = 0; c.height = 0;
                    return blob.arrayBuffer().then(function (ab) {
                      return out.embedJpg(new Uint8Array(ab)).then(function (img) {
                        var pw = v0.width, ph = v0.height;
                        var page2 = out.addPage([pw, ph]);
                        page2.drawImage(img, { x: 0, y: 0, width: pw, height: ph });
                        redacted++;
                      });
                    });
                  });
                });
              });
            });
          })(p);
          return chain.then(function () { return out.save(); }).then(function (bytes) {
            var blob = blobOf(bytes, 'application/pdf');
            return { blob: blob, name: base(file.name) + '-redacted.pdf', note: 'pdf-redacted', pages: n, redacted: redacted, boxes: boxes.length, after: blob.size, before: file.size };
          });
        });
      });
    }).catch(function (e) { throw (e && e.code) ? e : pdfLibFail(e); });
  }

  /* Compress to a size the user names, instead of a quality slider that has no
     predictable result. Each attempt is a full render, so the number of passes
     is capped: on a phone a long file cannot afford ten of them. */
  function compressToSize(file, o) {
    o = o || {};
    var target = Math.round(+o.target || 0);
    if (!(target > 0)) return Promise.reject(codedError(MSG_TARGET_BAD, 'TARGET_BAD'));
    var steps = [];
    [[1600, 70], [1400, 60], [1200, 50], [1000, 45], [900, 38], [800, 32], [700, 28], [600, 25]].forEach(function (s) {
      steps.push({ maxDim: s[0], quality: s[1] });
    });
    var best = null, attempts = 0;
    function attempt(i) {
      if (i >= steps.length) return Promise.resolve(best);
      var s = steps[i];
      attempts++;
      return rasterPages(file, { quality: s.quality, maxDim: s.maxDim, onProgress: o.onProgress }).then(function (pages) {
        var blob = buildPdfFromJpegs(pages);
        best = { blob: blob, maxDim: s.maxDim, quality: s.quality, pages: pages.length };
        if (blob.size <= target) return best;
        return attempt(i + 1);
      });
    }
    return attempt(0).then(function (r) {
      if (!r) throw codedError(MSG_BADPDF, 'PDF_INVALID');
      var hit = r.blob.size <= target;
      return {
        blob: r.blob, name: base(file.name) + '-compressed.pdf', note: hit ? 'pdf-target' : 'pdf-target-miss',
        before: file.size, after: r.blob.size, pages: r.pages, attempts: attempts, target: target, hit: hit
      };
    }).catch(function (e) { throw (e && e.code) ? e : pdfLibBad(e); });
  }
  function pdfLibBad(e) { return (e && e.message) ? e : codedError(MSG_BADPDF, 'PDF_INVALID'); }

  /* Side-by-side page comparison: both documents are drawn at the same small
     width and every pixel is compared, so a moved word or a changed number
     shows up as a changed page even when the text is not extractable. */
  function comparePdfs(fileA, fileB, o) {
    o = o || {};
    var width = Math.max(200, Math.min(1200, +o.width || 420));
    var MAX_SHOTS = 40;
    function render(doc, num, scale) {
      return doc.getPage(num).then(function (page) {
        var vp = page.getViewport({ scale: scale });
        var c = document.createElement('canvas');
        c.width = Math.max(1, Math.round(vp.width));
        c.height = Math.max(1, Math.round(vp.height));
        var ctx = c.getContext('2d');
        ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
        return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
          return c;
        });
      });
    }
    function pageBox(doc, num) {
      return doc.getPage(num).then(function (pg) {
        var vp = pg.getViewport({ scale: 1 });
        return { w: vp.width, h: vp.height };
      });
    }
    /* A word that appears or disappears is a tiny share of a page's pixels: on A4,
       "HELLO" to "HELLO THERE" moves 0.07% of them, under the 0.1% that exists to ignore
       antialiasing and encoder noise. So the words are compared as well, and any word
       added or removed makes the page a change even when the pixels barely move. */
    function pageText(doc, num) {
      return doc.getPage(num).then(function (pg) {
        return pg.getTextContent().then(function (tc) {
          return tc.items.map(function (it) { return it.str + (it.hasEOL ? '\n' : ''); }).join('');
        });
      }).catch(function () { return ''; });
    }
    function words(s) {
      return String(s == null ? '' : s).replace(/\s+/g, ' ').trim().split(' ').filter(Boolean);
    }
    function textChange(ta, tb) {
      if (ta == null || tb == null) return null;
      var a = words(ta), b = words(tb);
      if (a.join(' ') === b.join(' ')) return null;
      var left = Object.create(null);
      a.forEach(function (w) { left[w] = (left[w] || 0) + 1; });
      var added = [];
      b.forEach(function (w) { if (left[w]) left[w]--; else added.push(w); });
      var removed = [];
      Object.keys(left).forEach(function (w) { for (var i = 0; i < left[w]; i++) removed.push(w); });
      /* Same words in another order is a reflow, not new content: the pixel comparison
         already reports a moved page, and calling it a text change would be wrong. */
      if (!added.length && !removed.length) return null;
      return { added: added.slice(0, 8), removed: removed.slice(0, 8), addedCount: added.length, removedCount: removed.length };
    }
    function describeWords(td) {
      var bits = [];
      if (td.addedCount) bits.push('+' + td.addedCount + (td.addedCount > 1 ? ' words' : ' word') + ' (' + td.added.slice(0, 4).map(function (w) { return esc(w); }).join(', ') + (td.addedCount > 4 ? ', ...' : '') + ')');
      if (td.removedCount) bits.push('-' + td.removedCount + (td.removedCount > 1 ? ' words' : ' word') + ' (' + td.removed.slice(0, 4).map(function (w) { return esc(w); }).join(', ') + (td.removedCount > 4 ? ', ...' : '') + ')');
      return bits.join(', ');
    }
    function diff(a, b) {
      var w = Math.min(a.width, b.width), h = Math.min(a.height, b.height);
      if (!w || !h) return 1;
      var ca = document.createElement('canvas'); ca.width = w; ca.height = h;
      var cb = document.createElement('canvas'); cb.width = w; cb.height = h;
      var xa = ca.getContext('2d'), xb = cb.getContext('2d');
      xa.fillStyle = '#fff'; xa.fillRect(0, 0, w, h);
      xb.fillStyle = '#fff'; xb.fillRect(0, 0, w, h);
      xa.drawImage(a, 0, 0, w, h); xb.drawImage(b, 0, 0, w, h);
      var da = xa.getImageData(0, 0, w, h).data, db = xb.getImageData(0, 0, w, h).data;
      var changed = 0, total = w * h;
      for (var i = 0; i < da.length; i += 4) {
        if (Math.abs(da[i] - db[i]) > 16 || Math.abs(da[i + 1] - db[i + 1]) > 16 || Math.abs(da[i + 2] - db[i + 2]) > 16) changed++;
      }
      return changed / total;
    }
    function ptSize(b) { return b ? Math.round(b.w) + '\u00d7' + Math.round(b.h) + ' pt' : '?'; }
    return Promise.all([openPdf(fileA), openPdf(fileB)]).then(function (d) {
      var A = d[0], B = d[1];
      var n = Math.max(A.numPages, B.numPages);
      /* Every page of both files is drawn, so a 500-page pair would lock a phone
         for many minutes; the cap says so instead. */
      if (n > 150) throw codedError(MSG_CMP_BIG, 'CMP_TOO_BIG');
      var rows = [], chain = Promise.resolve(), changedPages = 0, textChangedPages = 0;
      for (var p = 1; p <= n; p++) (function (num) {
        chain = chain.then(function () {
          var hasA = num <= A.numPages, hasB = num <= B.numPages;
          return Promise.all([
            hasA ? pageBox(A, num) : null,
            hasB ? pageBox(B, num) : null,
            hasA ? pageText(A, num) : null,
            hasB ? pageText(B, num) : null
          ]).then(function (bx) {
            var ba = bx[0], bb = bx[1];
            return Promise.all([
              hasA ? render(A, num, width / ba.w) : null,
              hasB ? render(B, num, width / bb.w) : null
            ]).then(function (cs) { return { cs: cs, ba: ba, bb: bb, ta: bx[2], tb: bx[3] }; });
          }).then(function (r2) {
            var a = r2.cs[0], b = r2.cs[1], ba = r2.ba, bb = r2.bb;
            var td = textChange(r2.ta, r2.tb);
            var ratio;
            if (!a || !b) ratio = 1;
            else ratio = diff(a, b);
            /* Two blank pages of different sizes are not the same page. The pixel
               comparison only looks at the smaller of the two, so a blank A4 against a
               blank Letter page used to come out identical. */
            var sameSize = !!(ba && bb) && Math.abs(ba.w - bb.w) <= 1 && Math.abs(ba.h - bb.h) <= 1;
            var changed = ratio > 0.001 || !a || !b || !sameSize || !!td;
            if (changed) changedPages++;
            if (td) textChangedPages++;
            var shotA = '', shotB = '';
            if (changed && changedPages <= MAX_SHOTS) {
              if (a) shotA = a.toDataURL('image/jpeg', 0.6);
              if (b) shotB = b.toDataURL('image/jpeg', 0.6);
            }
            rows.push({ page: num, ratio: ratio, inA: hasA, inB: hasB, shotA: shotA, shotB: shotB, sameSize: sameSize, sizeA: ba, sizeB: bb, textDiff: td });
            if (a) { a.width = 0; a.height = 0; }
            if (b) { b.width = 0; b.height = 0; }
            if (o.onProgress) o.onProgress(num / n);
          });
        });
      })(p);
      return chain.then(function () {
        var nameA = safeName(fileA.name, 'first'), nameB = safeName(fileB.name, 'second');
        var html = '<!doctype html><html lang="en"><meta charset="utf-8">' +
          '<meta name="viewport" content="width=device-width, initial-scale=1">' +
          '<title>' + esc('Compare: ' + nameA + ' / ' + nameB) + '</title>' +
          '<style>body{font:15px/1.5 system-ui,sans-serif;margin:24px;color:#111827}' +
          'h1{font-size:20px}table{border-collapse:collapse;width:100%;margin-top:16px}' +
          'th,td{border-bottom:1px solid #e5e7eb;padding:8px;text-align:start;vertical-align:top;font-size:13px}' +
          'th{background:#f9fafb}img{max-width:100%;display:block;border:1px solid #e5e7eb}' +
          '.same{color:#047857}.diff{color:#b91c1c;font-weight:600}.pair{display:flex;gap:8px}' +
          '.pair>div{flex:1;min-width:0}.cap{font-size:11px;color:#6b7280}</style>' +
          '<h1>' + esc(nameA + '  vs  ' + nameB) + '</h1>' +
          '<p>' + esc(A.numPages + ' page(s) in the first file, ' + B.numPages + ' in the second. ' +
            changedPages + ' page(s) differ' + (textChangedPages ? ' (' + textChangedPages + ' with a text change)' : '') + '.') + '</p>' +
          '<p style="color:#6b7280;font-size:13px">Every page was drawn at ' + width + ' px wide and compared pixel by pixel, ' +
          'so a moved word or a changed number counts. Colours and antialiasing can also count as a change.</p>' +
          '<table><thead><tr><th>Page</th><th>Change</th><th>First file</th><th>Second file</th></tr></thead><tbody>';
        rows.forEach(function (r) {
          var isDiff = r.ratio > 0.001 || !r.inA || !r.inB || r.sameSize === false || !!r.textDiff;
          var label;
          if (!r.inA) label = 'only in the second file';
          else if (!r.inB) label = 'only in the first file';
          else {
            label = (r.ratio * 100).toFixed(2) + '%';
            if (r.sameSize === false) {
              label += ' \u00b7 different page size (' + ptSize(r.sizeA) + ' vs ' + ptSize(r.sizeB) + ')';
            }
            if (r.textDiff) label += ' \u00b7 text changed: ' + describeWords(r.textDiff);
          }
          html += '<tr><td>' + r.page + '</td><td class="' + (isDiff ? 'diff' : 'same') + '">' +
            label + '</td><td>' + (r.shotA ? '<img alt="" src="' + r.shotA + '">' : '') + '</td><td>' +
            (r.shotB ? '<img alt="" src="' + r.shotB + '">' : '') + '</td></tr>';
        });
        html += '</tbody></table></html>';
        return {
          blob: textBlob(html, 'text/html'), name: 'compare-' + nameA + '-vs-' + nameB + '.html',
          note: 'pdf-compare', pages: n, pagesA: A.numPages, pagesB: B.numPages, changed: changedPages
        };
      });
    }).catch(function (e) { throw (e && e.code) ? e : pdfLibFail(e); });
  }

  /* N-up: several source pages printed on one sheet. It reuses the same
     embedding as the page-size tool (a form XObject, so text stays text) but
     keeps its own copy of the rotation handling so the page-size path is not
     touched at all. */
  function nupPdf(file, o) {
    o = o || {};
    var per = (+o.perSheet === 4) ? 4 : 2;
    var name = o.paper || 'a4';
    var margin = Math.max(0, Math.min(72, o.margin == null ? 18 : +o.margin));
    var gap = Math.max(0, Math.min(36, o.gap == null ? 8 : +o.gap));
    var border = o.border !== false;
    var orient = o.orient || 'auto';
    return Promise.all([loadPdfLib(), readBuf(file)]).then(function (r) {
      var PDFLib = r[0];
      return pdfPagesReady(PDFLib, file).then(function (src) {
        return PDFLib.PDFDocument.create().then(function (out) {
          var pages = src.getPages();
          /* A sheet holds whole pages only; the last sheet can be short. */
          var sheets = Math.ceil(pages.length / per);
          var tw = paperSize(name, orient === 'auto' ? (per === 4 ? 'portrait' : 'landscape') : orient, 595, 842);
          var cols = per === 4 ? 2 : (tw[0] > tw[1] ? 2 : 1);
          var rows = per === 4 ? 2 : (tw[0] > tw[1] ? 1 : 2);
          var cellW = (tw[0] - 2 * margin - (cols - 1) * gap) / cols;
          var cellH = (tw[1] - 2 * margin - (rows - 1) * gap) / rows;
          var chain = Promise.resolve();
          for (var s = 0; s < sheets; s++) (function (si) {
            chain = chain.then(function () {
              var sheet = out.addPage([tw[0], tw[1]]);
              var chain2 = Promise.resolve();
              for (var k = 0; k < per; k++) (function (kk) {
                var idx = si * per + kk;
                if (idx >= pages.length) return;
                chain2 = chain2.then(function () {
                  var sp = pages[idx];
                  return out.embedPages([sp]).then(function (emb) {
                    var embPage = emb[0];
                    var mb = sp.getMediaBox();
                    var rot = ((sp.getRotation().angle % 360) + 360) % 360;
                    var vw = mb.width, vh = mb.height;
                    if (rot === 90 || rot === 270) { vw = mb.height; vh = mb.width; }
                    var col = kk % cols, row = Math.floor(kk / cols);
                    var cx = margin + col * (cellW + gap);
                    var cy = tw[1] - margin - (row + 1) * cellH - row * gap;
                    var sc = Math.min(cellW / vw, cellH / vh);
                    var dw = vw * sc, dh = vh * sc;
                    var bx = cx + (cellW - dw) / 2, by = cy + (cellH - dh) / 2;
                    var turn = (360 - rot) % 360;
                    if (turn === 90) sheet.drawPage(embPage, { x: bx + dw, y: by, width: dh, height: dw, rotate: PDFLib.degrees(90) });
                    else if (turn === 180) sheet.drawPage(embPage, { x: bx + dw, y: by + dh, width: dw, height: dh, rotate: PDFLib.degrees(180) });
                    else if (turn === 270) sheet.drawPage(embPage, { x: bx, y: by + dh, width: dh, height: dw, rotate: PDFLib.degrees(270) });
                    else sheet.drawPage(embPage, { x: bx, y: by, width: dw, height: dh });
                    if (border) {
                      sheet.drawRectangle({
                        x: cx, y: cy, width: cellW, height: cellH,
                        borderColor: PDFLib.rgb(0.8, 0.8, 0.8), borderWidth: 0.5
                      });
                    }
                  });
                });
              })(k);
              return chain2;
            });
          })(s);
          return chain.then(function () { return out.save(); }).then(function (bytes) {
            var blob = blobOf(bytes, 'application/pdf');
            return { blob: blob, name: base(file.name) + '-' + per + 'up.pdf', note: 'pdf-nup', pages: sheets, source: pages.length, perSheet: per, after: blob.size, before: file.size };
          });
        });
      });
    }).catch(function (e) { throw (e && e.code) ? e : pdfLibFail(e); });
  }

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
      /* A pair that is not in the table used to surface as "Unsupported: pdf >
         pdf" in English only, which told the reader nothing. */
      return Promise.reject(codedError(
        'لا يوجد تحويل من ' + e + ' إلى ' + to + ' في الموقع. اختر صيغة أخرى من القائمة. / There is no ' + e + ' to ' + to + ' conversion here. Pick another format from the list.',
        'UNSUPPORTED_PAIR'));

    },
    zipFiles: zipFiles,
    tools: { imagesToPdf: imagesToPdf, mergePdfs: mergePdfs, splitPdf: splitPdf, compressPdf: compressPdf, organizePdf: organizePdf, loadPdf: loadPdf, protectPdf: protectPdf, unlockPdf: unlockPdf, addPageNumbers: addPageNumbers, addWatermark: addWatermark, pagePreview: pagePreview, signPdf: signPdf, formFields: formFields, fillForm: fillForm, cropPdf: cropPdf, cropPdfFlatten: cropPdfFlatten, resizePdf: resizePdf, insertPages: insertPages, getMeta: getMeta, setMeta: setMeta, parseRangeGroups: parseRangeGroups, readBookmarks: readBookmarks, setBookmarks: setBookmarks, splitByBookmarks: splitByBookmarks, longImage: longImage, extractImages: extractImages, redactPdf: redactPdf, compressToSize: compressToSize, comparePdfs: comparePdfs, nupPdf: nupPdf },
    _internal: { detectTables: detectTables, splitColumns: splitColumns, lineify: lineify, structureDoc: structureDoc, checkExtractable: checkExtractable, pdfParagraphs: pdfParagraphs, parseCsv: parseCsv, ocrJob: ocrJob, ocrPrep: ocrPrep, ocrInkCrop: ocrInkCrop, ocrSkew: ocrSkew, ocrScale: ocrScale, ocrGrey: ocrGrey, ocrFlatten: ocrFlatten, ocrCanvasFromImage: ocrCanvasFromImage, ocrWorker: ocrWorker, ocrOtsu: ocrOtsu, ocrRotate: ocrRotate, ocrRepairNumbers: ocrRepairNumbers, buildDocx: buildDocx, parseRanges: parseRanges }
  };
})(window);
