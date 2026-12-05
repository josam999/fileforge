/* FileForge image tools: crop, rotate, resize, compress. Everything in canvas, nothing uploaded. */
(function (global) {
  'use strict';

  function loadImage(file) {
    return new Promise(function (res, rej) {
      var url = URL.createObjectURL(file);
      var img = new Image();
      img.onload = function () { res({ img: img, url: url, w: img.naturalWidth, h: img.naturalHeight }); };
      img.onerror = function () { URL.revokeObjectURL(url); rej(new Error('IMAGE_INVALID')); };
      img.src = url;
    });
  }

  function canvas(w, h) {
    var c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    return c;
  }

  function hasAlpha(ctx, w, h) {
    try {
      var d = ctx.getImageData(0, 0, w, h).data;
      for (var i = 3; i < d.length; i += 4 * 97) if (d[i] < 255) return true;
    } catch (e) { return true; }
    return false;
  }

  /* rotate by exactly 90/180/270: pixel-exact, no interpolation */
  function rotate90(src, quarter) {
    var q = ((quarter % 4) + 4) % 4;
    if (!q) return src;
    var swap = q === 1 || q === 3;
    var c = canvas(swap ? src.height : src.width, swap ? src.width : src.height);
    var x = c.getContext('2d');
    x.translate(c.width / 2, c.height / 2);
    x.rotate(q * Math.PI / 2);
    x.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }

  /* free angle: one bilinear pass, bounding box grows to fit */
  function rotateFree(src, deg) {
    var a = (deg % 360) * Math.PI / 180;
    if (!deg) return src;
    var cos = Math.abs(Math.cos(a)), sin = Math.abs(Math.sin(a));
    var w = Math.round(src.width * cos + src.height * sin);
    var h = Math.round(src.width * sin + src.height * cos);
    var c = canvas(w, h);
    var x = c.getContext('2d');
    x.translate(w / 2, h / 2);
    x.rotate(a);
    x.imageSmoothingQuality = 'high';
    x.drawImage(src, -src.width / 2, -src.height / 2);
    return c;
  }

  /* stepwise halving keeps big reductions from aliasing */
  function downscale(src, w, h) {
    var cur = src;
    while (cur.width / 2 >= w && cur.height / 2 >= h && cur.width > 2 && cur.height > 2) {
      var c = canvas(Math.max(1, Math.round(cur.width / 2)), Math.max(1, Math.round(cur.height / 2)));
      var x = c.getContext('2d');
      x.imageSmoothingEnabled = true;
      x.imageSmoothingQuality = 'high';
      x.drawImage(cur, 0, 0, c.width, c.height);
      cur = c;
    }
    if (cur.width === w && cur.height === h) return cur;
    var out = canvas(w, h);
    var o = out.getContext('2d');
    o.imageSmoothingEnabled = true;
    o.imageSmoothingQuality = 'high';
    o.drawImage(cur, 0, 0, w, h);
    return out;
  }

  function rotateDims(w, h, rot90, angle) {
    var q = ((rot90 % 4) + 4) % 4;
    var a = (angle || 0) % 360;
    if (q === 1 || q === 3) { var t = w; w = h; h = t; }
    if (!a) return { w: Math.round(w), h: Math.round(h) };
    var r = a * Math.PI / 180;
    var cos = Math.abs(Math.cos(r)), sin = Math.abs(Math.sin(r));
    return { w: Math.round(w * cos + h * sin), h: Math.round(w * sin + h * cos) };
  }

  function mime(fmt) { return fmt === 'jpg' ? 'image/jpeg' : fmt === 'webp' ? 'image/webp' : 'image/png'; }

  function render(o) {
    o = o || {};
    var img = o.img;
    var crop = o.crop || { x: 0, y: 0, w: img.naturalWidth, h: img.naturalHeight };
    var cw = Math.max(1, Math.min(Math.round(crop.w), img.naturalWidth - Math.round(crop.x)));
    var ch = Math.max(1, Math.min(Math.round(crop.h), img.naturalHeight - Math.round(crop.y)));
    var cx = Math.max(0, Math.min(Math.round(crop.x), img.naturalWidth - 1));
    var cy = Math.max(0, Math.min(Math.round(crop.y), img.naturalHeight - 1));

    var base = canvas(cw, ch);
    var bx = base.getContext('2d');
    bx.drawImage(img, cx, cy, cw, ch, 0, 0, cw, ch);

    var rotated = rotate90(base, o.rot90 || 0);
    if (o.angle) rotated = rotateFree(rotated, o.angle);

    var target = o.resize || null;
    var out = rotated;
    if (target && target.w && target.h && (target.w !== rotated.width || target.h !== rotated.height)) {
      out = downscale(rotated, Math.max(1, Math.round(target.w)), Math.max(1, Math.round(target.h)));
    }

    var fmt = o.format || 'png';
    var final = out;
    if (fmt !== 'png') {
      final = canvas(out.width, out.height);
      var fx = final.getContext('2d');
      fx.fillStyle = '#ffffff';
      fx.fillRect(0, 0, final.width, final.height);
      fx.drawImage(out, 0, 0);
    }
    var q = typeof o.quality === 'number' ? o.quality : 0.9;
    return new Promise(function (res) {
      final.toBlob(function (b) {
        res({ blob: b, w: final.width, h: final.height, format: fmt });
      }, mime(fmt), q);
    });
  }

  global.FFIMG = { load: loadImage, render: render, rotateDims: rotateDims, mime: mime };
})(window);
