/* FileForge - TIFF reading, in the browser.
   Browsers cannot decode TIFF in an <img>, so this module reads the file's own
   strips and hands them to the PDF renderer the browser already has (pdf.js),
   which understands every compression a scanner or an image editor writes:
   none, LZW, PackBits, Deflate, CCITT G3 and CCITT G4 (the fax compression most
   scanned documents use). No page is uploaded anywhere. */
(function (global) {
  'use strict';

  function u16(b, o, le) { return le ? (b[o] | (b[o + 1] << 8)) : ((b[o] << 8) | b[o + 1]); }
  function u32(b, o, le) {
    return le ? (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0
      : ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
  }

  var TYPE_SIZE = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8 };

  function readTags(bytes, ifdOffset, le) {
    var n = u16(bytes, ifdOffset, le);
    var tags = {}, next = 0;
    for (var i = 0; i < n; i++) {
      var e = ifdOffset + 2 + i * 12;
      if (e + 12 > bytes.length) break;
      var tag = u16(bytes, e, le), type = u16(bytes, e + 2, le), count = u32(bytes, e + 4, le);
      var size = (TYPE_SIZE[type] || 1) * count;
      var valOff = size <= 4 ? e + 8 : u32(bytes, e + 8, le);
      var vals = [];
      for (var k = 0; k < count; k++) {
        var o = valOff + k * (TYPE_SIZE[type] || 1);
        if (o + (TYPE_SIZE[type] || 1) > bytes.length) { vals.push(0); continue; }
        if (type === 3) vals.push(u16(bytes, o, le));
        else if (type === 4) vals.push(u32(bytes, o, le));
        else if (type === 1 || type === 6 || type === 7) vals.push(bytes[o]);
        else if (type === 5) vals.push(u32(bytes, o, le) / (u32(bytes, o + 4, le) || 1));
        else vals.push(bytes[o]);
      }
      tags[tag] = { type: type, count: count, v: vals };
    }
    next = u32(bytes, ifdOffset + 2 + n * 12, le);
    return { tags: tags, next: next };
  }

  function tagVal(tags, t, d) {
    var x = tags[t];
    return x && x.v.length ? x.v[0] : d;
  }
  function tagArr(tags, t) {
    var x = tags[t];
    return x ? x.v : [];
  }

  /* LZW (TIFF flavour, MSB-first codes) */
  function lzwDecode(data) {
    var out = [], dict, codeLen, next, prev;
    function reset() {
      dict = [];
      for (var i = 0; i < 256; i++) dict[i] = [i];
      dict[256] = null; dict[257] = null;
      codeLen = 9; next = 258; prev = null;
    }
    reset();
    var bitPos = 0, total = data.length * 8;
    function readCode() {
      if (bitPos + codeLen > total) return -1;
      var code = 0;
      for (var i = 0; i < codeLen; i++) {
        var byte = data[(bitPos + i) >> 3];
        var bit = (byte >> (7 - ((bitPos + i) & 7))) & 1;
        code = (code << 1) | bit;
      }
      bitPos += codeLen;
      return code;
    }
    for (;;) {
      var code = readCode();
      if (code < 0 || code === 257) break;
      if (code === 256) { reset(); continue; }
      var entry;
      if (code < next && dict[code]) entry = dict[code];
      else if (prev) entry = prev.concat([prev[0]]);
      else break;
      for (var j = 0; j < entry.length; j++) out.push(entry[j]);
      if (prev) {
        dict[next++] = prev.concat([entry[0]]);
        if (next + 1 >= (1 << codeLen) && codeLen < 12) codeLen++;
      }
      prev = entry;
    }
    return new Uint8Array(out);
  }

  function packBitsDecode(data, expected) {
    var out = [], i = 0;
    while (i < data.length) {
      var n = data[i++];
      if (n < 128) { for (var k = 0; k <= n && i < data.length; k++) out.push(data[i++]); }
      else if (n > 128) { var c = data[i++]; for (var k2 = 0; k2 < 257 - n; k2++) out.push(c); }
    }
    return new Uint8Array(expected ? out.slice(0, expected) : out);
  }

  function inflate(data) {
    var f = global.fflate;
    if (!f) return null;
    try { return f.inflateSync(data); } catch (e) { try { return f.unzlibSync(data); } catch (e2) { return null; } }
  }

  function predictor(data, width, rows, spp, bpc) {
    // horizontal differencing, 8-bit only (what scanners and encoders actually write)
    if (bpc !== 8) return data;
    var stride = width * spp, out = new Uint8Array(data.length);
    for (var r = 0; r < rows; r++) {
      var o = r * stride;
      for (var x = 0; x < stride; x++) {
        var left = x >= spp ? out[o + x - spp] : 0;
        out[o + x] = (data[o + x] + left) & 0xff;
      }
    }
    return out;
  }

  function stripsOf(tags) {
    var offs = tagArr(tags, 273), counts = tagArr(tags, 279);
    if (!offs.length) { offs = tagArr(tags, 324); counts = tagArr(tags, 325); }
    return offs.map(function (o, i) { return { off: o, len: counts[i] || 0 }; });
  }

  function pageInfo(bytes, tags) {
    var w = tagVal(tags, 256, 0), h = tagVal(tags, 257, 0);
    var bps = tagArr(tags, 258);
    var bpc = bps.length ? bps[0] : 1;
    var comp = tagVal(tags, 259, 1);
    var photo = tagVal(tags, 262, 1);
    var spp = tagVal(tags, 277, 1);
    var rps = tagVal(tags, 278, h);
    var planar = tagVal(tags, 284, 1);
    var pred = tagVal(tags, 317, 1);
    var fill = tagVal(tags, 266, 1);
    var cmaplen = tagArr(tags, 320).length;
    return { w: w, h: h, bpc: bpc, comp: comp, photo: photo, spp: spp, rps: rps, planar: planar, pred: pred, fill: fill, cmap: cmaplen ? tagArr(tags, 320) : null };
  }

  /* Builds a PDF that wraps the TIFF's own strips, then lets pdf.js decode it. */
  function tiffToPdfBytes(pages) {
    var objs = [], out = '';
    function add(s) { objs.push(s); return objs.length; }
    var pageIds = [], contentIds = [];
    var catalogId = null, pagesId = null;
    var parts = [];
    pages.forEach(function (p) {
      var imgDict = '<< /Type /XObject /Subtype /Image /Width ' + p.w + ' /Height ' + p.h +
        ' /BitsPerComponent ' + p.bpc + ' /ColorSpace ' + (p.space || '/DeviceGray');
      if (p.decode) imgDict += ' /Decode ' + p.decode;
      if (p.filter) {
        imgDict += ' /Filter ' + p.filter;
        if (p.parms) imgDict += ' /DecodeParms ' + p.parms;
      }
      imgDict += ' /Length ' + p.data.length + ' >>\nstream\n';
      var imgId = add({ dict: imgDict, stream: p.data });
      var content = 'q ' + p.w + ' 0 0 ' + p.h + ' 0 0 cm /Im0 Do Q';
      var contentId = add({ dict: '<< /Length ' + content.length + ' >>\nstream\n' + content + '\nendstream' });
      var pageId = add({ dict: null, refs: [imgId, contentId], w: p.w, h: p.h });
      pageIds.push(pageId);
      contentIds.push(contentId);
    });
    var pagesObjId = add({ dict: null, kids: pageIds.slice() });
    pageIds.forEach(function (pid) {
      var o = objs[pid - 1];
      o.dict = '<< /Type /Page /Parent ' + pagesObjId + ' 0 R /MediaBox [0 0 ' + o.w + ' ' + o.h + '] /Resources << /XObject << /Im0 ' + o.refs[0] + ' 0 R >> >> /Contents ' + o.refs[1] + ' 0 R >>';
    });
    objs[pagesObjId - 1].dict = '<< /Type /Pages /Count ' + pageIds.length + ' /Kids [' + pageIds.map(function (i) { return i + ' 0 R'; }).join(' ') + '] >>';
    var catId = add({ dict: '<< /Type /Catalog /Pages ' + pagesObjId + ' 0 R >>' });
    // write file
    var buf = [], offsets = [], pos = 0;
    function push(s) {
      var bytes = typeof s === 'string' ? strBytes(s) : s;
      buf.push(bytes); pos += bytes.length;
    }
    push('%PDF-1.4\n');
    objs.forEach(function (o, idx) {
      offsets[idx + 1] = pos;
      push((idx + 1) + ' 0 obj\n');
      if (o.stream !== undefined) { push(o.dict); push(o.stream); push('\nendstream\nendobj\n'); }
      else { push(o.dict + '\nendobj\n'); }
    });
    var xref = pos;
    push('xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n');
    for (var i = 1; i <= objs.length; i++) {
      var off = String(offsets[i]);
      while (off.length < 10) off = '0' + off;
      push(off + ' 00000 n \n');
    }
    push('trailer\n<< /Size ' + (objs.length + 1) + ' /Root ' + catId + ' 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
    var total = 0;
    buf.forEach(function (b) { total += b.length; });
    var outBytes = new Uint8Array(total), o2 = 0;
    buf.forEach(function (b) { outBytes.set(b, o2); o2 += b.length; });
    return outBytes;
  }
  function strBytes(s) {
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  }

  function pageToPdfImage(bytes, tags) {
    var info = pageInfo(bytes, tags);
    if (!info.w || !info.h) throw new Error('TIFF_NOSIZE');
    var strips = stripsOf(tags);
    if (!strips.length) throw new Error('TIFF_NOSTRIP');
    var raw;
    if (strips.length === 1) {
      raw = bytes.subarray(strips[0].off, strips[0].off + (strips[0].len || (bytes.length - strips[0].off)));
    } else {
      // several strips: decode them ourselves when the compression allows it
      var chunks = [], totalLen = 0;
      strips.forEach(function (s) {
        var d = bytes.subarray(s.off, s.off + s.len);
        var dec;
        if (info.comp === 1) dec = d;
        else if (info.comp === 8 || info.comp === 32946) dec = inflate(d);
        else if (info.comp === 32773) dec = packBitsDecode(d);
        else if (info.comp === 5) dec = lzwDecode(d);
        else dec = null;
        if (dec) { chunks.push(dec); totalLen += dec.length; }
      });
      if (chunks.length !== strips.length) throw new Error('TIFF_MULTISTRIP_FAX');
      var joined = new Uint8Array(totalLen), o = 0;
      chunks.forEach(function (c) { joined.set(c, o); o += c.length; });
      if (info.pred === 2) joined = predictor(joined, info.w, info.h, info.spp, info.bpc);
      raw = joined;
      info.comp = 1;
      info.pred = 1;
    }
    if (info.fill === 2) {
      var rev = new Uint8Array(raw.length);
      for (var i = 0; i < raw.length; i++) {
        var b = raw[i];
        rev[i] = ((b & 1) << 7) | ((b & 2) << 5) | ((b & 4) << 3) | ((b & 8) << 1) | ((b & 16) >> 1) | ((b & 32) >> 3) | ((b & 64) >> 5) | ((b & 128) >> 7);
      }
      raw = rev;
    }
    var p = { w: info.w, h: info.h, bpc: info.bpc, data: raw, filter: null, parms: null, space: '/DeviceGray', decode: null };
    if (info.cmap && info.bpc <= 8) {
      // palette TIFF: let pdf.js handle it as an indexed image
      p.space = '[/Indexed /DeviceRGB ' + ((info.cmap.length / 3) - 1) + ' <' + Array.prototype.map.call(new Uint8Array(
        (function () {
          var arr = new Uint8Array(info.cmap.length);
          for (var q = 0; q < info.cmap.length; q++) arr[q] = Math.round((info.cmap[q] || 0) / 257);
          return arr;
        })()
      ), function (v) { return (v < 16 ? '0' : '') + v.toString(16); }).join('') + '>]';
    } else if (info.spp >= 3) {
      p.space = '/DeviceRGB';
    }
    if (info.comp === 4) {
      p.filter = '/CCITTFaxDecode';
      p.parms = '<< /K -1 /Columns ' + info.w + ' /Rows ' + info.h + ' /BlackIs1 ' + (info.photo === 0 ? 'false' : 'true') + ' >>';
      p.bpc = 1;
    } else if (info.comp === 3) {
      p.filter = '/CCITTFaxDecode';
      p.parms = '<< /K ' + (tagVal(tags, 292, 0) & 1 ? '1' : '0') + ' /Columns ' + info.w + ' /Rows ' + info.h + ' /BlackIs1 ' + (info.photo === 0 ? 'false' : 'true') + ' >>';
      p.bpc = 1;
    } else if (info.comp === 5) {
      p.filter = '/LZWDecode';
      if (info.pred === 2) p.parms = '<< /Predictor 2 /Columns ' + info.w + ' /Colors ' + info.spp + ' /BitsPerComponent ' + info.bpc + ' >>';
    } else if (info.comp === 8 || info.comp === 32946) {
      p.filter = '/FlateDecode';
      if (info.pred === 2) p.parms = '<< /Predictor 2 /Columns ' + info.w + ' /Colors ' + info.spp + ' /BitsPerComponent ' + info.bpc + ' >>';
    } else if (info.comp === 32773) {
      p.filter = '/RunLengthDecode';
    } else if (info.comp !== 1) {
      throw new Error('TIFF_COMP_' + info.comp);
    }
    if (info.photo === 0 && !p.filter) p.decode = '[1 0]';
    if (info.photo === 0 && p.filter === '/LZWDecode' || (info.photo === 0 && p.filter === '/FlateDecode') || (info.photo === 0 && p.filter === '/RunLengthDecode')) p.decode = '[1 0]';
    return p;
  }

  /* returns [{width, height, canvas}] for every page in the file */
  function decode(bytes, render) {
    var le = bytes[0] === 0x49 && bytes[1] === 0x49;
    var be = bytes[0] === 0x4d && bytes[1] === 0x4d;
    if (!le && !be) throw new Error('TIFF_BAD');
    if (u16(bytes, 2, le) !== 42) throw new Error('TIFF_BAD');
    var ifd = u32(bytes, 4, le), pages = [], guard = 0;
    while (ifd && ifd < bytes.length && guard++ < 200) {
      var r = readTags(bytes, ifd, le);
      try { pages.push(pageToPdfImage(bytes, r.tags)); } catch (e) { if (pages.length === 0) throw e; }
      ifd = r.next;
    }
    if (!pages.length) throw new Error('TIFF_BAD');
    var pdf = tiffToPdfBytes(pages);
    return render(pdf).then(function (canvases) { return canvases; });
  }

  var API = { decode: decode, _pages: function (bytes) {
    var le = bytes[0] === 0x49 && bytes[1] === 0x49;
    var ifd = u32(bytes, 4, le), out = [], guard = 0;
    while (ifd && ifd < bytes.length && guard++ < 200) {
      var r = readTags(bytes, ifd, le);
      out.push(pageInfo(bytes, r.tags));
      ifd = r.next;
    }
    return out;
  } };
  global.FFTIFF = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
