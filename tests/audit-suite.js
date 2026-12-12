/* In-page suite for the FileForge re-audit. Loaded into the real page by tests/audit.js.
   Everything here runs against whatever build the page came from, so the same file
   measures the local checkout and the published site. */
/* Builds the fixtures that should not live in the repo: a two-page file with text
   inside and outside a crop box, two blank pages of different heights, a four-page
   scan-like file big enough that a tiny target size is impossible, and one clean
   Arabic line with a Latin number for OCR. Returns name -> base64. */
window.__makeFixtures = async function () {
  function b64(blob) {
    return blob.arrayBuffer().then(function (ab) {
      var u = new Uint8Array(ab), s = '';
      for (var i = 0; i < u.length; i += 8192) s += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
      return btoa(s);
    });
  }
  var out = {};
  var L = await new Promise(function (res, rej) {
    if (window.PDFLib) return res(window.PDFLib);
    var sc = document.createElement('script'); sc.src = 'vendor/pdf-lib.min.js'; sc.onload = function () { res(window.PDFLib); }; sc.onerror = rej; document.head.appendChild(sc);
  });
  var sent = await L.PDFDocument.create();
  var hf = await sent.embedFont(L.StandardFonts.Helvetica);
  for (var i = 0; i < 2; i++) {
    var pg = sent.addPage([432, 576]);
    pg.drawText('OUTSIDE SENTINEL', { x: 18, y: 552, size: 11, font: hf });
    pg.drawText('INSIDE SENTINEL', { x: 150, y: 280, size: 14, font: hf });
  }
  out['crop-sentinel.pdf'] = await b64(new Blob([await sent.save()], { type: 'application/pdf' }));

  var ba = await L.PDFDocument.create(); ba.addPage([432, 576]);
  out['blank-a.pdf'] = await b64(new Blob([await ba.save()], { type: 'application/pdf' }));
  var bb = await L.PDFDocument.create(); bb.addPage([432, 400]);
  out['blank-b.pdf'] = await b64(new Blob([await bb.save()], { type: 'application/pdf' }));

  function noise(w, h) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d'), img = x.createImageData(w, h), d = img.data, seed = 7;
    for (var k = 0; k < d.length; k += 4) {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      d[k] = seed & 255; d[k + 1] = (seed >> 8) & 255; d[k + 2] = (seed >> 16) & 255; d[k + 3] = 255;
    }
    x.putImageData(img, 0, 0);
    return new Promise(function (res) { c.toBlob(res, 'image/jpeg', 0.92); });
  }
  var scan = await L.PDFDocument.create();
  var nj = await scan.embedJpg(new Uint8Array(await (await noise(1000, 1400)).arrayBuffer()));
  for (var s2 = 0; s2 < 4; s2++) {
    var sp = scan.addPage([595, 842]);
    sp.drawImage(nj, { x: 0, y: 0, width: 595, height: 842 });
  }
  out['longscan.pdf'] = await b64(new Blob([await scan.save()], { type: 'application/pdf' }));

  try { await document.fonts.ready; } catch (e) {}
  var lc = document.createElement('canvas'); lc.width = 1200; lc.height = 150;
  var lx = lc.getContext('2d');
  lx.fillStyle = '#fff'; lx.fillRect(0, 0, lc.width, lc.height);
  lx.fillStyle = '#111'; lx.direction = 'rtl'; lx.textAlign = 'right';
  lx.font = '64px Tajawal, "Noto Naskh Arabic", serif';
  lx.fillText('هذه الصحيفة 1234 تتحدث.', 1170, 100);
  var linePng = await new Promise(function (res) { lc.toBlob(res, 'image/png'); });
  var om = await L.PDFDocument.create();
  var oi = await om.embedPng(new Uint8Array(await linePng.arrayBuffer()));
  var op = om.addPage([595, 842]);
  var ow = 520, oh = ow * (oi.height / oi.width);
  op.drawImage(oi, { x: 38, y: 842 - 80 - oh, width: ow, height: oh });
  out['ocr-mixed.pdf'] = await b64(new Blob([await om.save()], { type: 'application/pdf' }));
  /* Three pages of real text for the TIFF: the OCR case has to read a multi-page TIFF,
     so the pages must carry glyphs. Raw RGB goes back to Node, which writes the file. */
  var TW = 360, TH = 480, tpages = [];
  for (var tp = 0; tp < 3; tp++) {
    var tc = document.createElement('canvas'); tc.width = TW; tc.height = TH;
    var tx = tc.getContext('2d');
    tx.fillStyle = '#fff'; tx.fillRect(0, 0, TW, TH);
    tx.fillStyle = '#111'; tx.textAlign = 'center';
    tx.font = '34px Arial, Helvetica, sans-serif';
    tx.fillText('TIFF page ' + (tp + 1), TW / 2, 140);
    tx.font = '26px Arial, Helvetica, sans-serif';
    tx.fillText('FORGE TIFF LINE', TW / 2, 210);
    tx.fillText('Number 42' + (tp + 1), TW / 2, 260);
    var px = tx.getImageData(0, 0, TW, TH).data;
    var rgb = new Uint8Array(TW * TH * 3), o = 0;
    for (var q = 0; q < px.length; q += 4) { rgb[o++] = px[q]; rgb[o++] = px[q + 1]; rgb[o++] = px[q + 2]; }
    var bin = '';
    for (var z = 0; z < rgb.length; z += 8192) bin += String.fromCharCode.apply(null, rgb.subarray(z, z + 8192));
    tpages.push(btoa(bin));
  }
  out.__tiffPages = tpages; out.__tiffW = TW; out.__tiffH = TH;

  return out;
};

