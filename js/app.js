(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var lang = localStorage.getItem('ff-lang') || ((navigator.language || '').toLowerCase().indexOf('ar') === 0 ? 'ar' : 'ar');
  var items = []; var uid = 0;
  var T = function (k) { return I18N[lang][k] || k; };

  function applyLang() {
    document.documentElement.lang = lang;
    document.documentElement.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach(function (e) { e.textContent = T(e.getAttribute('data-i18n')); });
    $('#langBtn').textContent = lang === 'ar' ? 'English' : 'العربية';
    $('#langBtn').setAttribute('aria-label', lang === 'ar' ? 'Language: English' : 'اللغة: العربية');
    document.title = lang === 'ar' ? 'FileForge | محول الملفات داخل المتصفح' : 'FileForge | In-browser file converter';
    renderMatrix(); renderAll();
  }

  function fmtSize(n) {
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    return (n / 1048576).toFixed(1) + ' MB';
  }
  function label(t) { return t.same ? (t.to === 'html' || true ? T('compress') + ' ' + t.label : t.label) : t.label; }

  function renderMatrix() {
    var groups = [
      ['g_pdf', ['pdf']], ['g_docx', ['docx']], ['g_xls', ['xlsx']], ['g_img', ['png', 'jpg', 'webp', 'bmp', 'svg']],
      ['g_txt', ['txt', 'md', 'html', 'json', 'csv']]
    ];
    var h = '';
    groups.forEach(function (g) {
      var rows = g[1].map(function (e) {
        var to = (FF.registry[e] || []).filter(function (t) { return t.to !== e; }).map(function (t) { return t.label; });
        return '<span>' + e.toUpperCase() + ' → ' + to.join(', ') + '</span>';
      });
      h += '<div class="mrow"><b>' + T(g[0]) + '</b>' + rows.join('<br>') + '</div>';
    });
    $('#matrix').innerHTML = h;
  }

  function updateOpts() {
    var q = false, w = false, s = false;
    items.forEach(function (it) {
      var e = FF.norm(FF.ext(it.file.name));
      // Quality reaches the encoder only for jpg and webp. PNG, BMP and SVG ignore it,
      // so the slider stays hidden when nothing in the list could use it.
      if (/^(png|jpg|webp|bmp|svg)$/.test(e)) { w = true; if (/^(jpg|webp)$/.test(it.to)) q = true; }
      if (e === 'pdf' && (it.to === 'png' || it.to === 'jpg')) { s = true; if (it.to === 'jpg') q = true; }
    });
    $('#optQ').hidden = !q; $('#optW').hidden = !w; $('#optS').hidden = !s;
    $('#opts').hidden = !(q || w || s);
  }

  /* A file this large cannot be held in a phone's memory together with its
     output, and the tab would be killed without an explanation. */
  var MAX_FILE = 300 * 1024 * 1024;
  /* One pick can reach this function twice: a drop that also fires a picker change, or a
     picker that hands the same file back twice. A file added a moment ago is not added
     again, so one pick makes one row. Picking the same file again later is a deliberate
     second copy and still works. */
  var recentlyAdded = Object.create(null);
  function fileKey(f) { return [f.name, f.size, f.lastModified || 0, f.type || ''].join('|'); }
  function addFiles(list) {
    var now = Date.now();
    Array.prototype.forEach.call(list, function (f) {
      if (f.size > MAX_FILE) {
        alert(T('tooBig').replace('NUM', Math.round(f.size / 1048576)));
        return;
      }
      var key = fileKey(f);
      if (recentlyAdded[key] && now - recentlyAdded[key] < 1200) return;
      recentlyAdded[key] = now;
      var t = FF.targetsFor(f.name);
      var it = { id: ++uid, file: f, targets: t, to: t.length ? (t[0].to) : null, state: 'idle', progress: 0 };
      // sensible default for images: avoid "same format" first
      if (t.length) { var nonSame = t.filter(function (x) { return !x.same; }); if (nonSame.length) it.to = nonSame[0].to; }
      items.push(it);
    });
    renderAll();
  }

  function renderAll() {
    var ul = $('#list'); ul.innerHTML = '';
    $('#listWrap').hidden = !items.length;
    items.forEach(function (it) { ul.appendChild(renderItem(it)); });
    updateOpts();
    var hasDone = items.some(function (i) { return i.state === 'done'; });
    $('#zipAll').hidden = items.filter(function (i) { return i.state === 'done'; }).length < 2;
    $('#convertAll').disabled = !items.some(function (i) { return i.to && i.state !== 'working'; });
  }

  function el(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt !== undefined) e.textContent = txt; return e; }

  function renderItem(it) {
    var li = el('li', 'item'); li.dataset.id = it.id;
    var e = FF.ext(it.file.name).toUpperCase().slice(0, 5);
    li.appendChild(el('div', 'ficon', e || '?'));
    var info = el('div');
    info.appendChild(el('div', 'fname', it.file.name));
    var meta = el('div', 'fmeta');
    meta.appendChild(el('bdi', 'sz', fmtSize(it.file.size)));
    if (it.file.size > 40 * 1048576) meta.appendChild(document.createTextNode(' · ' + T('big')));
    info.appendChild(meta);
    li.appendChild(info);
    var ctrl = el('div', 'fctrl');
    if (it.targets.length) {
      ctrl.appendChild(el('label', '', T('to')));
      var sel = el('select');
      it.targets.forEach(function (t) {
        var o = el('option', '', t.same ? T('compress') + ' ' + t.label : t.label); o.value = t.to; if (t.to === it.to) o.selected = true; sel.appendChild(o);
      });
      sel.onchange = function () { it.to = sel.value; it.state = 'idle'; it.result = null; renderAll(); };
      sel.disabled = it.state === 'working';
      ctrl.appendChild(sel);
      var b = el('button', 'btn small primary', T('convert')); b.type = 'button'; b.disabled = it.state === 'working';
      b.onclick = function () { run(it); };
      ctrl.appendChild(b);
    }
    var x = el('button', 'x', '×'); x.type = 'button'; x.title = T('remove'); x.setAttribute('aria-label', T('remove'));
    x.onclick = function () {
      /* A file removed while it is converting stops converting, instead of finishing
         minutes later into a row that is no longer there. */
      if (it.state === 'working' && it.job && it.job.cancel) { try { it.job.cancel(); } catch (e) {} }
      items = items.filter(function (i) { return i !== it; }); renderAll();
    };
    ctrl.appendChild(x);
    li.appendChild(ctrl);

    if (!it.targets.length) {
      var r0 = el('div', 'res'); r0.appendChild(el('span', 'st bad', T('unsupported'))); li.appendChild(r0);
    } else if (it.state !== 'idle') {
      var r = el('div', 'res');
      if (it.state === 'working') {
        r.appendChild(el('span', 'st run', T('working')));
        var bar = el('div', 'bar2'); var i = el('i'); i.style.width = Math.round(it.progress * 100) + '%'; bar.appendChild(i); r.appendChild(bar);
        if (it.info) r.appendChild(el('span', 'note ocrinfo', it.info));
        if (it.job && /^ocr/.test(it.to)) {
          var cb = el('button', 'btn small', T('ocrCancel')); cb.type = 'button';
          cb.onclick = function () { cb.disabled = true; cb.textContent = '…'; it.job.cancel(); };
          r.appendChild(cb);
        }
      } else if (it.state === 'cancelled') {
        r.appendChild(el('span', 'note', T('cancelled')));
      } else if (it.state === 'done') {
        r.appendChild(el('span', 'st ok', '✓ ' + T('done')));
        var rm = el('span', 'fmeta'); rm.appendChild(el('bdi', 'rn', it.result.name)); rm.appendChild(document.createTextNode(' · ')); rm.appendChild(el('bdi', 'sz', fmtSize(it.result.blob.size))); r.appendChild(rm);
        var a = el('a', 'btn small primary', T('download')); a.href = it.url; a.download = it.result.name; r.appendChild(a);
        if (it.result.noteText) {
          var nt = String(it.result.noteText).split(' / ');
          var n1 = el('div', 'note', nt[0]); n1.setAttribute('dir', 'rtl'); r.appendChild(n1);
          if (nt.length > 1) { var n2 = el('div', 'note', nt.slice(1).join(' / ')); n2.setAttribute('dir', 'ltr'); n2.setAttribute('lang', 'en'); r.appendChild(n2); }
        }
        if (it.result.note) {
          var key = it.result.note === 'pdf-raster' ? 'n_pdf_raster' : it.result.note === 'svg-embed' ? 'n_svg_embed' : it.result.note === 'ocr-partial' ? 'n_ocr_partial' : it.result.note === 'ocr-low' ? 'n_ocr_low' : it.result.note === 'ocr-numbers' ? 'n_ocr_numbers' : it.result.note === 'ocr-skew' ? 'n_ocr_skew' : null;
          if (key) r.appendChild(el('span', 'note', T(key)));
        }
        var sameFmt = FF.norm(FF.ext(it.file.name)) === it.to && /^(png|jpg|webp|bmp|svg)$/.test(it.to);
        if (sameFmt && it.result.blob.size > it.file.size * 1.05) {
          // Only jpg and webp have a quality setting; for the lossless formats the note
          // must point at the size option instead of a control that cannot help.
          r.appendChild(el('span', 'note', T(it.to === 'jpg' || it.to === 'webp' ? 'n_bigger' : 'n_bigger2')));
        }
      } else if (it.state === 'error') {
        r.appendChild(el('span', 'st bad', '✕ ' + T('failed')));
        var parts = String(it.error || '').split(' / ');
        var a1 = el('div', 'note', parts[0]); a1.setAttribute('dir', 'rtl'); r.appendChild(a1);
        if (parts.length > 1) {
          var a2 = el('div', 'note', parts.slice(1).join(' / ')); a2.setAttribute('dir', 'ltr'); a2.setAttribute('lang', 'en'); r.appendChild(a2);
        }
        if (it.errorCode === 'IMAGE_PDF') {
          [['ocr-docx', T('ocrToWord')], ['ocr-txt', T('ocrToTxt')]].forEach(function (p) {
            var ob = el('button', 'btn small primary', p[1]); ob.type = 'button';
            ob.onclick = function () { it.to = p[0]; run(it); };
            r.appendChild(ob);
          });
        }
      }
      li.appendChild(r);
    }
    return li;
  }

  /* Arabic counts: one and two have their own form, three to ten take the plural,
     eleven and above take the singular again. The OCR estimate lands on all of them. */
  function minsLeft(m) {
    if (lang !== 'ar') return T('ocrLeft') + ' ' + m + ' ' + T('min');
    if (m === 1) return T('ocrLeft') + ' دقيقة';
    if (m === 2) return T('ocrLeft') + ' دقيقتين';
    if (m <= 10) return T('ocrLeft') + ' ' + m + ' دقائق';
    return T('ocrLeft') + ' ' + m + ' دقيقة';
  }

  function opts(it) {
    return {
      quality: +$('#quality').value,
      maxDim: +$('#maxdim').value,
      pdfScale: +$('#pdfscale').value,
      ocrDim: 2200,
      onJob: function (j) { it.job = j; if (it.state === 'working') renderAll(); },
      onPage: function (n, txt, total, perPage) {
        if (n > 1) { it.perSum = (it.perSum || 0) + perPage; it.perCount = (it.perCount || 0) + 1; }
        var avg = it.perCount ? it.perSum / it.perCount : perPage;
        var left = Math.max(0, total - n) * avg / 1000;
        it.info = T('ocrPage') + ' ' + n + '/' + total + ' · ' + (avg / 1000).toFixed(1) + 's' + (left > 30 ? ' · ' + minsLeft(Math.round(left / 60)) : '');
        updateInfo(it);
      },
      onProgress: function (p) { it.progress = p; updateProgress(it); }
    };
  }
  function updateProgress(it) {
    var li = document.querySelector('li[data-id="' + it.id + '"] .bar2 i');
    if (li) li.style.width = Math.round(it.progress * 100) + '%';
  }
  function updateInfo(it) {
    var n = document.querySelector('li[data-id="' + it.id + '"] .ocrinfo');
    if (n) n.textContent = it.info;
  }

  /* The OCR line says the engine is loading "the first time only", so it may only be
     shown while the engine really still has to be fetched. After one run the worker, the
     core and the traineddata are in the cache, so a warm run makes no network request at
     all and the line would claim work the app is not doing. ocrWarm stays null until the
     cache has been read, and an unknown answer shows the line rather than hiding it. */
  var ocrWarm = null;
  function cachedAsset(rel) {
    if (typeof caches === 'undefined' || !caches.match) return Promise.resolve(false);
    var u;
    try { u = new URL(rel, document.baseURI).href; } catch (e) { return Promise.resolve(false); }
    return caches.match(u, { ignoreSearch: true }).then(function (r) { return !!r; }, function () { return false; });
  }
  function ocrEngineWarm() {
    return Promise.all([
      cachedAsset('vendor/tesseract/worker.min.js'),
      cachedAsset('vendor/tesseract/tesseract-core-simd-lstm.wasm.js').then(function (a) {
        return a || cachedAsset('vendor/tesseract/tesseract-core-lstm.wasm.js');
      }),
      cachedAsset('vendor/tessdata/ara.traineddata'),
      cachedAsset('vendor/tessdata/eng.traineddata')
    ]).then(function (r) { return r.every(Boolean); }, function () { return false; });
  }
  function checkOcrWarm() { ocrEngineWarm().then(function (w) { ocrWarm = w; }); }

  function run(it) {
    if (!it.to || it.state === 'working') return Promise.resolve();
    /* A file removed from the list before its turn in a batch must not convert. */
    if (items.indexOf(it) < 0) return Promise.resolve();
    if (it.url) { URL.revokeObjectURL(it.url); it.url = null; }
    it.state = 'working'; it.progress = 0; it.error = ''; it.errorCode = ''; it.info = /^ocr/.test(it.to) ? (ocrWarm === true ? '' : T('ocrLoading')) : ''; it.job = null; it.cancelled = false; it.perSum = 0; it.perCount = 0; renderAll();
    return FF.convert(it.file, it.to, opts(it)).then(function (r) {
      it.result = r; it.url = URL.createObjectURL(r.blob); it.state = 'done';
      if (items.indexOf(it) < 0) { URL.revokeObjectURL(it.url); it.url = null; }
    }).catch(function (e) {
      var msg = (e && e.message) || String(e);
      it.errorCode = (e && e.code) || '';
      if (/تم إلغاء OCR|OCR was cancelled/.test(msg)) { it.state = 'cancelled'; }
      else { it.state = 'error'; it.error = msg; }
    }).then(function () {
      it.job = null;
      if (/^ocr/.test(it.to) && it.state === 'done') ocrWarm = true;
      renderAll();
    });
  }

  $('#convertAll').onclick = function () {
    var chain = Promise.resolve();
    items.slice().forEach(function (it) { if (it.to && it.state !== 'working') chain = chain.then(function () { return items.indexOf(it) < 0 ? null : run(it); }); });
  };
  /* Names must be unique inside the zip. A generated "-1" name can land on a real file's
     name (two a.png plus a-1.png all become a.jpg, a.jpg, a-1.jpg), which used to put two
     entries under one name and lose one of them. Every candidate now goes through the same
     seen map, and only a name that is actually free is used. */
  $('#zipAll').onclick = function () {
    var done = items.filter(function (i) { return i.state === 'done'; });
    var used = Object.create(null);
    Promise.all(done.map(function (i) {
      return i.result.blob.arrayBuffer().then(function (ab) {
        var n = i.result.name, dot = n.lastIndexOf('.');
        var stem = dot > 0 ? n.slice(0, dot) : n, ext = dot > 0 ? n.slice(dot) : '';
        var name = n, k = 1;
        while (used[name]) { name = stem + '-' + k + ext; k++; }
        used[name] = true;
        return { name: name, data: new Uint8Array(ab) };
      });
    })).then(FF.zipFiles).then(function (b) {
      var a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = 'fileforge-converted.zip'; document.body.appendChild(a); a.click(); a.remove();
    });
  };
  $('#clearAll').onclick = function () { items.forEach(function (i) { if (i.url) URL.revokeObjectURL(i.url); }); items = []; renderAll(); };

  /* A conversion runs in this tab and nowhere else. Reloading, closing the tab or pressing
     back throws it away with no way to get it back, and a long PDF or an OCR run is minutes
     of waiting. While something is still running the browser is asked to check first; when
     nothing is running the page leaves quietly, because a finished result can be made again. */
  window.addEventListener('beforeunload', function (e) {
    if (items.some(function (i) { return i.state === 'working'; })) {
      e.preventDefault(); e.returnValue = ''; return '';
    }
  });

  var drop = $('#drop'), input = $('#file');
  drop.onclick = function () { input.click(); };
  drop.onkeydown = function (e) { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.click(); } };
  input.onchange = function () { addFiles(input.files); input.value = ''; };
  ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
  ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
  drop.addEventListener('drop', function (e) { if (e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files); });
  window.addEventListener('dragover', function (e) { e.preventDefault(); });
  window.addEventListener('drop', function (e) { e.preventDefault(); });
  $('#quality').oninput = function () { $('#qualityOut').textContent = this.value; };
  $('#langBtn').onclick = function () { lang = lang === 'ar' ? 'en' : 'ar'; localStorage.setItem('ff-lang', lang); applyLang(); };
  applyLang();
  checkOcrWarm();
})();

