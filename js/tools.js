/* FileForge - PDF tools UI: images to PDF, merge, split, compress */
(function () {
  var T = window.I18N || {};
  function curLang() { return document.documentElement.lang === 'en' ? 'en' : 'ar'; }
  function t(k) { var d = T[curLang()] || T.ar || {}; return d[k] != null ? d[k] : (T.ar && T.ar[k]) || k; }

  var state = { img2pdf: [], merge: [], split: [], compress: [], protect: [], unlock: [], numbers: [], watermark: [] };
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
    if (tool === 'split' || tool === 'compress' || tool === 'organize' || tool === 'protect' || tool === 'unlock' || tool === 'numbers' || tool === 'watermark') state[tool] = ok.slice(0, 1);
    else state[tool] = state[tool].concat(ok);
    render(tool);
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
        var upw = document.getElementById('tUnlockPw').value || '';
        if (!upw) { btn.disabled = false; note(tool, t('t_needpw'), 'bad'); return; }
        job = FF.tools.unlockPdf(files[0], { password: upw, onProgress: p });
      } else if (tool === 'numbers') {
        job = FF.tools.addPageNumbers(files[0], {
          position: document.getElementById('tNumPos').value,
          style: document.getElementById('tNumStyle').value,
          start: +document.getElementById('tNumStart').value || 1,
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

  ['img2pdf', 'merge', 'split', 'compress', 'protect', 'unlock', 'numbers', 'watermark'].forEach(render);

  var lb = document.getElementById('langBtn');
  if (lb) lb.addEventListener('click', function () {
    setTimeout(function () { ['img2pdf', 'merge', 'split', 'compress', 'protect', 'unlock', 'numbers', 'watermark'].forEach(render); }, 0);
  });
})();
