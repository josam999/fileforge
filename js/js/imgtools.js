/* FileForge image tools UI: crop, rotate, resize, compress */
(function () {
  var T = window.I18N || {};
  function lang() { return document.documentElement.lang === 'en' ? 'en' : 'ar'; }
  function t(k) { var d = T[lang()] || T.ar || {}; return d[k] != null ? d[k] : (T.ar && T.ar[k]) || k; }

  var root = document.getElementById('imgTools');
  if (!root || !window.FFIMG) return;

  var el = {
    pick: document.getElementById('imgPick'), file: document.getElementById('imgFile'),
    info: document.getElementById('imgInfo'), stage: document.getElementById('imgStage'),
    wrap: document.getElementById('imgWrap'), prev: document.getElementById('imgPrev'),
    box: document.getElementById('cropBox'), cropOn: document.getElementById('cropOn'),
    rotL: document.getElementById('rotL'), rotR: document.getElementById('rotR'), rotReset: document.getElementById('rotReset'),
    ang: document.getElementById('imgAng'), angOut: document.getElementById('imgAngOut'),
    mode: document.getElementById('imgMode'), w: document.getElementById('imgW'), h: document.getElementById('imgH'),
    lock: document.getElementById('imgLock'), fmt: document.getElementById('imgFmt'),
    qRow: document.getElementById('imgQRow'), q: document.getElementById('imgQ'), qOut: document.getElementById('imgQOut'),
    run: document.getElementById('imgRun'), res: document.getElementById('imgRes')
  };

  var st = {
    file: null, img: null, url: null, nw: 0, nh: 0, pw: 0, ph: 0,
    box: { x: 0, y: 0, w: 0, h: 0 }, rot90: 0, angle: 0, userSized: false, busy: false
  };

  function fmtSize(b) {
    if (b < 1024) return b + ' B';
    if (b < 1048576) return (b / 1024).toFixed(1) + ' KB';
    return (b / 1048576).toFixed(2) + ' MB';
  }
  function baseName(n) { return String(n || 'image').replace(/\.[^.]+$/, ''); }
  function isImg(f) { return /^image\/(jpeg|png|webp)$/.test(f.type) || /\.(jpe?g|png|webp)$/i.test(f.name); }

  function naturalDims() {
    var w = el.cropOn.checked ? Math.max(1, Math.round(st.box.w * st.nw / st.pw)) : st.nw;
    var h = el.cropOn.checked ? Math.max(1, Math.round(st.box.h * st.nh / st.ph)) : st.nh;
    return window.FFIMG.rotateDims(w, h, st.rot90, st.angle);
  }

  function syncSize() {
    if (st.userSized) return;
    var d = naturalDims();
    if (el.mode.value === 'pct') {
      el.w.value = 100; el.h.value = 100;
    } else { el.w.value = d.w; el.h.value = d.h; }
  }

  function drawPreview() {
    var maxW = Math.min(760, Math.max(240, el.wrap.clientWidth || 320));
    var scale = Math.min(maxW / st.nw, 560 / st.nh, 1);
    st.pw = Math.max(1, Math.round(st.nw * scale));
    st.ph = Math.max(1, Math.round(st.nh * scale));
    el.prev.width = st.pw; el.prev.height = st.ph;
    var c = el.prev.getContext('2d');
    c.clearRect(0, 0, st.pw, st.ph);
    c.imageSmoothingQuality = 'high';
    c.drawImage(st.img, 0, 0, st.pw, st.ph);
    st.box = { x: 0, y: 0, w: st.pw, h: st.ph };
    paintBox();
  }

  var dim = document.createElement('div');
  dim.className = 'dim'; dim.hidden = true;
  el.wrap.appendChild(dim);

  function paintBox() {
    var b = st.box;
    if (!dim.parentNode) el.wrap.appendChild(dim);
    dim.hidden = !el.cropOn.checked;
    var r = function (n) { return (n / (st.pw || 1) * 100).toFixed(2) + '%'; };
    dim.style.clipPath = 'polygon(evenodd, 0 0, 100% 0, 100% 100%, 0 100%, 0 0, ' +
      r(b.x) + ' ' + r(b.y) + ', ' + r(b.x) + ' ' + r(b.y + b.h) + ', ' +
      r(b.x + b.w) + ' ' + r(b.y + b.h) + ', ' + r(b.x + b.w) + ' ' + r(b.y) + ', ' +
      r(b.x) + ' ' + r(b.y) + ')';
    el.box.style.left = b.x + 'px';
    el.box.style.top = b.y + 'px';
    el.box.style.width = b.w + 'px';
    el.box.style.height = b.h + 'px';
  }

  function clampBox(b) {
    var min = 24;
    b.w = Math.max(min, Math.min(b.w, st.pw));
    b.h = Math.max(min, Math.min(b.h, st.ph));
    b.x = Math.max(0, Math.min(b.x, st.pw - b.w));
    b.y = Math.max(0, Math.min(b.y, st.ph - b.h));
    return b;
  }

  /* drag / resize the crop box with a finger or mouse */
  var drag = null;
  el.box.addEventListener('pointerdown', function (e) {
    var h = e.target.getAttribute && e.target.getAttribute('data-h');
    drag = { h: h || 'move', sx: e.clientX, sy: e.clientY, b: { x: st.box.x, y: st.box.y, w: st.box.w, h: st.box.h } };
    el.box.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  el.box.addEventListener('pointermove', function (e) {
    if (!drag) return;
    var dx = e.clientX - drag.sx, dy = e.clientY - drag.sy, b = drag.b, n;
    if (drag.h === 'move') {
      n = { x: b.x + dx, y: b.y + dy, w: b.w, h: b.h };
    } else {
      var x1 = b.x, y1 = b.y, x2 = b.x + b.w, y2 = b.y + b.h;
      if (drag.h.indexOf('w') >= 0) x1 = b.x + dx;
      if (drag.h.indexOf('e') >= 0) x2 = b.x + b.w + dx;
      if (drag.h.indexOf('n') >= 0) y1 = b.y + dy;
      if (drag.h.indexOf('s') >= 0) y2 = b.y + b.h + dy;
      n = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
    }
    st.box = clampBox(n);
    paintBox();
    st.userSized = false; syncSize();
    e.preventDefault();
  });
  function endDrag(e) { if (drag) { drag = null; try { el.box.releasePointerCapture(e.pointerId); } catch (x) {} } }
  el.box.addEventListener('pointerup', endDrag);
  el.box.addEventListener('pointercancel', endDrag);

  el.cropOn.addEventListener('change', function () {
    el.box.hidden = !el.cropOn.checked;
    dim.hidden = !el.cropOn.checked;
    paintBox();
    st.userSized = false; syncSize();
  });

  function load(file) {
    if (!file) return;
    if (!isImg(file)) { el.res.innerHTML = '<div class="bad">' + t('i_bad') + '</div>'; return; }
    if (st.url) URL.revokeObjectURL(st.url);
    st.file = file; st.rot90 = 0; st.angle = 0; st.userSized = false;
    el.ang.value = 0; el.angOut.textContent = '0°';
    el.res.innerHTML = '<div class="muted">' + t('i_working') + '</div>';
    window.FFIMG.load(file).then(function (o) {
      st.img = o.img; st.url = o.url; st.nw = o.w; st.nh = o.h;
      el.stage.hidden = false;
      el.info.textContent = file.name + ' · ' + o.w + '×' + o.h + ' · ' + fmtSize(file.size);
      el.info.setAttribute('dir', 'auto');
      el.cropOn.checked = false; el.box.hidden = true;
      drawPreview(); syncSize();
      el.res.innerHTML = '';
      var d = naturalDims();
      if (el.fmt.value === 'png' && d.w * d.h > 24e6) el.fmt.value = 'jpg';
      toggleQ();
    }).catch(function () { el.res.innerHTML = '<div class="bad">' + t('i_bad') + '</div>'; });
  }

  el.pick.addEventListener('click', function () { el.file.value = ''; el.file.click(); });
  el.file.addEventListener('change', function () { load((el.file.files || [])[0]); });

  function rot(d) { st.rot90 = ((st.rot90 + d) % 4 + 4) % 4; st.userSized = false; syncSize(); }
  el.rotL.addEventListener('click', function () { rot(-1); });
  el.rotR.addEventListener('click', function () { rot(1); });
  el.rotReset.addEventListener('click', function () {
    st.rot90 = 0; st.angle = 0; el.ang.value = 0; el.angOut.textContent = '0°';
    st.userSized = false; syncSize();
  });
  el.ang.addEventListener('input', function () {
    st.angle = parseInt(el.ang.value, 10) || 0;
    el.angOut.textContent = st.angle + '°';
    st.userSized = false; syncSize();
  });

  function toggleQ() {
    var on = el.fmt.value !== 'png';
    el.qRow.style.display = on ? '' : 'none';
  }
  el.fmt.addEventListener('change', toggleQ);
  el.q.addEventListener('input', function () { el.qOut.textContent = el.q.value; });

  el.mode.addEventListener('change', function () { st.userSized = false; syncSize(); });

  function dimsFromInputs() {
    var d = naturalDims();
    var w = parseFloat(el.w.value), h = parseFloat(el.h.value);
    if (el.mode.value === 'pct') {
      w = d.w * (isFinite(w) && w > 0 ? w : 100) / 100;
      h = d.h * (isFinite(h) && h > 0 ? h : 100) / 100;
    }
    if (!isFinite(w) || w <= 0) w = d.w;
    if (!isFinite(h) || h <= 0) h = d.h;
    return { w: Math.max(1, Math.round(w)), h: Math.max(1, Math.round(h)), nat: d };
  }

  function linkAR(src) {
    if (!el.lock.checked) return;
    var d = naturalDims();
    var ar = d.w / d.h;
    if (el.mode.value === 'pct') {
      var v = parseFloat(src === 'w' ? el.w.value : el.h.value);
      if (isFinite(v) && v > 0) { el.w.value = v; el.h.value = v; }
    } else if (src === 'w') {
      var w = parseFloat(el.w.value);
      if (isFinite(w) && w > 0) el.h.value = Math.max(1, Math.round(w / ar));
    } else {
      var h = parseFloat(el.h.value);
      if (isFinite(h) && h > 0) el.w.value = Math.max(1, Math.round(h * ar));
    }
  }
  el.w.addEventListener('input', function () { st.userSized = true; linkAR('w'); });
  el.h.addEventListener('input', function () { st.userSized = true; linkAR('h'); });
  el.lock.addEventListener('change', function () { if (el.lock.checked) linkAR('w'); });

  el.run.addEventListener('click', function () {
    if (!st.img || st.busy) return;
    st.busy = true;
    el.run.disabled = true;
    el.res.innerHTML = '<div class="muted">' + t('i_working') + '</div>';
    var d = dimsFromInputs();
    var crop = null;
    if (el.cropOn.checked) {
      var sx = st.nw / st.pw, sy = st.nh / st.ph;
      var x = Math.round(st.box.x * sx), y = Math.round(st.box.y * sy);
      var w = Math.round(st.box.w * sx), h = Math.round(st.box.h * sy);
      crop = { x: Math.max(0, Math.min(x, st.nw - 1)), y: Math.max(0, Math.min(y, st.nh - 1)),
               w: Math.max(1, Math.min(w, st.nw - x)), h: Math.max(1, Math.min(h, st.nh - y)) };
    }
    var opts = {
      img: st.img, crop: crop, rot90: st.rot90, angle: st.angle,
      resize: { w: d.w, h: d.h }, format: el.fmt.value,
      quality: (parseInt(el.q.value, 10) || 90) / 100
    };
    window.FFIMG.render(opts).then(function (r) {
      var name = baseName(st.file.name) + '-ff.' + (r.format === 'jpg' ? 'jpg' : r.format);
      var url = URL.createObjectURL(r.blob);
      el.res.innerHTML = '<div class="ok">' + t('i_result') + '</div>' +
        '<div class="sizes">' + d.nat.w + '×' + d.nat.h + ' · ' + fmtSize(st.file.size) + ' → ' + r.w + '×' + r.h + ' · ' + fmtSize(r.blob.size) + '</div>' +
        '<a class="btn primary" download="' + name + '" href="' + url + '">' + t('download') + ' · ' + name + '</a>';
      st.busy = false; el.run.disabled = false;
    }).catch(function (err) {
      var big = /memory|allocat|size/i.test(String(err && err.message));
      el.res.innerHTML = '<div class="bad">' + (big ? t('i_big') : String((err && err.message) || err)) + '</div>';
      st.busy = false; el.run.disabled = false;
    });
  });

  window.addEventListener('resize', function () {
    if (!st.img) return;
    var w = Math.round(st.box.w * st.pw / (st.pw || 1));
    drawPreview();
  });
})();
