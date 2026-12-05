/* FileForge - real PDF encryption (Standard Security Handler) and decryption.
   Runs in the browser. No file ever leaves the device.

   Protect  : RC4 128-bit (revision 3), the same scheme most PDF writers use.
   Unlock   : reads RC4 (40/128), AES-128 (AESV2) and AES-256 (AESV3, revisions 5 and 6)
              protected files, using a password the user already knows.
              There is no cracking here and there never will be: an unknown password
              cannot be opened. */
(function (global) {
  'use strict';

  /* ---------------- MD5 ---------------- */
  var MD5_K = [], MD5_S = [7, 12, 17, 22, 5, 9, 14, 20, 4, 11, 16, 23, 6, 10, 15, 21];
  for (var i = 0; i < 64; i++) MD5_K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 4294967296) | 0;

  function md5(bytes) {
    var len = bytes.length;
    var withPad = ((len + 8) >> 6) * 64 + 64;
    var buf = new Uint8Array(withPad);
    buf.set(bytes);
    buf[len] = 0x80;
    var bitLen = len * 8;
    buf[withPad - 8] = bitLen & 0xff;
    buf[withPad - 7] = (bitLen >>> 8) & 0xff;
    buf[withPad - 6] = (bitLen >>> 16) & 0xff;
    buf[withPad - 5] = (bitLen >>> 24) & 0xff;
    var a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
    var M = new Int32Array(16);
    for (var off = 0; off < withPad; off += 64) {
      for (var j = 0; j < 16; j++) {
        M[j] = buf[off + j * 4] | (buf[off + j * 4 + 1] << 8) | (buf[off + j * 4 + 2] << 16) | (buf[off + j * 4 + 3] << 24);
      }
      var A = a0, B = b0, C = c0, D = d0;
      for (var k = 0; k < 64; k++) {
        var F, g;
        if (k < 16) { F = (B & C) | (~B & D); g = k; }
        else if (k < 32) { F = (D & B) | (~D & C); g = (5 * k + 1) & 15; }
        else if (k < 48) { F = B ^ C ^ D; g = (3 * k + 5) & 15; }
        else { F = C ^ (B | ~D); g = (7 * k) & 15; }
        var s = MD5_S[(k >> 4) * 4 + (k & 3)];
        var tmp = D;
        D = C;
        C = B;
        var x = (A + F + MD5_K[k] + M[g]) | 0;
        B = (B + ((x << s) | (x >>> (32 - s)))) | 0;
        A = tmp;
      }
      a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
    }
    var out = new Uint8Array(16);
    [a0, b0, c0, d0].forEach(function (v, idx) {
      out[idx * 4] = v & 0xff; out[idx * 4 + 1] = (v >>> 8) & 0xff; out[idx * 4 + 2] = (v >>> 16) & 0xff; out[idx * 4 + 3] = (v >>> 24) & 0xff;
    });
    return out;
  }

  /* ---------------- RC4 ---------------- */
  function rc4(key, data) {
    var S = new Uint8Array(256), j = 0, i;
    for (i = 0; i < 256; i++) S[i] = i;
    for (i = 0; i < 256; i++) {
      j = (j + S[i] + key[i % key.length]) & 0xff;
      var t = S[i]; S[i] = S[j]; S[j] = t;
    }
    var out = new Uint8Array(data.length);
    i = 0; j = 0;
    for (var k = 0; k < data.length; k++) {
      i = (i + 1) & 0xff;
      j = (j + S[i]) & 0xff;
      var t2 = S[i]; S[i] = S[j]; S[j] = t2;
      out[k] = data[k] ^ S[(S[i] + S[j]) & 0xff];
    }
    return out;
  }

  /* ---------------- AES via WebCrypto ---------------- */
  function sub() {
    var c = global.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    return c && c.subtle ? c.subtle : null;
  }
  function cat() {
    var parts = [], n = 0, i;
    for (i = 0; i < arguments.length; i++) n += arguments[i].length;
    var out = new Uint8Array(n), o = 0;
    for (i = 0; i < arguments.length; i++) { out.set(arguments[i], o); o += arguments[i].length; }
    return out;
  }
  function aesDecrypt(key, data) {
    if (!data.length) return Promise.resolve(new Uint8Array(0));
    var iv = data.subarray(0, 16), ct = data.subarray(16);
    if (!ct.length) return Promise.resolve(new Uint8Array(0));
    return sub().importKey('raw', key, { name: 'AES-CBC' }, false, ['decrypt']).then(function (k) {
      return sub().decrypt({ name: 'AES-CBC', iv: iv }, k, ct);
    }).then(function (pt) { return new Uint8Array(pt); }).catch(function () {
      // Some producers pad badly; retry as raw CBC by appending a full pad block.
      return sub().importKey('raw', key, { name: 'AES-CBC' }, false, ['decrypt']).then(function (k) {
        return sub().decrypt({ name: 'AES-CBC', iv: iv }, k, cat(ct, new Uint8Array(16)));
      }).then(function (pt) { return new Uint8Array(pt).subarray(0, Math.max(0, new Uint8Array(pt).length - 16)); });
    });
  }
  function aesEncrypt(key, data) {
    var iv = rnd(16);
    return sub().importKey('raw', key, { name: 'AES-CBC' }, false, ['encrypt']).then(function (k) {
      return sub().encrypt({ name: 'AES-CBC', iv: iv }, k, data);
    }).then(function (ct) { return cat(iv, new Uint8Array(ct)); });
  }
  function aesCbcNoPad(key, iv, data) {
    // WebCrypto always pads, so encrypt and drop the extra block.
    return sub().importKey('raw', key, { name: 'AES-CBC' }, false, ['encrypt']).then(function (k) {
      return sub().encrypt({ name: 'AES-CBC', iv: iv }, k, data);
    }).then(function (ct) { return new Uint8Array(ct).subarray(0, data.length); });
  }
  function digest(alg, data) {
    return sub().digest(alg, data).then(function (d) { return new Uint8Array(d); });
  }
  function rnd(n) {
    var out = new Uint8Array(n);
    var c = global.crypto || (typeof crypto !== 'undefined' ? crypto : null);
    if (c && c.getRandomValues) c.getRandomValues(out);
    else for (var i = 0; i < n; i++) out[i] = Math.floor(Math.random() * 256);
    return out;
  }

  /* ---------------- PDF object model ---------------- */
  var WS = { 0: 1, 9: 1, 10: 1, 12: 1, 13: 1, 32: 1 };
  function isWS(b) { return WS[b] === 1; }
  function isDelim(b) {
    return b === 0x28 || b === 0x29 || b === 0x3c || b === 0x3e || b === 0x5b || b === 0x5d ||
      b === 0x7b || b === 0x7d || b === 0x2f || b === 0x25;
  }

  function Reader(bytes) { this.b = bytes; this.i = 0; }
  Reader.prototype.skip = function () {
    var b = this.b;
    while (this.i < b.length) {
      var c = b[this.i];
      if (isWS(c)) { this.i++; continue; }
      if (c === 0x25) { while (this.i < b.length && b[this.i] !== 10 && b[this.i] !== 13) this.i++; continue; }
      break;
    }
  };
  Reader.prototype.word = function () {
    this.skip();
    var start = this.i, b = this.b;
    while (this.i < b.length && !isWS(b[this.i]) && !isDelim(b[this.i])) this.i++;
    var w = '';
    for (var k = start; k < this.i; k++) w += String.fromCharCode(b[k]);
    return w;
  };
  Reader.prototype.at = function (word) {
    this.skip();
    var b = this.b;
    if (this.i + word.length > b.length) return false;
    for (var k = 0; k < word.length; k++) if (b[this.i + k] !== word.charCodeAt(k)) return false;
    return true;
  };
  Reader.prototype.take = function (word) {
    if (!this.at(word)) return false;
    this.i += word.length;
    return true;
  };

  function parseValue(r) {
    r.skip();
    var b = r.b, c = b[r.i];
    if (c === undefined) return null;
    if (c === 0x2f) {
      r.i++;
      var name = '';
      while (r.i < b.length && !isWS(b[r.i]) && !isDelim(b[r.i])) {
        var ch = b[r.i];
        if (ch === 0x23 && r.i + 2 < b.length) {
          var v = parseInt(String.fromCharCode(b[r.i + 1], b[r.i + 2]), 16);
          if (isFinite(v)) { name += String.fromCharCode(v); r.i += 3; continue; }
        }
        name += String.fromCharCode(ch);
        r.i++;
      }
      return { __name: name };
    }
    if (c === 0x28) return parseLiteralString(r);
    if (c === 0x3c) {
      if (b[r.i + 1] === 0x3c) { r.i += 2; return parseDict(r); }
      return parseHexString(r);
    }
    if (c === 0x5b) {
      r.i++;
      var arr = [];
      for (;;) {
        r.skip();
        if (r.i >= b.length) break;
        if (b[r.i] === 0x5d) { r.i++; break; }
        var before = r.i;
        arr.push(parseValue(r));
        if (r.i === before) r.i++;
      }
      return arr;
    }
    if (c === 0x5d || c === 0x3e || c === 0x29 || c === 0x7d) { r.i++; return null; }
    var tokStart = r.i;
    while (r.i < b.length && !isWS(b[r.i]) && !isDelim(b[r.i])) r.i++;
    var tok = '';
    for (var k = tokStart; k < r.i; k++) tok += String.fromCharCode(b[k]);
    if (/^[+-]?\d+$/.test(tok)) {
      var save = r.i;
      r.skip();
      var genStart = r.i;
      while (r.i < b.length && b[r.i] >= 0x30 && b[r.i] <= 0x39) r.i++;
      var genTok = '';
      for (var g2 = genStart; g2 < r.i; g2++) genTok += String.fromCharCode(b[g2]);
      if (genTok) {
        var afterGen = r.i;
        r.skip();
        if (b[r.i] === 0x52) {
          var nb = r.i + 1;
          if (nb >= b.length || isWS(b[nb]) || isDelim(b[nb])) {
            r.i = nb;
            return { __ref: parseInt(tok, 10), gen: parseInt(genTok, 10) };
          }
        }
        r.i = afterGen;
      }
      r.i = save;
      return parseInt(tok, 10);
    }
    if (/^[+-]?(\d+\.\d*|\.\d+)$/.test(tok)) return parseFloat(tok);
    if (tok === 'true') return true;
    if (tok === 'false') return false;
    if (tok === 'null') return null;
    return { __kw: tok };
  }

  function parseLiteralString(r) {
    var b = r.b;
    r.i++;
    var depth = 1, out = [];
    while (r.i < b.length) {
      var c = b[r.i++];
      if (c === 0x5c) {
        var n = b[r.i++];
        if (n === 0x6e) out.push(10);
        else if (n === 0x72) out.push(13);
        else if (n === 0x74) out.push(9);
        else if (n === 0x62) out.push(8);
        else if (n === 0x66) out.push(12);
        else if (n === 0x28 || n === 0x29 || n === 0x5c) out.push(n);
        else if (n === 10) { /* continuation */ }
        else if (n === 13) { if (b[r.i] === 10) r.i++; }
        else if (n >= 0x30 && n <= 0x37) {
          var oct = n - 0x30;
          for (var q = 0; q < 2; q++) {
            var d = b[r.i];
            if (d >= 0x30 && d <= 0x37) { oct = oct * 8 + (d - 0x30); r.i++; } else break;
          }
          out.push(oct & 0xff);
        } else out.push(n);
        continue;
      }
      if (c === 0x28) { depth++; out.push(c); continue; }
      if (c === 0x29) { depth--; if (!depth) break; out.push(c); continue; }
      out.push(c);
    }
    return { __str: new Uint8Array(out) };
  }
  function parseHexString(r) {
    var b = r.b;
    r.i++;
    var hex = '', c;
    while (r.i < b.length) {
      c = b[r.i++];
      if (c === 0x3e) break;
      var ch = String.fromCharCode(c);
      if (/[0-9a-fA-F]/.test(ch)) hex += ch;
    }
    if (hex.length % 2) hex += '0';
    var out = new Uint8Array(hex.length / 2);
    for (var i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
    return { __str: out };
  }
  function parseDict(r) {
    var d = {};
    for (;;) {
      r.skip();
      var b = r.b;
      if (r.i >= b.length) break;
      if (b[r.i] === 0x3e && b[r.i + 1] === 0x3e) { r.i += 2; break; }
      var before = r.i;
      var key = parseValue(r);
      if (r.i === before) { r.i++; continue; }
      if (!key || !key.__name) continue;
      var val = parseValue(r);
      d[key.__name] = val;
    }
    return d;
  }

  function parseObjects(bytes) {
    var b = bytes, objs = [], byNum = {};
    var head = latin1(b);
    var re = /(\d+)[\x00\t\n\r\f ]+(\d+)[\x00\t\n\r\f ]+obj\b/g;
    var m;
    while ((m = re.exec(head))) {
      var num = parseInt(m[1], 10), gen = parseInt(m[2], 10);
      var r = new Reader(b);
      r.i = m.index + m[0].length;
      var val = parseValue(r);
      r.skip();
      var streamBytes = null;
      if (r.at('stream') && val && typeof val === 'object' && !val.__str && !val.__ref && !val.__name) {
        r.i += 6;
        if (b[r.i] === 13) r.i++;
        if (b[r.i] === 10) r.i++;
        var sStart = r.i, sEnd = -1;
        var len = val.Length;
        if (typeof len === 'number' && len >= 0 && sStart + len <= b.length) {
          var probe = new Reader(b); probe.i = sStart + len; probe.skip();
          if (probe.at('endstream')) sEnd = sStart + len;
        }
        if (sEnd < 0) {
          var idx = indexOfBytes(b, [0x65, 0x6e, 0x64, 0x73, 0x74, 0x72, 0x65, 0x61, 0x6d], sStart);
          sEnd = idx < 0 ? b.length : idx;
          while (sEnd > sStart && (b[sEnd - 1] === 10 || b[sEnd - 1] === 13)) sEnd--;
        }
        streamBytes = b.subarray(sStart, sEnd);
        r.i = sEnd;
        r.skip();
        if (r.at('endstream')) r.i += 9;
      }
      if (!byNum[num]) {
        var rec = { num: num, gen: gen, value: val, stream: streamBytes };
        objs.push(rec);
        byNum[num] = rec;
      }
      re.lastIndex = Math.max(re.lastIndex, r.i);
    }
    var withRoot = null, withSize = null;
    var tre = /trailer[\x00\t\n\r\f ]*<</g, tm;
    while ((tm = tre.exec(head))) {
      var tr2 = new Reader(b);
      tr2.i = tm.index + 7;
      tr2.skip();
      if (b[tr2.i] === 0x3c && b[tr2.i + 1] === 0x3c) {
        tr2.i += 2;
        var dict = parseDict(tr2);
        if (dict && dict.Root && dict.Encrypt !== undefined) withRoot = dict;
        else if (dict && dict.Root && !withRoot) withRoot = dict;
        else if (dict && dict.Size && !withSize) withSize = dict;
      }
    }
    var trailer = withRoot || withSize;
    if (!trailer) {
      for (var i2 = objs.length - 1; i2 >= 0; i2--) {
        var o = objs[i2];
        if (o.value && o.value.Type && o.value.Type.__name === 'XRef') { trailer = o.value; break; }
      }
    }
    if (trailer && !trailer.Root) {
      for (var i3 = 0; i3 < objs.length; i3++) {
        var o3 = objs[i3];
        if (o3.value && o3.value.Type && o3.value.Type.__name === 'Catalog') { trailer.Root = { __ref: o3.num, gen: o3.gen || 0 }; break; }
      }
    }
    return { objs: objs, byNum: byNum, trailer: trailer || {} };
  }
  function latin1(bytes) {
    var s = '', CH = 0x8000;
    for (var i = 0; i < bytes.length; i += CH) s += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
    return s;
  }
  function indexOfBytes(hay, needle, from) {
    outer:
    for (var i = from || 0; i <= hay.length - needle.length; i++) {
      for (var j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
      return i;
    }
    return -1;
  }

  function inflate(data) {
    var f = global.fflate;
    if (!f) return null;
    try { return f.inflateSync(data); } catch (e) { try { return f.unzlibSync ? f.unzlibSync(data) : null; } catch (e2) { return null; } }
  }

  /* expand /ObjStm containers into ordinary objects */
  function expandObjectStreams(doc, decryptStream) {
    var jobs = [];
    doc.objs.forEach(function (o) {
      var v = o.value;
      if (!v || !v.Type || v.Type.__name !== 'ObjStm' || !o.stream) return;
      jobs.push(o);
    });
    return jobs.reduce(function (chain, o) {
      return chain.then(function () {
        return Promise.resolve(decryptStream ? decryptStream(o) : o.stream).then(function (raw) {
          var data = raw;
          var filt = o.value.Filter;
          var filters = filt ? (Array.isArray(filt) ? filt : [filt]) : [];
          filters.forEach(function (f) {
            if (f && (f.__name === 'FlateDecode' || f.__name === 'Fl')) { var inf = inflate(data); if (inf) data = inf; }
          });
          var first = typeof o.value.First === 'number' ? o.value.First : 0;
          var n = typeof o.value.N === 'number' ? o.value.N : 0;
          var head = '';
          for (var k = 0; k < Math.min(first, data.length); k++) head += String.fromCharCode(data[k]);
          var nums = head.trim().split(/\s+/).map(Number);
          for (var idx = 0; idx < n; idx++) {
            var onum = nums[idx * 2], off = nums[idx * 2 + 1];
            if (!isFinite(onum) || !isFinite(off)) continue;
            if (doc.byNum[onum]) continue;
            var sub = data.subarray(first + off);
            var rr = new Reader(sub);
            var val = parseValue(rr);
            var rec = { num: onum, gen: 0, value: val, stream: null, fromObjStm: true };
            doc.objs.push(rec);
            doc.byNum[onum] = rec;
          }
        });
      });
    }, Promise.resolve());
  }

  /* ---------------- Standard security handler ---------------- */
  var PAD = new Uint8Array([
    0x28, 0xBF, 0x4E, 0x5E, 0x4E, 0x75, 0x8A, 0x41, 0x64, 0x00, 0x4E, 0x56, 0xFF, 0xFA, 0x01, 0x08,
    0x2E, 0x2E, 0x00, 0xB6, 0xD0, 0x68, 0x3E, 0x80, 0x2F, 0x0C, 0xA9, 0xFE, 0x64, 0x53, 0x69, 0x7A
  ]);
  function padPw(pw) {
    var bytes = typeof pw === 'string' ? strBytes(pw) : pw;
    var out = new Uint8Array(32);
    out.set(bytes.subarray(0, 32));
    if (bytes.length < 32) out.set(PAD.subarray(0, 32 - bytes.length), bytes.length);
    return out;
  }
  function strBytes(s) {
    var out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i) & 0xff;
    return out;
  }
  function pBytes(p) {
    var v = p | 0;
    return new Uint8Array([v & 0xff, (v >> 8) & 0xff, (v >> 16) & 0xff, (v >> 24) & 0xff]);
  }
  function nameOf(v) { return v && v.__name ? v.__name : null; }
  function numOf(v, d) { return typeof v === 'number' ? v : d; }
  function strOf(v) { return v && v.__str ? v.__str : null; }

  function fileKeyR4(pw, enc, id0) {
    var n = (numOf(enc.Length, 40) / 8) | 0;
    if (n < 5) n = 5;
    var o = strOf(enc.O) || new Uint8Array(32);
    var p = numOf(enc.P, 0);
    var parts = [padPw(pw), o.subarray(0, 32), pBytes(p), id0 || new Uint8Array(0)];
    if (numOf(enc.R, 2) >= 4 && enc.EncryptMetadata === false) parts.push(new Uint8Array([0xff, 0xff, 0xff, 0xff]));
    var key = md5(cat.apply(null, parts));
    var r = numOf(enc.R, 2);
    if (r >= 3) for (var i = 0; i < 50; i++) key = md5(key.subarray(0, n));
    return key.subarray(0, n);
  }
  function computeU(key, id0, r) {
    if (r === 2) return rc4(key, PAD);
    var x = rc4(key, md5(cat(PAD, id0)));
    for (var i = 1; i <= 19; i++) {
      var k2 = new Uint8Array(key.length);
      for (var j = 0; j < key.length; j++) k2[j] = key[j] ^ i;
      x = rc4(k2, x);
    }
    return x;
  }
  function hash2B(pw, salt, udata) {
    var K = null, lastE = null;
    return digest('SHA-256', cat(pw, salt, udata)).then(function (k) {
      K = k;
      var i = 0;
      function step() {
        if (i >= 64 && lastE !== null && lastE <= i - 32) return Promise.resolve(K);
        if (i >= 1000) return Promise.resolve(K);
        var k1 = new Uint8Array((pw.length + K.length + udata.length) * 64);
        var unit = cat(pw, K, udata), o = 0;
        for (var q = 0; q < 64; q++) { k1.set(unit, o); o += unit.length; }
        return aesCbcNoPad(K.subarray(0, 16), K.subarray(16, 32), k1).then(function (E) {
          lastE = E[E.length - 1];
          var sum = 0;
          for (var m = 0; m < 16; m++) sum += E[m];
          var mod = sum % 3;
          var alg = mod === 0 ? 'SHA-256' : mod === 1 ? 'SHA-384' : 'SHA-512';
          return digest(alg, E);
        }).then(function (nk) { K = nk; i++; return step(); });
      }
      return step();
    }).then(function (k) { return k.subarray(0, 32); });
  }

  /* ---------------- AES-256 writing (V5 / R6) ---------------- */
  function permsBlock(perm) {
    var b = new Uint8Array(16);
    b[0] = perm & 0xff; b[1] = (perm >> 8) & 0xff; b[2] = (perm >> 16) & 0xff; b[3] = (perm >> 24) & 0xff;
    b[4] = 0xff; b[5] = 0xff; b[6] = 0xff; b[7] = 0xff;
    b[8] = 0x54; b[9] = 0x61; b[10] = 0x64; b[11] = 0x62;
    b.set(rnd(4), 12);
    return b;
  }

  function walkEncrypt(node, key) {
    if (node == null) return Promise.resolve(node);
    if (Array.isArray(node)) {
      return node.reduce(function (chain, item, idx) {
        return chain.then(function () {
          return walkEncrypt(item, key).then(function (v) { node[idx] = v; });
        });
      }, Promise.resolve()).then(function () { return node; });
    }
    if (node.__str) {
      return aesEncrypt(key, node.__str).then(function (e) { return { __str: e }; });
    }
    if (typeof node === 'object' && !node.__ref && !node.__name && !node.__kw) {
      var keys = Object.keys(node);
      return keys.reduce(function (chain, k) {
        return chain.then(function () {
          return walkEncrypt(node[k], key).then(function (v) { node[k] = v; });
        });
      }, Promise.resolve()).then(function () { return node; });
    }
    return Promise.resolve(node);
  }

  function protectAes256(bytes, opts) {
    var userPw = opts.userPassword || '';
    var ownerPw = opts.ownerPassword || userPw;
    var perm = typeof opts.permissions === 'number' ? opts.permissions : -1065;
    var doc = parseObjects(bytes);
    if (!doc.objs.length) throw new Error('BADPDF');
    var id0 = rnd(16);
    var pw = strBytes(userPw), opw = strBytes(ownerPw);
    var vs = rnd(8), ks = rnd(8), ovs = rnd(8), oks = rnd(8);
    var fileKey = rnd(32);
    var zero = new Uint8Array(16);
    var empty = new Uint8Array(0);
    var encNum = doc.objs.reduce(function (a, o) { return Math.max(a, o.num); }, 0) + 1;
    // Algorithm 8 / 9: /U and /O carry their own salts; the file key is random and
    // travels in /UE and /OE, encrypted with a key derived from each password.
    return hash2B(pw, vs, empty).then(function (uh) {
      var U = new Uint8Array(48); U.set(uh); U.set(vs, 32); U.set(ks, 40);
      return hash2B(opw, ovs, U).then(function (oh) {
        var O = new Uint8Array(48); O.set(oh); O.set(ovs, 32); O.set(oks, 40);
        return hash2B(pw, ks, empty).then(function (kU) {
          return aesCbcNoPad(kU, zero, fileKey).then(function (UE) {
            return hash2B(opw, oks, U).then(function (kO) {
              return aesCbcNoPad(kO, zero, fileKey).then(function (OE) {
                return aesCbcNoPad(fileKey, zero, permsBlock(perm)).then(function (Perms) {
                  var encObj = {
                    Filter: { __name: 'Standard' },
                    V: 5, R: 6, Length: 256, P: perm,
                    O: { __str: O }, U: { __str: U },
                    OE: { __str: OE }, UE: { __str: UE }, Perms: { __str: Perms },
                    CF: { StdCF: { CFM: { __name: 'AESV3' }, AuthEvent: { __name: 'DocOpen' }, Length: 32 } },
                    StmF: { __name: 'StdCF' }, StrF: { __name: 'StdCF' }
                  };
                  var chain = Promise.resolve();
                  doc.objs.forEach(function (o) {
                    if (o.value && o.value.Type && o.value.Type.__name === 'XRef') { o.skipWrite = true; return; }
                    chain = chain.then(function () {
                      return walkEncrypt(o.value, fileKey).then(function () {
                        if (o.stream && o.stream.length) {
                          return aesEncrypt(fileKey, o.stream).then(function (e) { o.stream = e; });
                        }
                      });
                    });
                  });
                  return chain.then(function () {
                    var trailer = { Root: doc.trailer.Root, Info: doc.trailer.Info, ID: [{ __str: id0 }, { __str: id0 }], Encrypt: { __ref: encNum, gen: 0 } };
                    if (!trailer.Root) {
                      doc.objs.forEach(function (o) { if (o.value && o.value.Type && o.value.Type.__name === 'Catalog') trailer.Root = { __ref: o.num, gen: o.gen || 0 }; });
                    }
                    doc.objs.push({ num: encNum, gen: 0, value: encObj, stream: null });
                    return buildPdf(doc, { trailer: trailer, encryptNum: encNum });
                  });
                });
              });
            });
          });
        });
      });
    });
  }

  function decryptFileKey(pw, enc, id0) {
    var V = numOf(enc.V, 1), R = numOf(enc.R, 2);
    if (V >= 5) {
      var U = strOf(enc.U) || new Uint8Array(48);
      var UE = strOf(enc.UE) || new Uint8Array(32);
      var pwBytes = strBytes(pw);
      var check = R === 5
        ? digest('SHA-256', cat(pwBytes, U.subarray(32, 40)))
        : hash2B(pwBytes, U.subarray(32, 40), new Uint8Array(0));
      return check.then(function (h) {
        var ok = true;
        for (var i = 0; i < 32; i++) if (h[i] !== U[i]) { ok = false; break; }
        if (!ok) return null;
        var kSalt = U.subarray(40, 48);
        var kh = R === 5 ? digest('SHA-256', cat(pwBytes, kSalt)) : hash2B(pwBytes, kSalt, new Uint8Array(0));
        return kh.then(function (keyHash) {
          return aesCbcNoPadDecrypt(keyHash.subarray(0, 32), new Uint8Array(16), UE);
        });
      });
    }
    var key = fileKeyR4(pw, enc, id0);
    var r = numOf(enc.R, 2);
    var u = strOf(enc.U) || new Uint8Array(32);
    var mine = computeU(key, id0, r);
    var cmpLen = r === 2 ? 32 : 16;
    for (var j = 0; j < cmpLen; j++) if (mine[j] !== u[j]) return Promise.resolve(null);
    return Promise.resolve(key);
  }
  function aesCbcNoPadDecrypt(key, iv, data) {
    // WebCrypto always strips PKCS#7 padding, so append a block that decrypts to a
    // clean pad block: C_new = E(pad ^ C_last) under the same key.
    if (!data.length) return Promise.resolve(new Uint8Array(0));
    return sub().importKey('raw', key, { name: 'AES-CBC' }, false, ['encrypt', 'decrypt']).then(function (k) {
      var lastC = data.subarray(data.length - 16);
      var x = new Uint8Array(16);
      for (var i = 0; i < 16; i++) x[i] = 0x10;
      return sub().encrypt({ name: 'AES-CBC', iv: lastC }, k, x).then(function (cn) {
        var cnew = new Uint8Array(cn).subarray(0, 16);
        return sub().decrypt({ name: 'AES-CBC', iv: iv }, k, cat(data, cnew));
      }).then(function (pt) {
        return new Uint8Array(pt).subarray(0, data.length);
      });
    }).catch(function () { return new Uint8Array(0); });
  }

  function objectKey(fileKey, num, gen, aes) {
    var ext = new Uint8Array([num & 0xff, (num >> 8) & 0xff, (num >> 16) & 0xff, gen & 0xff, (gen >> 8) & 0xff]);
    var salt = aes ? new Uint8Array([0x73, 0x41, 0x6c, 0x54]) : new Uint8Array(0);
    return md5(cat(fileKey, ext, salt)).subarray(0, Math.min(16, fileKey.length));
  }

  function encInfo(enc) {
    var V = numOf(enc.V, 1), R = numOf(enc.R, 2);
    var cf = enc.CF || null;
    var stmf = nameOf(enc.StmF) || 'V2';
    var strf = nameOf(enc.StrF) || 'V2';
    function cfm(name) {
      if (!cf || !cf[name]) return null;
      return nameOf(cf[name].CFM);
    }
    var aesStream = false, aesString = false;
    if (V >= 4) {
      var sm = cfm(stmf), stm = cfm(strf);
      aesStream = sm === 'AESV2' || sm === 'AESV3';
      aesString = stm === 'AESV2' || stm === 'AESV3';
    }
    var aes256 = V >= 5;
    return { V: V, R: R, aesStream: aesStream || aes256, aesString: aesString || aes256, aes256: aes256 };
  }

  function walkDecrypt(node, key, aes) {
    if (node == null) return Promise.resolve(node);
    if (Array.isArray(node)) {
      return node.reduce(function (chain, item, idx) {
        return chain.then(function () {
          return walkDecrypt(item, key, aes).then(function (v) { node[idx] = v; });
        });
      }, Promise.resolve()).then(function () { return node; });
    }
    if (node.__str) {
      if (!aes) return Promise.resolve({ __str: rc4(key, node.__str) });
      return aesDecrypt(key, node.__str).then(function (d) { return { __str: d }; });
    }
    if (typeof node === 'object' && !node.__ref && !node.__name && !node.__kw) {
      var keys = Object.keys(node);
      return keys.reduce(function (chain, k) {
        return chain.then(function () {
          return walkDecrypt(node[k], key, aes).then(function (v) { node[k] = v; });
        });
      }, Promise.resolve()).then(function () { return node; });
    }
    return Promise.resolve(node);
  }

  function decryptDoc(doc, fileKey, info) {
    var encNum = doc.trailer && doc.trailer.Encrypt && doc.trailer.Encrypt.__ref ? doc.trailer.Encrypt.__ref : -1;
    var chain = Promise.resolve();
    doc.objs.forEach(function (o) {
      if (o.fromObjStm) return;
      if (o.num === encNum) return;
      if (o.value && o.value.Type && o.value.Type.__name === 'XRef') return;
      var key = info.aes256 ? fileKey : objectKey(fileKey, o.num, o.gen, info.aesStream || info.aesString);
      chain = chain.then(function () {
        var kStream = info.aes256 ? fileKey : objectKey(fileKey, o.num, o.gen, info.aesStream);
        var kStr = info.aes256 ? fileKey : objectKey(fileKey, o.num, o.gen, info.aesString);
        return walkDecrypt(o.value, kStr, info.aesString).then(function () {
          if (o.stream) {
            if (info.aesStream) return aesDecrypt(kStream, o.stream).then(function (d) { o.stream = d; });
            o.stream = rc4(kStream, o.stream);
          }
        });
      });
    });
    return chain;
  }

  /* ---------------- writer ---------------- */
  function serialize(node, out) {
    if (node === null || node === undefined) { out.push('null'); return; }
    if (node === true) { out.push('true'); return; }
    if (node === false) { out.push('false'); return; }
    if (typeof node === 'number') { out.push(String(node)); return; }
    if (typeof node === 'string') { out.push('/' + node.replace(/[^\x21-\x7e]|[#\/()<>\[\]{}\s%]/g, function (c) { return '#' + ('0' + c.charCodeAt(0).toString(16)).slice(-2); })); return; }
    if (node.__ref) { out.push(node.__ref + ' ' + (node.gen || 0) + ' R'); return; }
    if (node.__name) { out.push('/' + node.__name.replace(/[^\x21-\x7e]|[#\/()<>\[\]{}\s%]/g, function (c) { return '#' + ('0' + c.charCodeAt(0).toString(16)).slice(-2); })); return; }
    if (node.__str) {
      out.push('<');
      var s = node.__str;
      for (var i = 0; i < s.length; i++) out.push((s[i] < 16 ? '0' : '') + s[i].toString(16));
      out.push('>');
      return;
    }
    if (Array.isArray(node)) {
      out.push('[');
      for (var j = 0; j < node.length; j++) { if (j) out.push(' '); serialize(node[j], out); }
      out.push(']');
      return;
    }
    if (node.__kw) { out.push(node.__kw); return; }
    out.push('<<');
    Object.keys(node).forEach(function (k) {
      if (node[k] === undefined) return;
      // Names must be escaped: this file carries keys like "Text - LOGO (Right-Bottom)".
      out.push('/' + k.replace(/[^\x21-\x7e]|[#\/()<>\[\]{}\s%]/g, function (c) { return '#' + ('0' + c.charCodeAt(0).toString(16)).slice(-2); }) + ' ');
      serialize(node[k], out);
      out.push('\n');
    });
    out.push('>>');
  }

  function buildPdf(doc, opts) {
    opts = opts || {};
    var chunks = [], total = 0;
    function push(s) {
      var bytes = typeof s === 'string' ? strBytes(s) : s;
      chunks.push(bytes); total += bytes.length;
    }
    push('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n');
    var offsets = {};
    var maxNum = 0;
    doc.objs.forEach(function (o) { if (o.num > maxNum) maxNum = o.num; });
    if (opts.encryptNum && opts.encryptNum > maxNum) maxNum = opts.encryptNum;
    doc.objs.forEach(function (o) {
      if (o.skipWrite) return;
      offsets[o.num] = total;
      push(o.num + ' ' + (o.gen || 0) + ' obj\n');
      if (o.stream) {
        var dict = o.value;
        dict.Length = o.stream.length;
        serialize(dict, { push: function (x) { push(x); } });
        push('\nstream\n');
        push(o.stream);
        push('\nendstream');
      } else {
        serialize(o.value, { push: function (x) { push(x); } });
      }
      push('\nendobj\n');
    });
    var xrefAt = total;
    var lines = ['xref\n0 ' + (maxNum + 1) + '\n', '0000000000 65535 f \n'];
    for (var n = 1; n <= maxNum; n++) {
      if (offsets[n] != null) {
        var off = String(offsets[n]);
        while (off.length < 10) off = '0' + off;
        lines.push(off + ' 00000 n \n');
      } else lines.push('0000000000 65535 f \n');
    }
    lines.forEach(function (l) { push(l); });
    var trailer = {};
    Object.keys(opts.trailer || {}).forEach(function (k) { trailer[k] = opts.trailer[k]; });
    trailer.Size = maxNum + 1;
    var tOut = [];
    serialize(trailer, tOut);
    push('trailer\n' + tOut.join(''));
    push('\nstartxref\n' + xrefAt + '\n%%EOF\n');
    var out = new Uint8Array(total), o2 = 0;
    chunks.forEach(function (c) { out.set(c, o2); o2 += c.length; });
    return out;
  }

  /* ---------------- protect ---------------- */
  function protect(bytes, opts) {
    opts = opts || {};
    if (opts.aes256) return protectAes256(bytes, opts);
    var userPw = opts.userPassword || '';
    var ownerPw = opts.ownerPassword || userPw;
    var perm = typeof opts.permissions === 'number' ? opts.permissions : -1;
    var doc = parseObjects(bytes);
    if (!doc.objs.length) throw new Error('BADPDF');
    var id0 = rnd(16);
    var R = 3, V = 2, n = 16;
    var key = md5(cat(padPw(userPw), new Uint8Array(0))); // placeholder, replaced below
    // Algorithm 3: /O from the owner password
    var oKey = md5(padPw(ownerPw));
    for (var i = 0; i < 50; i++) oKey = md5(oKey);
    var O = rc4(oKey.subarray(0, n), padPw(userPw));
    for (var j = 1; j <= 19; j++) {
      var kk = new Uint8Array(n);
      for (var q = 0; q < n; q++) kk[q] = oKey[q] ^ j;
      O = rc4(kk, O);
    }
    // Algorithm 2: file key
    var fk = md5(cat(padPw(userPw), O.subarray(0, 32), pBytes(perm), id0));
    for (var m = 0; m < 50; m++) fk = md5(fk.subarray(0, n));
    fk = fk.subarray(0, n);
    // Algorithm 5: /U
    var U = computeU(fk, id0, R);
    var Ufull = new Uint8Array(32);
    Ufull.set(U.subarray(0, 16));
    Ufull.set(rnd(16), 16);

    var encObj = {
      Filter: { __name: 'Standard' },
      V: V, R: R, Length: n * 8,
      P: perm,
      O: { __str: O.subarray(0, 32) },
      U: { __str: Ufull }
    };
    var encNum = doc.objs.reduce(function (a, o) { return Math.max(a, o.num); }, 0) + 1;

    // encrypt strings and streams
    var chain = Promise.resolve();
    doc.objs.forEach(function (o) {
      if (o.value && o.value.Type && o.value.Type.__name === 'XRef') { o.skipWrite = true; return; }
      if (o.value && o.value.Type && o.value.Type.__name === 'ObjStm') { /* expanded already, drop container */ }
      var k = objectKey(fk, o.num, o.gen, false);
      chain = chain.then(function () {
        return walkDecrypt(o.value, k, false).then(function () {
          if (o.stream) o.stream = rc4(k, o.stream);
        });
      });
    });
    return chain.then(function () {
      var trailer = { Root: doc.trailer.Root, Info: doc.trailer.Info, ID: [{ __str: id0 }, { __str: id0 }], Encrypt: { __ref: encNum, gen: 0 } };
      if (!trailer.Root) {
        // find a catalog
        doc.objs.forEach(function (o) { if (o.value && o.value.Type && o.value.Type.__name === 'Catalog') trailer.Root = { __ref: o.num, gen: o.gen || 0 }; });
      }
      doc.objs.push({ num: encNum, gen: 0, value: encObj, stream: null });
      return buildPdf(doc, { trailer: trailer, encryptNum: encNum });
    });
  }

  /* ---------------- unlock ---------------- */
  function unlock(bytes, password) {
    var doc = parseObjects(bytes);
    var encRef = doc.trailer && doc.trailer.Encrypt;
    if (!encRef) return Promise.resolve({ bytes: bytes, wasEncrypted: false });
    var encRec = encRef.__ref != null ? doc.byNum[encRef.__ref] : null;
    var enc = encRec ? encRec.value : (encRef && encRef.__dict) || null;
    if (!enc) return Promise.reject(new Error('BADPDF'));
    var ids = doc.trailer.ID;
    var id0 = ids && ids[0] && ids[0].__str ? ids[0].__str : new Uint8Array(0);
    var info = encInfo(enc);
    return decryptFileKey(password || '', enc, id0).then(function (key) {
      if (!key) { var e = new Error('WRONGPW'); e.code = 'WRONGPW'; throw e; }
      return expandObjectStreams(doc, function (o) {
        var kStream = info.aes256 ? key : objectKey(key, o.num, o.gen, info.aesStream);
        if (!o.stream) return null;
        if (info.aesStream) return aesDecrypt(kStream, o.stream);
        return rc4(kStream, o.stream);
      }).then(function () { return decryptDoc(doc, key, info); });
    }).then(function () {
      var keep = doc.objs.filter(function (o) { return !(o.value && o.value.Type && o.value.Type.__name === 'XRef'); });
      doc.objs = keep;
      var trailer = { Root: doc.trailer.Root, Info: doc.trailer.Info };
      if (!trailer.Root) doc.objs.forEach(function (o) { if (o.value && o.value.Type && o.value.Type.__name === 'Catalog') trailer.Root = { __ref: o.num, gen: o.gen || 0 }; });
      if (doc.trailer.ID) trailer.ID = doc.trailer.ID;
      return { bytes: buildPdf(doc, { trailer: trailer }), wasEncrypted: true, revision: info.R, aes: info.aesStream };
    });
  }

  function isEncrypted(bytes) {
    try {
      var doc = parseObjects(bytes);
      return !!(doc.trailer && doc.trailer.Encrypt);
    } catch (e) { return false; }
  }

  var API = { protect: protect, unlock: unlock, isEncrypted: isEncrypted, _parse: parseObjects, _md5: md5, _rc4: rc4, _hash2B: hash2B };
  global.PDFCrypt = API;
  if (typeof module !== 'undefined' && module.exports) module.exports = API;
})(typeof window !== 'undefined' ? window : globalThis);
