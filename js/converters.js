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
    // pdf.js reverses the 3-letter lam-lam-ha ligature of the word Allah (shows as alef+ha+lam+lam)
    return AR.test(s) ? s.normalize('NFKC').replace(/\u0627\u0647\u0644\u0644/g, '\u0627\u0644\u0644\u0647') : s;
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
      d.querySelectorAll('source,video,audio,canvas,svg image').forEach(function (e) { e.remove(); });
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
  add('pdf', 'xlsx', 'Excel', pdfToExcel);
  add('pdf', 'ocr-txt', 'TXT (OCR)', ocrText);
  add('pdf', 'ocr-docx', 'Word (OCR)', ocrWord);
  add('pdf', 'png', 'PNG', pdfToImages('png'));
  add('pdf', 'jpg', 'JPG', pdfToImages('jpg'));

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

  add('html', 'pdf', 'PDF', htmlToPdf);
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
    _internal: { detectTables: detectTables, splitColumns: splitColumns, lineify: lineify, structureDoc: structureDoc, checkExtractable: checkExtractable, pdfParagraphs: pdfParagraphs, parseCsv: parseCsv, ocrJob: ocrJob, buildDocx: buildDocx, parseRanges: parseRanges }
  };
})(window);
