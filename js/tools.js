/* FileForge - PDF tools UI: images to PDF, merge, split, compress */
(function () {
  var T = window.I18N || {};
  function curLang() { return document.documentElement.lang === 'en' ? 'en' : 'ar'; }
  function t(k) { var d = T[curLang()] || T.ar || {}; return d[k] != null ? d[k] : (T.ar && T.ar[k]) || k; }

  var state = { img2pdf: [], merge: [], split: [], compress: [], protect: [], unlock: [], numbers: [], watermark: [], sign: [], forms: [], crop: [], pagesize: [], insert: [], meta: [], bookmarks: [], longimg: [], extract: [], redact: [], compare: [], nup: [] };
  var current = 'img2pdf';
  var input = document.getElementById('toolFile');
  var root = document.getElementById('pdfTools');
  if (!root || !input || !window.FF || !FF.tools) return;

  /* Messages are written as "Arabic / English" so that one string serves both
     languages. The interface shows only the half that matches what the reader
     chose; the split is the first " / " that is followed by a Latin letter, so a
     number like "3 / 12" inside the Arabic half stays where it is. */
  function pickLang(msg) {
    var str = String(msg == null ? '' : msg);
    var m = str.match(/^(.*?)\s\/\s(?=[A-Za-z"'\u2018\u2019(])/);
    if (!m) return str;
    return curLang() === 'en' ? str.slice(m[0].length) : m[1];
  }

  function fmt(b) {
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(2) + ' MB';
  }
  function base(n) { return String(n || 'file').replace(/\.[^.]+$/, ''); }
  function isPdf(f) { return /\.pdf$/i.test(f.name) || f.type === 'application/pdf'; }
  function isImg(f) { return /^image\/(jpeg|png|webp)$/.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name); }

  /* tabs */
  // Only the tool tabs carry data-tool. The two signature-mode buttons share the .tab
  // class, and the panel switch read their missing data-tool as "no panel", which hid the
  // whole PDF tools card the moment someone picked "draw" or "type".
  root.querySelectorAll('.tab[data-tool]').forEach(function (b) {
    b.addEventListener('click', function () {
      current = b.getAttribute('data-tool');
      root.querySelectorAll('.tab').forEach(function (x) { x.classList.toggle('on', x === b); });
      root.querySelectorAll('.panel').forEach(function (p) {
        p.hidden = p.getAttribute('data-panel') !== current;
      });
    });
  });

  /* file picker */
  root.querySelectorAll('[data-pick]').forEach(function (b) {
    b.addEventListener('click', function () {
      var tool = b.getAttribute('data-pick');
      input.value = '';
      if (tool === 'img2pdf') { input.accept = 'image/jpeg,image/png,image/webp'; input.multiple = true; }
      else if (tool === 'merge') { input.accept = 'application/pdf,.pdf'; input.multiple = true; }
      else { input.accept = 'application/pdf,.pdf'; input.multiple = false; }
      input.setAttribute('data-for', tool);
      input.click();
    });
  });

  /* The main converter refuses a file above this size with an explanation; the
     tool pickers used to take anything and let the tab die on a huge file. */
  var MAX_FILE = 300 * 1024 * 1024;
  function tooBig(f) {
    if (f.size <= MAX_FILE) return false;
    note(input.getAttribute('data-for') || current, t('tooBig').replace('NUM', Math.round(f.size / 1048576)), 'bad');
    return true;
  }
  input.addEventListener('change', function () {
    var tool = input.getAttribute('data-for') || current;
    var picked = Array.prototype.slice.call(input.files || []);
    if (!picked.length) return;
    picked = picked.filter(function (f) { return !tooBig(f); });
    if (!picked.length) return;
    var ok = [], bad = [];
    picked.forEach(function (f) {
      var good = tool === 'img2pdf' ? isImg(f) : isPdf(f);
      (good ? ok : bad).push(f);
    });
    if (tool === 'split' || tool === 'compress' || tool === 'organize' || tool === 'protect' || tool === 'unlock' || tool === 'numbers' || tool === 'watermark' || tool === 'sign' || tool === 'forms' || tool === 'crop' || tool === 'pagesize' || tool === 'insert' || tool === 'meta' || tool === 'bookmarks' || tool === 'longimg' || tool === 'extract' || tool === 'redact' || tool === 'compare' || tool === 'nup') state[tool] = ok.slice(0, 1);
    else state[tool] = state[tool].concat(ok);
    render(tool);
    if (tool === 'sign') { note('sign', '', ''); signLoad(state.sign[0]); }
    if (tool === 'forms') { note('forms', '', ''); formsLoad(state.forms[0]); }
    if (tool === 'crop') { note('crop', '', ''); cropLoad(state.crop[0]); }
    if (tool === 'meta') { note('meta', '', ''); metaLoad(state.meta[0]); }
    if (tool === 'bookmarks') { note('bookmarks', '', ''); bmLoad(state.bookmarks[0]); }
    if (tool === 'redact') { note('redact', '', ''); redactLoad(state.redact[0]); }
    if (tool === 'organize') {
      if (state.organize.length) orgLoad(state.organize[0]);
      else orgReset();
    }
    if (bad.length) note(tool, t('t_badtype'), 'bad');
  });

  function note(tool, text, cls) {
    var box = root.querySelector('[data-res="' + tool + '"]');
    if (!box) return;
    box.innerHTML = '';
    var p = document.createElement('div');
    p.className = cls || '';
    p.textContent = pickLang(text);
    box.appendChild(p);
  }

  function render(tool) {
    var ul = root.querySelector('[data-list="' + tool + '"]');
    if (!ul) return;
    ul.innerHTML = '';
    var arr = state[tool];
    arr.forEach(function (f, i) {
      var li = document.createElement('li');
      var num = document.createElement('span');
      num.className = 'onum';
      num.textContent = String(i + 1);
      var n = document.createElement('span');
      n.className = 'oname';
      n.textContent = f.name;
      var s = document.createElement('span');
      s.className = 'osize';
      s.textContent = fmt(f.size);
      li.appendChild(num);
      li.appendChild(n);
      li.appendChild(s);
      if (arr.length > 1) {
        var up = document.createElement('button');
        up.type = 'button'; up.className = 'omove'; up.textContent = '\u2191';
        up.title = t('t_up'); up.setAttribute('aria-label', t('t_up'));
        up.disabled = i === 0;
        up.addEventListener('click', function () { move(tool, i, -1); });
        var dn = document.createElement('button');
        dn.type = 'button'; dn.className = 'omove'; dn.textContent = '\u2193';
        dn.title = t('t_down'); dn.setAttribute('aria-label', t('t_down'));
        dn.disabled = i === arr.length - 1;
        dn.addEventListener('click', function () { move(tool, i, 1); });
        li.appendChild(up); li.appendChild(dn);
      }
      var rm = document.createElement('button');
      rm.type = 'button'; rm.className = 'omove'; rm.textContent = '\u00d7';
      rm.title = t('remove'); rm.setAttribute('aria-label', t('remove'));
      rm.addEventListener('click', function () {
        state[tool].splice(i, 1);
        render(tool);
        var box = root.querySelector('[data-res="' + tool + '"]');
        if (box) box.innerHTML = '';
      });
      li.appendChild(rm);
      ul.appendChild(li);
    });
  }

  function move(tool, i, d) {
    var a = state[tool], j = i + d;
    if (j < 0 || j >= a.length) return;
    var x = a[i]; a[i] = a[j]; a[j] = x;
    render(tool);
  }

  /* progress */
  function prog(tool) {
    var box = root.querySelector('[data-res="' + tool + '"]');
    box.innerHTML = '';
    var wrap = document.createElement('div');
    var bar = document.createElement('div'); bar.className = 'bar';
    var fill = document.createElement('i'); bar.appendChild(fill);
    var lbl = document.createElement('div'); lbl.className = 'muted'; lbl.textContent = t('working');
    wrap.appendChild(bar); wrap.appendChild(lbl);
    box.appendChild(wrap);
    return function (p) {
      fill.style.width = Math.round(Math.max(0, Math.min(1, p)) * 100) + '%';
    };
  }

  function showResult(tool, r, extra) {
    var box = root.querySelector('[data-res="' + tool + '"]');
    box.innerHTML = '';
    var head = document.createElement('div');
    head.className = 'ok';
    head.textContent = t('t_ready');
    box.appendChild(head);
    if (extra) box.appendChild(extra);
    var row = document.createElement('div');
    row.className = 'sizes';
    row.textContent = r.name + ' \u00b7 ' + fmt(r.blob.size);
    box.appendChild(row);
    var a = document.createElement('a');
    a.className = 'btn primary';
    a.href = URL.createObjectURL(r.blob);
    /* A download name comes from the user's own file name, so it is stripped of
       path separators and control characters before the browser sees it. */
    a.download = String(r.name || 'file').replace(/[\\/:*?"<>|\u0000-\u001f]/g, ' ').replace(/^[.\s]+/, '').slice(0, 120) || 'file';
    a.textContent = t('download');
    box.appendChild(a);
  }

  function fail(tool, e) {
    var box = root.querySelector('[data-res="' + tool + '"]');
    box.innerHTML = '';
    var d = document.createElement('div');
    d.className = 'bad';
    d.textContent = (e && e.message) ? pickLang(e.message) : t('failed');
    box.appendChild(d);
  }

  /* run buttons */
  root.querySelectorAll('[data-run]').forEach(function (btn) {
    btn.addEventListener('click', function () {
      var tool = btn.getAttribute('data-run');
      var files = state[tool];
      if (!files.length) { note(tool, t('t_needfiles'), 'bad'); return; }
      btn.disabled = true;
      var p = prog(tool);
      var job;
      if (tool === 'img2pdf') {
        job = FF.tools.imagesToPdf(files, {
          quality: +document.getElementById('tImgQ').value,
          name: base(files[0].name) + '-images',
          onProgress: p
        });
      } else if (tool === 'merge') {
        if (files.length < 2) { btn.disabled = false; note(tool, t('t_need2'), 'bad'); return; }
        job = FF.tools.mergePdfs(files, { name: base(files[0].name) + '-merged', onProgress: p });
      } else if (tool === 'split') {
        var perPage = document.getElementById('tPerPage').checked;
        var ranges = document.getElementById('tRanges').value;
        if (!perPage && !ranges.trim()) { btn.disabled = false; note(tool, t('t_norange'), 'bad'); return; }
        var perRange = document.getElementById('tPerRange').checked;
        job = FF.tools.splitPdf(files[0], { perPage: perPage, perRange: perRange, ranges: ranges, onProgress: p });
      } else if (tool === 'organize') {
        if (!org.items.length) { btn.disabled = false; note(tool, t('t_needfiles'), 'bad'); return; }
        job = FF.tools.organizePdf(files[0], {
          items: org.items.map(function (it) { return { src: it.src, rot: it.rot || 0 }; }),
          onProgress: p
        });
      } else if (tool === 'protect') {
        var ppw = (document.getElementById('tProtPw').value || '').trim();
        if (!ppw) { btn.disabled = false; note(tool, t('t_needpw'), 'bad'); return; }
        var lvlEl = document.getElementById('tProtLevel');
        job = FF.tools.protectPdf(files[0], { password: ppw, level: lvlEl ? lvlEl.value : 'aes', onProgress: p });
      } else if (tool === 'unlock') {
        // Empty is a real attempt: owner-password-only files have an empty user password.
        var upw = document.getElementById('tUnlockPw').value || '';
        job = FF.tools.unlockPdf(files[0], { password: upw, onProgress: p });
      } else if (tool === 'numbers') {
        job = FF.tools.addPageNumbers(files[0], {
          position: document.getElementById('tNumPos').value,
          style: document.getElementById('tNumStyle').value,
          /* 0 is a real start: the first page is numbered 0. Only an empty box
             falls back to 1, and a negative or junk value does too. */
          start: (function (v) {
            v = String(v == null ? '' : v).trim();
            if (!v) return 1;
            var n = Math.floor(+v);
            return (isFinite(n) && n >= 0) ? n : 1;
          })(document.getElementById('tNumStart').value),
          arabicDigits: document.getElementById('tNumAr').checked,
          onProgress: p
        });
      } else if (tool === 'watermark') {
        var wt = (document.getElementById('tWmText').value || '').trim();
        if (!wt) { btn.disabled = false; note(tool, t('t_needtext'), 'bad'); return; }
        job = FF.tools.addWatermark(files[0], {
          text: wt,
          opacity: (+document.getElementById('tWmOpacity').value || 18) / 100,
          size: +document.getElementById('tWmSize').value || 48,
          onProgress: p
        });
      } else if (tool === 'crop') {
        var cropAll = document.getElementById('cropAll').checked;
        var cropPages = cropAll ? null : [CR.page + 1];
        var flatEl = document.getElementById('cropFlatten');
        /* Two separate tools: the default only narrows the page and keeps the file
           editable, the other rebuilds the page from the kept area and really
           removes everything outside it. */
        job = (flatEl && flatEl.checked)
          ? FF.tools.cropPdfFlatten(files[0], { rect: CR.frac, pages: cropPages, onProgress: p })
          : FF.tools.cropPdf(files[0], { rect: CR.frac, pages: cropPages, onProgress: p });
      } else if (tool === 'pagesize') {
        job = FF.tools.resizePdf(files[0], {
          paper: document.getElementById('tPaper').value,
          orient: document.getElementById('tOrient').value,
          margin: +document.getElementById('tMargin').value || 0,
          onProgress: p
        });
      } else if (tool === 'insert') {
        if (!insertOther) { btn.disabled = false; note('insert', t('t_need_other'), 'bad'); return; }
        job = FF.tools.insertPages(files[0], insertOther, {
          after: +document.getElementById('tInsertAfter').value || 0,
          onProgress: p
        });
      } else if (tool === 'meta') {
        job = FF.tools.setMeta(files[0], {
          title: document.getElementById('tMetaTitle').value,
          author: document.getElementById('tMetaAuthor').value,
          subject: document.getElementById('tMetaSubject').value,
          keywords: document.getElementById('tMetaKeywords').value
        });
      } else if (tool === 'nup') {
        job = FF.tools.nupPdf(files[0], {
          perSheet: +document.getElementById('tNupPer').value,
          paper: document.getElementById('tNupPaper').value,
          orient: document.getElementById('tNupOrient').value,
          border: document.getElementById('tNupBorder').checked,
          onProgress: p
        });
      } else if (tool === 'compare') {
        if (!cmpOther) { btn.disabled = false; note('compare', t('t_need_second'), 'bad'); return; }
        job = FF.tools.comparePdfs(files[0], cmpOther, { width: 420, onProgress: p });
      } else if (tool === 'longimg') {
        job = FF.tools.longImage(files[0], {
          width: +document.getElementById('tLongW').value,
          type: document.getElementById('tLongFmt').value,
          quality: 82,
          onProgress: p
        });
      } else if (tool === 'extract') {
        job = FF.tools.extractImages(files[0], {
          minSide: +document.getElementById('tExtractMin').value || 0,
          onProgress: p
        });
      } else {
        var tgtEl = document.getElementById('tPdfTarget');
        var tgtMb = tgtEl ? +tgtEl.value : 0;
        if (tgtMb > 0) job = FF.tools.compressToSize(files[0], { target: Math.round(tgtMb * 1048576), onProgress: p });
        else job = FF.tools.compressPdf(files[0], {
          quality: +document.getElementById('tPdfQ').value,
          onProgress: p
        });
      }
      job.then(function (r) {
        var extra = null;
        if (tool === 'compress') {
          var noGain = r.note === 'pdf-no-gain';
          var diff = r.after - r.before;
          var pct = Math.round(Math.abs(diff) / r.before * 100);
          extra = document.createElement('div');
          extra.className = (diff <= 0 && !noGain) ? 'ok' : 'bad';
          extra.textContent = t('t_before') + ' ' + fmt(r.before) + ' \u00b7 ' +
            t('t_after') + ' ' + fmt(r.after) + ' \u00b7 ' +
            (noGain ? t('t_nogain') : (diff <= 0 ? t('t_shrank') : t('t_grew'))) + ' ';
          if (!noGain) {
            var pc = document.createElement('span');
            pc.setAttribute('dir', 'ltr');
            pc.textContent = pct + '%';
            extra.appendChild(pc);
          }
          var warn = document.createElement('div');
          warn.className = 'sizes';
          warn.textContent = t(noGain ? 'n_pdf_nogain' : 'n_pdf_raster');
          extra.appendChild(warn);
          /* A named target is a promise the tool cannot always keep. When the smallest
             file it reached is still bigger, the result says so and gives both numbers. */
          if (r.target > 0) {
            var tl = document.createElement('div');
            tl.className = r.hit ? 'sizes' : 'bad';
            tl.textContent = t(r.hit ? 't_target_res_hit' : 't_target_res_miss')
              .replace('NUM', fmt(r.target)).replace('NUM2', fmt(r.after));
            extra.appendChild(tl);
          }
        } else if (r.note === 'pdf-locked') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = t('n_pdf_locked_aes');
        } else if (r.note === 'pdf-locked-rc4') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = t('n_pdf_locked');
        } else if (r.note === 'pdf-unlocked') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = t('n_pdf_unlocked');
        } else if (r.note === 'pdf-numbers') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.pages || 0) + ' ' + t('t_pages') + ' \u00b7 ' + t('n_pdf_numbers');
        } else if (r.note === 'pdf-watermark') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.pages || 0) + ' ' + t('t_pages') + ' \u00b7 ' + t('n_pdf_watermark');
        } else if (r.note === 'pdf-cropped' || r.note === 'pdf-cropped-flat') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          var cropKey = r.note === 'pdf-cropped-flat'
            ? ((r.cropped >= r.pages) ? 'n_pdf_cropped_flat_all' : 'n_pdf_cropped_flat')
            : 'n_pdf_cropped';
          extra.textContent = t(cropKey) + ' ' + t(document.getElementById('cropAll').checked ? 'n_crop_all' : 'n_crop_one');
        } else if (r.note === 'pdf-paper') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.pages || 0) + ' ' + t('t_pages') + ' \u00b7 ' + t('n_pdf_paper');
        } else if (r.note === 'pdf-inserted') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.pages || 0) + ' ' + t('t_pages') + ' \u00b7 ' + (r.inserted || 0) + ' ' + t('t_inserted') + ' \u00b7 ' + t('n_pdf_inserted');
        } else if (r.note === 'pdf-meta') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = t('n_pdf_meta');
        } else if (r.note === 'pdf-nup') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.source || 0) + ' \u2192 ' + (r.pages || 0) + ' ' + t('t_pages') + ' \u00b7 ' + t('n_pdf_nup');
        } else if (r.note === 'pdf-redacted') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.redacted || 0) + ' ' + t('t_pages') + ' \u00b7 ' + t('n_pdf_redact');
        } else if (r.note === 'pdf-target' || r.note === 'pdf-target-miss') {
          extra = document.createElement('div');
          extra.className = r.note === 'pdf-target' ? 'sizes' : 'bad';
          var pct2 = Math.round(Math.abs(r.before - r.after) / r.before * 100);
          extra.textContent = t('t_before') + ' ' + fmt(r.before) + ' \u00b7 ' + t('t_after') + ' ' + fmt(r.after) + ' \u00b7 ' + pct2 + '% ' +
            (r.note === 'pdf-target' ? t('t_target_hit') : t('t_target_miss'));
        } else if (r.note === 'pdf-compare') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.changed || 0) + ' / ' + (r.pages || 0) + ' ' + t('t_cmp_changed');
        } else if (r.note === 'pdf-long') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.pages || 0) + ' ' + t('t_pages') + ' \u00b7 ' + r.w + '\u00d7' + r.h + ' \u00b7 ' + t('n_pdf_long');
        } else if (r.note === 'pdf-images' || r.note === 'zip-images') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          /* Each reason is named with its own count. Saying "masked or an
             unsupported format" over a pile of small icons told the reader the
             wrong thing about their own file. */
          var sk = r.skipped || {};
          var parts = [];
          if (sk.small) parts.push(sk.small + ' ' + t('t_skip_small'));
          if (sk.mask) parts.push(sk.mask + ' ' + t('t_skip_mask'));
          if (sk.other) parts.push(sk.other + ' ' + t('t_skip_other'));
          extra.textContent = (r.count || 0) + ' ' + t('t_images') + (parts.length ? ' \u00b7 ' + parts.join(' \u00b7 ') : '');
        } else if (r.note === 'pdf-bookmarks') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.count || 0) + ' \u00b7 ' + t('n_pdf_bookmarks');
        } else if (r.note === 'zip-ranges') {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.files || 0) + ' \u00b7 ' + t('n_split_ranges');
        } else if (r.note === 'enc-raster' || r.enc) {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = (r.pages ? r.pages + ' ' + t('t_pages') + ' \u2014 ' : '') + t('n_enc_raster');
        } else if (r.pages) {
          extra = document.createElement('div');
          extra.className = 'sizes';
          extra.textContent = r.pages + ' ' + t('t_pages');
        }
        showResult(tool, r, extra);
      }).catch(function (e) {
        fail(tool, e);
      }).then(function () { btn.disabled = false; });
    });
  });

  /* per-page checkbox disables the ranges box */
  var pp = document.getElementById('tPerPage');
  var rr = document.getElementById('splitRangeRow');
  if (pp && rr) {
    pp.addEventListener('change', function () { rr.hidden = pp.checked; });
  }

  /* sliders */
  [['tImgQ', 'tImgQOut'], ['tPdfQ', 'tPdfQOut'], ['tWmOpacity', 'tWmOpacityOut'], ['tWmSize', 'tWmSizeOut']].forEach(function (pair) {
    var a = document.getElementById(pair[0]), b = document.getElementById(pair[1]);
    if (a && b) a.addEventListener('input', function () { b.textContent = a.value; });
  });

  /* ---- page organizer ---- */
  var org = { file: null, doc: null, items: [], thumbs: {}, q: [], busy: false, io: null };

  function orgCount() {
    var el = document.getElementById('orgCount');
    if (el) el.textContent = t('t_count') + ': ' + org.items.length;
  }

  function orgReset() {
    org = { file: null, doc: null, items: [], thumbs: {}, q: [], busy: false, io: org.io };
    var g = document.getElementById('orgGrid');
    if (g) g.innerHTML = '';
    orgCount();
  }

  function orgLoad(file) {
    orgReset();
    org.file = file;
    FF.tools.loadPdf(file).then(function (doc) {
      org.doc = doc;
      var n = doc.numPages;
      for (var i = 1; i <= n; i++) org.items.push({ src: i, rot: 0 });
      orgDraw();
    }).catch(function (e) {
      var box = document.querySelector('[data-res="organize"]');
      box.innerHTML = '';
      var d = document.createElement('div');
      d.className = 'bad';
      d.textContent = (e && e.message) ? e.message : t('failed');
      box.appendChild(d);
    });
  }

  function orgPump() {
    if (org.busy || !org.q.length || !org.doc) return;
    var job = org.q.shift();
    org.busy = true;
    org.doc.getPage(job.src).then(function (page) {
      var v0 = page.getViewport({ scale: 1 });
      var scale = 240 / Math.max(v0.width, v0.height);
      var vp = page.getViewport({ scale: scale });
      var rot = ((job.rot % 360) + 360) % 360;
      var swap = rot === 90 || rot === 270;
      var c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(swap ? vp.height : vp.width));
      c.height = Math.max(1, Math.round(swap ? vp.width : vp.height));
      var ctx = c.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate(rot * Math.PI / 180);
      ctx.translate(-vp.width / 2, -vp.height / 2);
      return page.render({ canvasContext: ctx, viewport: vp }).promise.then(function () {
        org.thumbs[job.key] = c.toDataURL('image/jpeg', 0.7);
        c.width = 0; c.height = 0;
        if (job.img.isConnected) job.img.src = org.thumbs[job.key];
      });
    }).catch(function () {}).then(function () {
      org.busy = false;
      orgPump();
    });
  }

  function orgWant(item, img) {
    var key = item.src + ':' + (item.rot || 0);
    if (org.thumbs[key]) { img.src = org.thumbs[key]; return; }
    for (var i = 0; i < org.q.length; i++) if (org.q[i].key === key && org.q[i].img === img) return;
    org.q.push({ key: key, src: item.src, rot: item.rot || 0, img: img });
    orgPump();
  }

  function orgMove(from, to) {
    if (to < 0 || to >= org.items.length || from === to) return;
    var x = org.items.splice(from, 1)[0];
    org.items.splice(to, 0, x);
    orgDraw();
  }

  function orgDraw() {
    var grid = document.getElementById('orgGrid');
    if (!grid) return;
    if (org.io) org.io.disconnect();
    grid.innerHTML = '';
    org.io = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var card = en.target;
        var img = card.querySelector('img');
        if (img && !img.getAttribute('src')) orgWant(org.items[+card.getAttribute('data-i')], img);
        org.io.unobserve(card);
      });
    }, { rootMargin: '200px' });

    org.items.forEach(function (it, i) {
      var card = document.createElement('div');
      card.className = 'orgcard';
      card.setAttribute('data-i', String(i));
      card.setAttribute('draggable', 'true');
      var th = document.createElement('div');
      th.className = 'orgthumb';
      var img = document.createElement('img');
      img.alt = '';
      img.loading = 'lazy';
      var num = document.createElement('span');
      num.className = 'orgnum';
      num.textContent = String(i + 1);
      th.appendChild(img);
      th.appendChild(num);
      card.appendChild(th);

      var ctl = document.createElement('div');
      ctl.className = 'orgctl';
      function mkbtn(label, title, disabled, fn) {
        var b = document.createElement('button');
        b.type = 'button';
        b.textContent = label;
        b.title = title;
        b.setAttribute('aria-label', title);
        b.disabled = !!disabled;
        b.addEventListener('click', function (ev) { ev.stopPropagation(); fn(); });
        return b;
      }
      ctl.appendChild(mkbtn('\u25c0', t('t_moveR'), i === 0, function () { orgMove(i, i - 1); }));
      ctl.appendChild(mkbtn('\u25b6', t('t_moveL'), i === org.items.length - 1, function () { orgMove(i, i + 1); }));
      ctl.appendChild(mkbtn('\u21ba', t('t_rotL'), false, function () { it.rot = ((it.rot || 0) + 270) % 360; orgDraw(); }));
      ctl.appendChild(mkbtn('\u21bb', t('t_rotR'), false, function () { it.rot = ((it.rot || 0) + 90) % 360; orgDraw(); }));
      ctl.appendChild(mkbtn('\u00d7', t('remove'), org.items.length < 2, function () {
        org.items.splice(i, 1);
        orgDraw();
      }));
      card.appendChild(ctl);

      card.addEventListener('dragstart', function (ev) {
        card.classList.add('drag');
        try { ev.dataTransfer.setData('text/plain', String(i)); ev.dataTransfer.effectAllowed = 'move'; } catch (e) {}
      });
      card.addEventListener('dragend', function () { card.classList.remove('drag'); });
      card.addEventListener('dragover', function (ev) { ev.preventDefault(); });
      card.addEventListener('drop', function (ev) {
        ev.preventDefault();
        var from = parseInt(ev.dataTransfer.getData('text/plain'), 10);
        if (!isNaN(from)) orgMove(from, i);
      });

      grid.appendChild(card);
      org.io.observe(card);
    });
    orgCount();
  }

  ['img2pdf', 'merge', 'split', 'compress', 'protect', 'unlock', 'numbers', 'watermark', 'sign', 'forms', 'crop', 'pagesize', 'insert', 'meta', 'bookmarks', 'longimg', 'extract', 'redact', 'compare', 'nup'].forEach(render);

  var lb = document.getElementById('langBtn');
  if (lb) lb.addEventListener('click', function () {
    setTimeout(function () { ['img2pdf', 'merge', 'split', 'compress', 'protect', 'unlock', 'numbers', 'watermark', 'crop', 'pagesize', 'insert', 'meta', 'bookmarks', 'longimg', 'extract', 'redact', 'compare'].forEach(render); }, 0);
  });

  /* ---------- sign PDF ---------- */
  var SG = { file: null, page: 0, pages: 1, png: null, style: 0, mode: 'type', frac: { x: 0.60, y: 0.80, w: 0.32, h: 0.10 } };

  function signLoad(file) {
    if (!file) return;
    SG.file = file; SG.page = 0;
    document.getElementById('signUI').hidden = false;
    signRender(0);
  }

  function signRender(page) {
    if (!SG.file) return;
    var img = document.getElementById('signPageImg');
    FF.tools.pagePreview(SG.file, page, 620).then(function (pv) {
      SG.page = pv.page - 1; SG.pages = pv.pages;
      img.src = pv.dataUrl;
      document.getElementById('sigPageLbl').textContent = t('t_page') + ' ' + pv.page + ' / ' + pv.pages;
      document.getElementById('sigPrev').disabled = pv.page <= 1;
      document.getElementById('sigNext').disabled = pv.page >= pv.pages;
      var go = function () { signPlace(); };
      if (img.complete && img.naturalWidth) go(); else img.onload = go;
    }).catch(function (e) { fail('sign', e); });
  }

  function signPlace() {
    var stage = document.getElementById('signStage'), box = document.getElementById('signBox');
    if (!stage || !box) return;
    var img = document.getElementById('signPageImg');
    var W = stage.clientWidth, H = img.clientHeight;
    if (!W || !H) return;
    box.hidden = false;
    box.style.left = Math.round(SG.frac.x * W) + 'px';
    box.style.top = Math.round(SG.frac.y * H) + 'px';
    box.style.width = Math.round(SG.frac.w * W) + 'px';
    box.style.height = Math.round(SG.frac.h * H) + 'px';
  }

  (function () {
    var stage = document.getElementById('signStage'), box = document.getElementById('signBox'), grip = document.getElementById('signGrip');
    if (!stage || !box || !grip) return;
    var drag = null;
    box.addEventListener('pointerdown', function (e) {
      if (e.target === grip) return;
      drag = { mode: 'move', x: e.clientX, y: e.clientY, left: box.offsetLeft, top: box.offsetTop, w: box.offsetWidth, h: box.offsetHeight };
      try { box.setPointerCapture(e.pointerId); } catch (er) {}
      e.preventDefault();
    });
    grip.addEventListener('pointerdown', function (e) {
      drag = { mode: 'size', x: e.clientX, y: e.clientY, left: box.offsetLeft, top: box.offsetTop, w: box.offsetWidth, h: box.offsetHeight };
      try { grip.setPointerCapture(e.pointerId); } catch (er) {}
      e.preventDefault(); e.stopPropagation();
    });
    window.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var img = document.getElementById('signPageImg');
      var W = stage.clientWidth, H = img.clientHeight;
      if (drag.mode === 'move') {
        var l = Math.max(0, Math.min(W - drag.w, drag.left + (e.clientX - drag.x)));
        var tp = Math.max(0, Math.min(H - drag.h, drag.top + (e.clientY - drag.y)));
        box.style.left = Math.round(l) + 'px'; box.style.top = Math.round(tp) + 'px';
      } else {
        var w = Math.max(48, Math.min(W - drag.left, drag.w + (drag.x - e.clientX)));
        var h = Math.max(18, Math.min(H - drag.top, drag.h + (drag.y - e.clientY)));
        box.style.width = Math.round(w) + 'px'; box.style.height = Math.round(h) + 'px';
      }
      e.preventDefault();
    });
    function onUp() {
      if (!drag) return;
      var img = document.getElementById('signPageImg');
      var W = stage.clientWidth, H = img.clientHeight;
      if (W && H) SG.frac = { x: box.offsetLeft / W, y: box.offsetTop / H, w: box.offsetWidth / W, h: box.offsetHeight / H };
      drag = null;
    }
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    /* Next and Previous were drawn and enabled, but nothing was listening to them,
       so the preview stayed on page 1 and a "current page" signature landed there. */
    var sPrev = document.getElementById('sigPrev'), sNext = document.getElementById('sigNext');
    if (sPrev) sPrev.addEventListener('click', function () { if (SG.page > 0) signRender(SG.page - 1); });
    if (sNext) sNext.addEventListener('click', function () { if (SG.page < SG.pages - 1) signRender(SG.page + 1); });
  })();

  function cropInk(c) {
    var x = c.getContext('2d');
    var d = x.getImageData(0, 0, c.width, c.height).data;
    var minX = c.width, minY = c.height, maxX = -1, maxY = -1;
    for (var y = 0; y < c.height; y++) {
      for (var px = 0; px < c.width; px++) {
        if (d[(y * c.width + px) * 4 + 3] > 8) {
          if (px < minX) minX = px; if (px > maxX) maxX = px;
          if (y < minY) minY = y; if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < 0) return c;
    var pad = 10;
    minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
    maxX = Math.min(c.width - 1, maxX + pad); maxY = Math.min(c.height - 1, maxY + pad);
    var o = document.createElement('canvas');
    o.width = maxX - minX + 1; o.height = maxY - minY + 1;
    o.getContext('2d').drawImage(c, minX, minY, o.width, o.height, 0, 0, o.width, o.height);
    return o;
  }

  function typedSigPng(text) {
    // Only the weights the page ships (400/500/700). The canvas is made far wider than the
    // measured text and then cropped to the ink, so a late-loading font can never clip a letter.
    var styles = [{ w: 500, skew: 0 }, { w: 400, skew: -0.18 }, { w: 700, skew: 0 }];
    var st = styles[SG.style] || styles[0];
    var fs = 120;
    var font = st.w + ' ' + fs + 'px Tajawal, Tahoma, Arial, sans-serif';
    var ready = (document.fonts && document.fonts.load)
      ? Promise.all([document.fonts.load(font).catch(function () {}), document.fonts.ready.catch(function () {})])
      : Promise.resolve();
    return ready.then(function () {
      var c = document.createElement('canvas');
      c.width = Math.ceil(fs * (String(text).length + 2));
      c.height = Math.ceil(fs * 1.8);
      var x = c.getContext('2d');
      x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle';
      x.fillStyle = '#0b1020';
      try { x.direction = 'rtl'; } catch (e) {}
      if (st.skew) x.setTransform(1, 0, st.skew, 1, -st.skew * (c.height / 2), 0);
      x.fillText(text, c.width / 2, c.height / 2);
      var out = cropInk(c);
      c.width = 0; c.height = 0;
      return new Promise(function (res) { out.toBlob(function (b) { res(b); }, 'image/png'); });
    });
  }

  function setSigBlob(blob) {
    if (!blob) return;
    document.getElementById('signBoxImg').src = URL.createObjectURL(blob);
    return blob.arrayBuffer().then(function (ab) { SG.png = new Uint8Array(ab); signPlace(); });
  }

  var sigText = document.getElementById('sigText');
  if (sigText) sigText.addEventListener('input', function () {
    var v = sigText.value.trim();
    if (!v) { SG.png = null; document.getElementById('signBoxImg').removeAttribute('src'); return; }
    typedSigPng(v).then(setSigBlob);
  });
  document.querySelectorAll('.sigstyle').forEach(function (b) {
    b.addEventListener('click', function () {
      SG.style = +b.getAttribute('data-style') || 0;
      document.querySelectorAll('.sigstyle').forEach(function (x) { x.classList.toggle('on', x === b); });
      if (sigText && sigText.value.trim()) typedSigPng(sigText.value.trim()).then(setSigBlob);
    });
  });

  (function () {
    var cv = document.getElementById('sigPad');
    if (!cv) return;
    var ctx = cv.getContext('2d');
    ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.strokeStyle = '#0b1020';
    var drawing = false, last = null;
    function pos(e) {
      var r = cv.getBoundingClientRect();
      return { x: (e.clientX - r.left) * (cv.width / r.width), y: (e.clientY - r.top) * (cv.height / r.height) };
    }
    cv.addEventListener('pointerdown', function (e) {
      drawing = true; last = pos(e);
      try { cv.setPointerCapture(e.pointerId); } catch (er) {}
      e.preventDefault();
    });
    cv.addEventListener('pointermove', function (e) {
      if (!drawing) return;
      var p = pos(e);
      ctx.beginPath(); ctx.moveTo(last.x, last.y); ctx.lineTo(p.x, p.y); ctx.stroke();
      last = p; e.preventDefault();
    });
    function exportPad() {
      var d = ctx.getImageData(0, 0, cv.width, cv.height).data;
      var minX = cv.width, minY = cv.height, maxX = -1, maxY = -1;
      for (var y = 0; y < cv.height; y++) {
        for (var x = 0; x < cv.width; x++) {
          if (d[(y * cv.width + x) * 4 + 3] > 8) {
            if (x < minX) minX = x; if (x > maxX) maxX = x;
            if (y < minY) minY = y; if (y > maxY) maxY = y;
          }
        }
      }
      if (maxX < 0) { SG.png = null; return; }
      var pad = 8;
      minX = Math.max(0, minX - pad); minY = Math.max(0, minY - pad);
      maxX = Math.min(cv.width - 1, maxX + pad); maxY = Math.min(cv.height - 1, maxY + pad);
      var o = document.createElement('canvas');
      o.width = maxX - minX + 1; o.height = maxY - minY + 1;
      o.getContext('2d').drawImage(cv, minX, minY, o.width, o.height, 0, 0, o.width, o.height);
      o.toBlob(function (b) { setSigBlob(b); }, 'image/png');
    }
    function end(e) { if (!drawing) return; drawing = false; exportPad(); }
    cv.addEventListener('pointerup', end);
    cv.addEventListener('pointercancel', end);
    cv.addEventListener('pointerleave', end);
    var clr = document.getElementById('sigClear');
    if (clr) clr.addEventListener('click', function () { ctx.clearRect(0, 0, cv.width, cv.height); SG.png = null; });
  })();

  (function () {
    var tBtn = document.getElementById('sigModeType'), dBtn = document.getElementById('sigModeDraw');
    var tp = document.getElementById('sigTypePane'), dp = document.getElementById('sigDrawPane');
    if (!tBtn || !dBtn) return;
    function setMode(m) {
      SG.mode = m;
      tBtn.classList.toggle('on', m === 'type'); dBtn.classList.toggle('on', m === 'draw');
      tp.hidden = m !== 'type'; dp.hidden = m !== 'draw';
      if (m === 'draw') { SG.png = null; }
      else if (sigText && sigText.value.trim()) typedSigPng(sigText.value.trim()).then(setSigBlob);
    }
    tBtn.addEventListener('click', function () { setMode('type'); });
    dBtn.addEventListener('click', function () { setMode('draw'); });
  })();

  var signRun = document.getElementById('signRun');
  if (signRun) signRun.addEventListener('click', function () {
    if (!SG.file) { note('sign', t('t_needfiles'), 'bad'); return; }
    if (!SG.png) { note('sign', t('t_need_sign'), 'bad'); return; }
    signRun.disabled = true;
    var p = prog('sign');
    var opts = { png: SG.png, page: SG.page, rect: SG.frac };
    var applyEl = document.getElementById('sigApply');
    var mode = applyEl ? applyEl.value : 'one';
    if (mode === 'all') {
      var allPages = [];
      for (var si = 0; si < SG.pages; si++) allPages.push(si);
      opts.pages = allPages;
    } else if (mode === 'range') {
      var txt = (document.getElementById('sigRange').value || '').trim();
      if (!txt) { signRun.disabled = false; note('sign', t('t_norange'), 'bad'); return; }
      try {
        opts.pages = FF.tools.parseRangeGroups(txt, SG.pages).reduce(function (acc, g) { return acc.concat(g); }, [])
          .map(function (p) { return p - 1; });
      } catch (e) { signRun.disabled = false; note('sign', e.message, 'bad'); return; }
    }
    FF.tools.signPdf(SG.file, opts).then(function (r) {
      var extra = document.createElement('div');
      extra.className = 'sizes';
      extra.textContent = (r.signed > 1 ? r.signed + ' ' + t('t_pages') + ' \u00b7 ' : t('t_page') + ' ' + r.page + ' / ' + r.pages + ' \u00b7 ')
        + (r.signed > 1 ? t('n_pdf_signed_pages') : t('n_pdf_signed'));
      showResult('sign', r, extra);
    }).catch(function (e) { fail('sign', e); }).then(function () { signRun.disabled = false; });
  });

  /* ---------- fill PDF forms ---------- */
  function formsLoad(file) {
    if (!file) return;
    var ui = document.getElementById('formUI'), box = document.getElementById('formFields');
    box.innerHTML = ''; ui.hidden = true;
    var res = root.querySelector('[data-res="forms"]');
    if (res) res.innerHTML = '';
    FF.tools.formFields(file).then(function (r) {
      if (!r.count) { note('forms', t('t_no_fields'), 'sizes'); return; }
      ui.hidden = false;
      /* An XFA form carries its fields twice: once as the AcroForm fields this
         page can fill, once as an XFA layer that the PDF library drops when it
         saves. Saying so beforehand is better than a copy that opens looking
         different from the original. */
      if (r.xfa) note('forms', t('t_xfa_note'), 'sizes');
      r.fields.forEach(function (f, i) {
        var d = document.createElement('div');
        d.className = 'fld' + (f.type === 'check' ? ' fldcheck' : '');
        var lab = document.createElement('label');
        lab.setAttribute('for', 'ff' + i);
        lab.textContent = f.label || f.name;
        lab.title = f.name;
        var typ = document.createElement('span');
        typ.className = 'fldtype';
        typ.textContent = ' \u00b7 ' + t('t_ftype_' + f.type);
        lab.appendChild(typ);
        var el;
        if (f.type === 'text') {
          el = f.multiline ? document.createElement('textarea') : document.createElement('input');
          if (!f.multiline) el.type = 'text';
          el.value = f.value || '';
          d.appendChild(lab); d.appendChild(el);
        } else if (f.type === 'check') {
          el = document.createElement('input'); el.type = 'checkbox'; el.checked = !!f.value;
          var wrap = document.createElement('label');
          wrap.className = 'fldcheck';
          wrap.appendChild(el); wrap.appendChild(lab);
          d.appendChild(wrap);
        } else {
          el = document.createElement('select');
          var opts = (f.options || []).slice();
          var e0 = document.createElement('option');
          e0.value = ''; e0.textContent = t('t_choose');
          el.appendChild(e0);
          opts.forEach(function (o) {
            var op = document.createElement('option');
            op.value = o; op.textContent = o;
            if (o === f.value) op.selected = true;
            el.appendChild(op);
          });
          d.appendChild(lab); d.appendChild(el);
        }
        el.id = 'ff' + i;
        el.setAttribute('data-fname', f.name);
        box.appendChild(d);
      });
    }).catch(function (e) { fail('forms', e); });
  }

  function formValues() {
    var out = {};
    document.querySelectorAll('#formFields [data-fname]').forEach(function (el) {
      var n = el.getAttribute('data-fname');
      if (el.type === 'checkbox') out[n] = el.checked;
      else out[n] = el.value;
    });
    return out;
  }

  var formsRun = document.getElementById('formsRun');
  if (formsRun) formsRun.addEventListener('click', function () {
    if (!state.forms.length) { note('forms', t('t_needfiles'), 'bad'); return; }
    formsRun.disabled = true;
    var p = prog('forms');
    FF.tools.fillForm(state.forms[0], { values: formValues() }).then(function (r) {
      var extra = document.createElement('div');
      extra.className = 'sizes';
      var msg = (r.drawn && r.drawn.length) ? t('n_pdf_filled_drawn') : t('n_pdf_filled');
      if (!(r.filled || 0)) { note('forms', t('t_nothing_filled'), 'bad'); return; }
      extra.textContent = (r.filled || 0) + ' ' + t('t_fields_filled') + ' \u00b7 ' + msg;
      showResult('forms', r, extra);
    }).catch(function (e) { fail('forms', e); }).then(function () { formsRun.disabled = false; });
  });

  /* ---------- crop PDF ---------- */
  var CR = { file: null, page: 0, pages: 1, frac: { x: 0.05, y: 0.05, w: 0.9, h: 0.9 } };

  function cropLoad(file) {
    if (!file) return;
    CR.file = file; CR.page = 0;
    CR.frac = { x: 0.05, y: 0.05, w: 0.9, h: 0.9 };
    document.getElementById('cropUI').hidden = false;
    cropRender(0);
  }

  function cropRender(page) {
    if (!CR.file) return;
    var img = document.getElementById('cropPageImg');
    FF.tools.pagePreview(CR.file, page, 620).then(function (pv) {
      CR.page = pv.page - 1; CR.pages = pv.pages;
      img.src = pv.dataUrl;
      document.getElementById('cropPageLbl').textContent = t('t_page') + ' ' + pv.page + ' / ' + pv.pages;
      document.getElementById('cropPrev').disabled = pv.page <= 1;
      document.getElementById('cropNext').disabled = pv.page >= pv.pages;
      var go = function () { cropPlace(); };
      if (img.complete && img.naturalWidth) go(); else img.onload = go;
    }).catch(function (e) { fail('crop', e); });
  }

  function cropPlace() {
    var stage = document.getElementById('cropStage'), box = document.getElementById('cropBox');
    var img = document.getElementById('cropPageImg');
    if (!stage || !box || !img) return;
    var W = stage.clientWidth, H = img.clientHeight;
    if (!W || !H) return;
    box.hidden = false;
    box.style.left = Math.round(CR.frac.x * W) + 'px';
    box.style.top = Math.round(CR.frac.y * H) + 'px';
    box.style.width = Math.round(CR.frac.w * W) + 'px';
    box.style.height = Math.round(CR.frac.h * H) + 'px';
    var info = document.getElementById('cropInfo');
    if (info) {
      info.textContent = Math.round(CR.frac.w * 100) + '% \u00d7 ' + Math.round(CR.frac.h * 100) + '%';
      info.setAttribute('dir', 'ltr');
    }
  }

  (function () {
    var stage = document.getElementById('cropStage'), box = document.getElementById('cropBox');
    var gripBR = document.getElementById('cropGrip'), gripTL = document.getElementById('cropGripTL');
    if (!stage || !box || !gripBR) return;
    var drag = null;
    function start(mode, e) {
      drag = { mode: mode, x: e.clientX, y: e.clientY, r: { x: CR.frac.x, y: CR.frac.y, w: CR.frac.w, h: CR.frac.h } };
      e.preventDefault();
    }
    box.addEventListener('pointerdown', function (e) {
      if (e.target === gripBR || e.target === gripTL) return;
      start('move', e);
      try { box.setPointerCapture(e.pointerId); } catch (er) {}
    });
    gripBR.addEventListener('pointerdown', function (e) {
      start('br', e);
      try { gripBR.setPointerCapture(e.pointerId); } catch (er) {}
      e.stopPropagation();
    });
    if (gripTL) gripTL.addEventListener('pointerdown', function (e) {
      start('tl', e);
      try { gripTL.setPointerCapture(e.pointerId); } catch (er) {}
      e.stopPropagation();
    });
    window.addEventListener('pointermove', function (e) {
      if (!drag) return;
      var img = document.getElementById('cropPageImg');
      var W = stage.clientWidth, H = img.clientHeight;
      if (!W || !H) return;
      var dx = (e.clientX - drag.x) / W, dy = (e.clientY - drag.y) / H;
      var r = { x: drag.r.x, y: drag.r.y, w: drag.r.w, h: drag.r.h };
      var MIN = 0.05;
      if (drag.mode === 'move') {
        r.x = Math.max(0, Math.min(1 - r.w, r.x + dx));
        r.y = Math.max(0, Math.min(1 - r.h, r.y + dy));
      } else if (drag.mode === 'br') {
        r.w = Math.max(MIN, Math.min(1 - r.x, r.w + dx));
        r.h = Math.max(MIN, Math.min(1 - r.y, r.h + dy));
      } else {
        var nx = Math.max(0, Math.min(r.x + r.w - MIN, r.x + dx));
        var ny = Math.max(0, Math.min(r.y + r.h - MIN, r.y + dy));
        r.w = r.x + r.w - nx; r.h = r.y + r.h - ny; r.x = nx; r.y = ny;
      }
      CR.frac = r;
      cropPlace();
      e.preventDefault();
    });
    window.addEventListener('pointerup', function () { drag = null; });
    window.addEventListener('pointercancel', function () { drag = null; });
    var cPrev = document.getElementById('cropPrev'), cNext = document.getElementById('cropNext');
    if (cPrev) cPrev.addEventListener('click', function () { cropRender(Math.max(0, CR.page - 1)); });
    if (cNext) cNext.addEventListener('click', function () { cropRender(Math.min(CR.pages - 1, CR.page + 1)); });
    /* The flatten label has to describe the run it belongs to, not the other one: with
       one page selected only that page becomes an image and the rest of the document is
       left alone. Both wordings sit in the page, so a language switch keeps working. */
    var cAll = document.getElementById('cropAll');
    var fAll = document.getElementById('cropFlattenLblAll'), fOne = document.getElementById('cropFlattenLblOne');
    if (cAll && fAll && fOne) {
      var syncFlatLabel = function () { fAll.hidden = !cAll.checked; fOne.hidden = cAll.checked; };
      cAll.addEventListener('change', syncFlatLabel);
      syncFlatLabel();
    }
  })();

  /* ---------- insert pages: the second file ---------- */
  var insertOther = null;
  var input2 = document.getElementById('toolFile2');
  var insertPick = document.getElementById('insertPick');
  if (insertPick && input2) insertPick.addEventListener('click', function () { input2.value = ''; input2.click(); });
  if (input2) input2.addEventListener('change', function () {
    var f = (input2.files || [])[0];
    if (!f) return;
    if (tooBig(f)) { insertOther = null; cmpOther = null; return; }
    if (!isPdf(f)) { note('insert', t('t_badtype'), 'bad'); return; }
    insertOther = f;
    cmpOther = f;
    var lbl = document.getElementById('insertName');
    if (lbl) { lbl.textContent = f.name + ' \u00b7 ' + fmt(f.size); lbl.setAttribute('dir', 'ltr'); }
    var lbl2 = document.getElementById('cmpName');
    if (lbl2) { lbl2.textContent = f.name + ' \u00b7 ' + fmt(f.size); lbl2.setAttribute('dir', 'ltr'); }
  });

  var cmpOther = null;
  var cmpPick = document.getElementById('cmpPick');
  if (cmpPick && input2) cmpPick.addEventListener('click', function () { input2.value = ''; input2.click(); });

  /* ---------- file details (metadata) ---------- */
  function metaLoad(file) {
    if (!file) return;
    var ui = document.getElementById('metaUI');
    if (!ui) return;
    ui.hidden = true;
    /* Reading the metadata takes a moment on a large file. Anything typed in
       that moment used to be replaced when the read came back, so a field is
       only filled if it is still as it was when the read started. */
    var ids = ['tMetaTitle', 'tMetaAuthor', 'tMetaSubject', 'tMetaKeywords'];
    var was = ids.map(function (id) { var el = document.getElementById(id); return el ? el.value : ''; });
    FF.tools.getMeta(file).then(function (m) {
      var vals = [m.title || '', m.author || '', m.subject || '', m.keywords || ''];
      ids.forEach(function (id, i) {
        var el = document.getElementById(id);
        if (el && el.value === was[i]) el.value = vals[i];
      });
      ui.hidden = false;
    }).catch(function (e) { fail('meta', e); });
  }

  /* ---------- bookmarks ---------- */
  var BM = { file: null, items: [], pages: 1 };

  function bmLoad(file) {
    if (!file) return;
    var ui = document.getElementById('bmUI');
    if (!ui) return;
    ui.hidden = true;
    BM.file = file;
    FF.tools.readBookmarks(file).then(function (r) {
      BM.items = r.items.slice();
      BM.pages = r.pages;
      document.getElementById('bmPage').max = String(r.pages);
      bmDraw();
      var st = document.getElementById('bmStatus');
      if (st) st.textContent = r.count ? (r.count + ' \u00b7 ' + t('t_bm_found')) : t('t_bm_none');
      ui.hidden = false;
    }).catch(function (e) { fail('bookmarks', e); });
  }

  function bmDraw() {
    var box = document.getElementById('bmList');
    if (!box) return;
    box.innerHTML = '';
    BM.items.forEach(function (it, i) {
      var row = document.createElement('div');
      row.className = 'bmrow';
      var dep = document.createElement('span');
      dep.className = 'bmdepth';
      dep.textContent = it.depth ? '\u21b3' : '';
      dep.title = it.depth ? String(it.depth) : '';
      var ti = document.createElement('input');
      ti.type = 'text';
      ti.value = it.title || '';
      ti.maxLength = 120;
      ti.setAttribute('aria-label', t('t_bm_title'));
      ti.addEventListener('input', function () { it.title = ti.value; });
      var pg = document.createElement('input');
      pg.type = 'number';
      pg.min = '1'; pg.max = String(BM.pages);
      pg.value = String(it.page || 1);
      pg.setAttribute('dir', 'ltr');
      pg.setAttribute('aria-label', t('t_bm_page'));
      pg.addEventListener('input', function () { it.page = Math.max(1, Math.min(BM.pages, +pg.value || 1)); });
      var rm = document.createElement('button');
      rm.type = 'button';
      rm.textContent = '\u00d7';
      rm.setAttribute('aria-label', t('remove'));
      rm.addEventListener('click', function () { BM.items.splice(i, 1); bmDraw(); });
      row.appendChild(dep); row.appendChild(ti); row.appendChild(pg); row.appendChild(rm);
      box.appendChild(row);
    });
  }

  var bmAdd = document.getElementById('bmAdd');
  if (bmAdd) bmAdd.addEventListener('click', function () {
    var tEl = document.getElementById('bmTitle'), pEl = document.getElementById('bmPage');
    var title = (tEl.value || '').trim();
    if (!title) { note('bookmarks', t('t_bm_need_title'), 'bad'); return; }
    BM.items.push({ title: title, page: Math.max(1, Math.min(BM.pages, +pEl.value || 1)), depth: 0 });
    tEl.value = '';
    bmDraw();
  });

  var bmRun = document.getElementById('bmRun');
  if (bmRun) bmRun.addEventListener('click', function () {
    if (!BM.file) { note('bookmarks', t('t_needfiles'), 'bad'); return; }
    if (!BM.items.length) { note('bookmarks', t('t_bm_none'), 'bad'); return; }
    bmRun.disabled = true;
    var p = prog('bookmarks');
    FF.tools.setBookmarks(BM.file, { items: BM.items }).then(function (r) {
      var extra = document.createElement('div');
      extra.className = 'sizes';
      extra.textContent = (r.count || 0) + ' \u00b7 ' + t('n_pdf_bookmarks');
      showResult('bookmarks', r, extra);
    }).catch(function (e) { fail('bookmarks', e); }).then(function () { bmRun.disabled = false; });
  });

  var bmSplit = document.getElementById('bmSplit');
  if (bmSplit) bmSplit.addEventListener('click', function () {
    if (!BM.file) { note('bookmarks', t('t_needfiles'), 'bad'); return; }
    bmSplit.disabled = true;
    var p = prog('bookmarks');
    var topEl = document.getElementById('bmTop');
    FF.tools.splitByBookmarks(BM.file, { topOnly: !!(topEl && topEl.checked) }).then(function (r) {
      var extra = document.createElement('div');
      extra.className = 'sizes';
      extra.textContent = (r.files || 1) + ' \u00b7 ' + t('n_bm_split');
      showResult('bookmarks', r, extra);
    }).catch(function (e) { fail('bookmarks', e); }).then(function () { bmSplit.disabled = false; });
  });

  /* ---------- redact ---------- */
  var RB = { file: null, page: 0, pages: 1, boxes: [] };

  function redactLoad(file) {
    if (!file) return;
    RB.file = file; RB.page = 0; RB.boxes = [];
    document.getElementById('redactUI').hidden = false;
    redactRender(0);
  }

  function redactRender(page) {
    if (!RB.file) return;
    var img = document.getElementById('redactPageImg');
    FF.tools.pagePreview(RB.file, page, 620).then(function (pv) {
      RB.page = pv.page - 1; RB.pages = pv.pages; RB.boxes = [];
      img.src = pv.dataUrl;
      document.getElementById('redactPageLbl').textContent = t('t_page') + ' ' + pv.page + ' / ' + pv.pages;
      document.getElementById('redactPrev').disabled = pv.page <= 1;
      document.getElementById('redactNext').disabled = pv.page >= pv.pages;
      var go = function () { redactDraw(); };
      if (img.complete && img.naturalWidth) go(); else img.onload = go;
    }).catch(function (e) { fail('redact', e); });
  }

  function redactDraw() {
    var layer = document.getElementById('redactLayer');
    if (!layer) return;
    layer.innerHTML = '';
    RB.boxes.forEach(function (b, i) {
      var d = document.createElement('div');
      d.className = 'rbox';
      d.style.left = (b.x * 100) + '%';
      d.style.top = (b.y * 100) + '%';
      d.style.width = (b.w * 100) + '%';
      d.style.height = (b.h * 100) + '%';
      d.title = t('t_redact_remove');
      d.addEventListener('pointerdown', function (ev) {
        ev.stopPropagation();
        RB.boxes.splice(i, 1);
        redactDraw();
      });
      layer.appendChild(d);
    });
    var cnt = document.getElementById('redactCount');
    if (cnt) cnt.textContent = RB.boxes.length + ' ' + t('t_redact_areas');
  }

  (function () {
    var layer = document.getElementById('redactLayer');
    if (!layer) return;
    var start = null, ghost = null;
    function frac(ev) {
      var r = layer.getBoundingClientRect();
      return { x: Math.max(0, Math.min(1, (ev.clientX - r.left) / r.width)), y: Math.max(0, Math.min(1, (ev.clientY - r.top) / r.height)) };
    }
    layer.addEventListener('pointerdown', function (ev) {
      start = frac(ev);
      ghost = document.createElement('div');
      ghost.className = 'rbox';
      layer.appendChild(ghost);
      try { layer.setPointerCapture(ev.pointerId); } catch (e) {}
      ev.preventDefault();
    });
    layer.addEventListener('pointermove', function (ev) {
      if (!start || !ghost) return;
      var p = frac(ev);
      var x = Math.min(start.x, p.x), y = Math.min(start.y, p.y);
      var w = Math.abs(p.x - start.x), h = Math.abs(p.y - start.y);
      ghost.style.left = (x * 100) + '%';
      ghost.style.top = (y * 100) + '%';
      ghost.style.width = (w * 100) + '%';
      ghost.style.height = (h * 100) + '%';
    });
    function end(ev) {
      if (!start) return;
      var p = frac(ev);
      var x = Math.min(start.x, p.x), y = Math.min(start.y, p.y);
      var w = Math.abs(p.x - start.x), h = Math.abs(p.y - start.y);
      start = null; ghost = null;
      if (w > 0.01 && h > 0.005) { RB.boxes.push({ x: x, y: y, w: w, h: h }); }
      redactDraw();
    }
    layer.addEventListener('pointerup', end);
    layer.addEventListener('pointercancel', end);
    var rPrev = document.getElementById('redactPrev'), rNext = document.getElementById('redactNext');
    if (rPrev) rPrev.addEventListener('click', function () { redactRender(Math.max(0, RB.page - 1)); });
    if (rNext) rNext.addEventListener('click', function () { redactRender(Math.min(RB.pages - 1, RB.page + 1)); });
    var clr = document.getElementById('redactClear');
    if (clr) clr.addEventListener('click', function () { RB.boxes = []; redactDraw(); });
  })();

  var redactRun = document.getElementById('redactRun');
  if (redactRun) redactRun.addEventListener('click', function () {
    if (!RB.file) { note('redact', t('t_needfiles'), 'bad'); return; }
    if (!RB.boxes.length) { note('redact', t('t_redact_none'), 'bad'); return; }
    redactRun.disabled = true;
    var p = prog('redact');
    FF.tools.redactPdf(RB.file, {
      page: RB.page + 1,
      allPages: document.getElementById('redactAll').checked,
      boxes: RB.boxes,
      quality: 84,
      onProgress: p
    }).then(function (r) {
      var extra = document.createElement('div');
      extra.className = 'sizes';
      extra.textContent = (r.redacted || 0) + ' ' + t('t_pages') + ' \u00b7 ' + t('n_pdf_redact');
      showResult('redact', r, extra);
    }).catch(function (e) { fail('redact', e); }).then(function () { redactRun.disabled = false; });
  });

  /* ---------- signature: which pages ---------- */
  (function () {
    var sel = document.getElementById('sigApply'), row = document.getElementById('sigRangeRow');
    if (!sel || !row) return;
    sel.addEventListener('change', function () { row.hidden = sel.value !== 'range'; });
  })();
})();
