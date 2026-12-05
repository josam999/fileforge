/* FileForge - PDF tools UI: images to PDF, merge, split, compress */
(function () {
  var T = window.I18N || {};
  function curLang() { return document.documentElement.lang === 'en' ? 'en' : 'ar'; }
  function t(k) { var d = T[curLang()] || T.ar || {}; return d[k] != null ? d[k] : (T.ar && T.ar[k]) || k; }

  var state = { img2pdf: [], merge: [], split: [], compress: [] };
  var current = 'img2pdf';
  var input = document.getElementById('toolFile');
  var root = document.getElementById('pdfTools');
  if (!root || !input || !window.FF || !FF.tools) return;

  function fmt(b) {
    if (b < 1024) return b + ' B';
    if (b < 1024 * 1024) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(2) + ' MB';
  }
  function base(n) { return String(n || 'file').replace(/\.[^.]+$/, ''); }
  function isPdf(f) { return /\.pdf$/i.test(f.name) || f.type === 'application/pdf'; }
  function isImg(f) { return /^image\/(jpeg|png|webp)$/.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name); }

  /* tabs */
  root.querySelectorAll('.tab').forEach(function (b) {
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

  input.addEventListener('change', function () {
    var tool = input.getAttribute('data-for') || current;
    var picked = Array.prototype.slice.call(input.files || []);
    if (!picked.length) return;
    var ok = [], bad = [];
    picked.forEach(function (f) {
      var good = tool === 'img2pdf' ? isImg(f) : isPdf(f);
      (good ? ok : bad).push(f);
    });
    if (tool === 'split' || tool === 'compress') state[tool] = ok.slice(0, 1);
    else state[tool] = state[tool].concat(ok);
    render(tool);
    if (bad.length) note(tool, t('t_badtype'), 'bad');
  });

  function note(tool, text, cls) {
    var box = root.querySelector('[data-res="' + tool + '"]');
    if (!box) return;
    box.innerHTML = '';
    var p = document.createElement('div');
    p.className = cls || '';
    p.textContent = text;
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
    a.download = r.name;
    a.textContent = t('download');
    box.appendChild(a);
  }

  function fail(tool, e) {
    var box = root.querySelector('[data-res="' + tool + '"]');
    box.innerHTML = '';
    var d = document.createElement('div');
    d.className = 'bad';
    d.textContent = (e && e.message) ? e.message : t('failed');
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
        job = FF.tools.splitPdf(files[0], { perPage: perPage, ranges: ranges, onProgress: p });
      } else {
        job = FF.tools.compressPdf(files[0], {
          quality: +document.getElementById('tPdfQ').value,
          onProgress: p
        });
      }
      job.then(function (r) {
        var extra = null;
        if (tool === 'compress') {
          var diff = r.after - r.before;
          var pct = Math.round(Math.abs(diff) / r.before * 100);
          extra = document.createElement('div');
          extra.className = diff <= 0 ? 'ok' : 'bad';
          extra.textContent = t('t_before') + ' ' + fmt(r.before) + ' \u00b7 ' +
            t('t_after') + ' ' + fmt(r.after) + ' \u00b7 ' +
            (diff <= 0 ? t('t_shrank') : t('t_grew')) + ' ';
          var pc = document.createElement('span');
          pc.setAttribute('dir', 'ltr');
          pc.textContent = pct + '%';
          extra.appendChild(pc);
          var warn = document.createElement('div');
          warn.className = 'sizes';
          warn.textContent = t('n_pdf_raster');
          extra.appendChild(warn);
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
  [['tImgQ', 'tImgQOut'], ['tPdfQ', 'tPdfQOut']].forEach(function (pair) {
    var a = document.getElementById(pair[0]), b = document.getElementById(pair[1]);
    if (a && b) a.addEventListener('input', function () { b.textContent = a.value; });
  });

  ['img2pdf', 'merge', 'split', 'compress'].forEach(render);

  var lb = document.getElementById('langBtn');
  if (lb) lb.addEventListener('click', function () {
    setTimeout(function () { ['img2pdf', 'merge', 'split', 'compress'].forEach(render); }, 0);
  });
})();