/* Service worker: offline app shell. A new build takes over as soon as it is online. */
if ('serviceWorker' in navigator) {
  var hadController = !!navigator.serviceWorker.controller;
  window.addEventListener('load', function () {
    navigator.serviceWorker.register('sw.js').catch(function () {});
  });
  /* A new version used to reload the page by itself. That reload can land in the
     middle of a conversion and throw the work away, and if two updates arrive
     close together it can repeat. The page now stays as it is and offers a
     button, so the reload happens when the person is ready for it. */
  function offerUpdate() {
    var btn = document.getElementById('updBtn');
    if (!btn) return;
    btn.style.display = '';
    btn.onclick = function () { location.reload(); };
  }
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (!hadController) { hadController = true; return; }
    offerUpdate();
  });
}

/* Add to home screen: use the browser's install prompt when it offers one,
   otherwise show short instructions. */
(function () {
  var btn = document.getElementById('instBtn');
  var box = document.getElementById('instBox');
  if (!btn || !box) return;
  var deferred = null;
  var standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var okBtn = document.getElementById('instOk');
  if (okBtn) okBtn.onclick = function () { box.hidden = true; };
  box.addEventListener('click', function (e) { if (e.target === box) box.hidden = true; });
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    if (!standalone) btn.style.display = 'inline-flex';
  });
  window.addEventListener('appinstalled', function () {
    btn.style.display = 'none';
    box.hidden = true;
    deferred = null;
  });
  btn.addEventListener('click', function () {
    if (deferred) {
      var p = deferred;
      deferred = null;
      try { Promise.resolve(p.prompt()).catch(function () { box.hidden = false; }); }
      catch (err) { box.hidden = false; }
      p.userChoice.then(function (r) { if (r && r.outcome === 'accepted') btn.style.display = 'none'; }).catch(function () {});
      return;
    }
    box.hidden = false;
  });
  if (!standalone) btn.style.display = 'inline-flex';
})();