window.__auditSuite = async function (FX) {
  var R = [];
  function u8(b64) { var s = atob(b64), a = new Uint8Array(s.length); for (var i = 0; i < s.length; i++) a[i] = s.charCodeAt(i); return a; }
  function F(n) { if (!FX[n]) throw new Error('missing fixture ' + n); return new File([u8(FX[n])], n); }
  function rec(group, name, input, expect, status, detail) { R.push({ group: group, name: name, input: input, expect: expect, status: status, detail: String(detail == null ? '' : detail).slice(0, 600) }); }
  async function t(group, name, input, expect, fn) {
    var t0 = performance.now();
    try { var d = await fn(); rec(group, name, input, expect, 'PASS', (d || '') + ' [' + Math.round(performance.now() - t0) + 'ms]'); }
    catch (e) { rec(group, name, input, expect, 'FAIL', String((e && e.message) || e)); }
  }
  function known(group, name, input, expect, detail) { rec(group, name, input, expect, 'KNOWN', detail); }
  function fail(msg) { throw new Error(msg); }
  async function lib() {
    if (window.PDFLib) return window.PDFLib;
    await new Promise(function (res, rej) { var s = document.createElement('script'); s.src = 'vendor/pdf-lib.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    return window.PDFLib;
  }
  async function pjs() {
    if (window.pdfjsLib) return window.pdfjsLib;
    await new Promise(function (res, rej) { var s = document.createElement('script'); s.src = 'vendor/pdf.min.js'; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
    return window.pdfjsLib;
  }
  async function bytesOf(blob) { return new Uint8Array(await blob.arrayBuffer()); }
  function head(u, n) { n = n || 8; var s = ''; for (var i = 0; i < Math.min(n, u.length); i++) s += u[i].toString(16).padStart(2, '0'); return s; }
  async function pdfTextAll(file) {
    var L = await pjs();
    var doc = await L.getDocument({ data: new Uint8Array(await file.arrayBuffer()), isEvalSupported: false }).promise;
    var out = [];
    for (var i = 1; i <= doc.numPages; i++) { var pg = await doc.getPage(i); var tc = await pg.getTextContent(); out.push(tc.items.map(function (x) { return x.str; }).join('')); }
    await doc.destroy();
    return out;
  }
  async function pdfText(file, page) { return (await pdfTextAll(file))[(page || 1) - 1]; }
  async function pageSizes(file) {
    var L = await lib();
    var doc = await L.PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    return doc.getPages().map(function (p) { var c = p.getCropBox(); return { w: Math.round(p.getWidth()), h: Math.round(p.getHeight()), rot: p.getRotation().angle, crop: [Math.round(c.x), Math.round(c.y), Math.round(c.width), Math.round(c.height)] }; });
  }
  async function imagePageCount(file) {
    var L = await lib();
    var doc = await L.PDFDocument.load(await file.arrayBuffer(), { ignoreEncryption: true });
    return doc.getPages().map(function (p) {
      var n = 0;
      try {
        var res = p.node.Resources(); if (!res) return 0;
        var xo = res.lookup(L.PDFName.of('XObject')); if (!xo || !xo.keys) return 0;
        xo.keys().forEach(function (k) { var o = xo.lookup(k); if (o && o.dict && String(o.dict.get(L.PDFName.of('Subtype'))) === '/Image') n++; });
      } catch (e) { return -1; }
      return n;
    });
  }
  function asFile(blob, name) { return new File([blob], name); }
  /* Every stream in the file, inflated where it is Flate, joined as Latin-1 text.
     This is how "the text is still in the file" is measured: pdf.js clips text to the
     crop box, so it cannot see what a crop only hides. */
  async function rawStreamText(file) {
    var u = await bytesOf(file);
    var s = new TextDecoder('latin1').decode(u);
    var out = '', i = 0;
    while ((i = s.indexOf('stream', i)) >= 0) {
      var start = i + 6;
      if (s[start] === '\r') start++;
      if (s[start] === '\n') start++;
      var end = s.indexOf('endstream', start);
      if (end < 0) break;
      var chunk = u.slice(start, end);
      i = end + 9;
      var got = null;
      for (var v = 0; v < 4 && !got; v++) {
        try {
          var bytes = v === 0 ? chunk : chunk.slice(0, Math.max(0, chunk.length - v));
          var ab = await new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer();
          got = new TextDecoder('latin1').decode(new Uint8Array(ab));
        } catch (e) { got = null; }
      }
      out += got || new TextDecoder('latin1').decode(chunk);
    }
    /* pdf-lib writes text as a hex string, so decode every <...> run to what it says. */
    out = out.replace(/<([0-9A-Fa-f\s]{4,})>/g, function (m, hex) {
      var clean = hex.replace(/\s+/g, '');
      if (clean.length % 2) return m;
      var t = '';
      for (var k = 0; k < clean.length; k += 2) t += String.fromCharCode(parseInt(clean.substr(k, 2), 16));
      return t;
    });
    return out;
  }
  window.__audit = { F: F, t: t, known: known, rec: rec, bytesOf: bytesOf, pdfText: pdfText, pdfTextAll: pdfTextAll, pageSizes: pageSizes, imagePageCount: imagePageCount, lib: lib, asFile: asFile, head: head, rawText: rawStreamText };
  await window.__auditMatrix();
  await window.__auditTools();
  await window.__auditOcr();
  return R;
};
