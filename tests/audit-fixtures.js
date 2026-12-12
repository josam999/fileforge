/* Fixtures for the audit.
   Everything bulky is built at run time into a temp folder (or in the page) so the repo
   does not carry megabytes of test data into a published folder. What stays committed is
   only what cannot be generated here: a real .pptx, .odt and .rtf written by other
   software. Sizes of those three are printed by the run. */
const fs = require('fs');
const path = require('path');
const os = require('os');

const DIR = path.join(os.tmpdir(), 'fileforge-audit-fixtures');

/* Committed: written by PowerPoint / LibreOffice, not reproducible here. */
const COMMITTED = [
  'ar-chrome.pdf', 'ar-word.pdf', 'en-chrome.pdf', 'ar.docx', 'en.docx',
  'multi.xlsx', 'multi.xls', 'single.xlsx', 'photo.png', 'photo.jpg', 'photo.webp',
  'photo.bmp', 'icon.svg', 'transparent.png', 'sample.txt', 'sample.md', 'sample.html',
  'sample.json', 'sample.csv', 'protected.pdf', 'rot90.pdf', 'form.pdf', 'ar-img.pdf',
  'bookmarks.pdf', 'flate-pred.pdf', 'synth-a85-flate.pdf', 'synth-icc-jpeg.pdf',
  'flate-img.pdf', 'deck.pptx', 'sample.odt', 'sample.rtf'
];

/* A baseline multi-page TIFF: uncompressed RGB, one image per page. The pixels come from
   the page's canvas, which draws real text on them, so the OCR case can prove it reads a
   multi-page TIFF rather than proving the site refuses an empty one. */
function makeTiff(images, w, h) {
  const pages = images.length;
  const ifdTags = 10;
  const ifdLen = 2 + ifdTags * 12 + 4;
  const ifdBase = 8;
  const dataBase = ifdBase + pages * ifdLen;
  const pageBytes = w * h * 3;
  const bpsBase = dataBase + pages * pageBytes;
  const buf = Buffer.alloc(bpsBase + pages * 6);

  buf.write('II', 0, 'latin1');
  buf.writeUInt16LE(42, 2);
  buf.writeUInt32LE(ifdBase, 4);

  for (let p = 0; p < pages; p++) {
    const ifd = ifdBase + p * ifdLen;
    const data = dataBase + p * pageBytes;
    buf.writeUInt16LE(ifdTags, ifd);
    let o = ifd + 2;
    const entry = (tag, type, count, value) => {
      buf.writeUInt16LE(tag, o);
      buf.writeUInt16LE(type, o + 2);
      buf.writeUInt32LE(count, o + 4);
      if (type === 3 && count === 1) buf.writeUInt16LE(value, o + 8);
      else buf.writeUInt32LE(value, o + 8);
      o += 12;
    };
    entry(256, 3, 1, w);
    entry(257, 3, 1, h);
    entry(258, 3, 3, bpsBase + p * 6);
    entry(259, 3, 1, 1);
    entry(262, 3, 1, 2);
    entry(273, 4, 1, data);
    entry(277, 3, 1, 3);
    entry(278, 4, 1, h);
    entry(279, 4, 1, pageBytes);
    entry(284, 3, 1, 1);
    buf.writeUInt32LE(p === pages - 1 ? 0 : ifd + ifdLen, o);

    buf.writeUInt16LE(8, bpsBase + p * 6);
    buf.writeUInt16LE(8, bpsBase + p * 6 + 2);
    buf.writeUInt16LE(8, bpsBase + p * 6 + 4);

    images[p].copy(buf, data, 0, pageBytes);
  }
  return buf;
}

/* The page builds the PDFs and the rendered Arabic line, because it already has pdf-lib,
   a canvas and the site's own font. */
async function build(page) {
  fs.mkdirSync(DIR, { recursive: true });
  const fx = {};
  for (const n of COMMITTED) {
    const f = path.join(__dirname, 'samples', n);
    if (!fs.existsSync(f)) throw new Error('missing committed fixture: ' + n);
    fx[n] = fs.readFileSync(f).toString('base64');
  }
  const generated = await page.evaluate(() => window.__makeFixtures());
  if (!generated.__tiffPages || !generated.__tiffPages.length) throw new Error('the page did not render the TIFF pages');
  const tiff = makeTiff(generated.__tiffPages.map(x => Buffer.from(x, 'base64')), generated.__tiffW, generated.__tiffH);
  delete generated.__tiffPages; delete generated.__tiffW; delete generated.__tiffH;
  fs.writeFileSync(path.join(DIR, 'multi.tiff'), tiff);
  fx['multi.tiff'] = tiff.toString('base64');
  for (const k of Object.keys(generated)) {
    const buf = Buffer.from(generated[k], 'base64');
    fs.writeFileSync(path.join(DIR, k), buf);
    fx[k] = generated[k];
  }
  return { fx, dir: DIR };
}

module.exports = { build, makeTiff, DIR, COMMITTED };
