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

/* A baseline multi-page TIFF: uncompressed RGB, 3 pages. No library needed. */
function makeTiff(pages = 3, w = 400, h = 520) {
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
    entry(256, 3, 1, w);            // ImageWidth
    entry(257, 3, 1, h);            // ImageLength
    entry(258, 3, 3, bpsBase + p * 6); // BitsPerSample -> out of line
    entry(259, 3, 1, 1);            // Compression: none
    entry(262, 3, 1, 2);            // Photometric: RGB
    entry(273, 4, 1, data);         // StripOffsets
    entry(277, 3, 1, 3);            // SamplesPerPixel
    entry(278, 4, 1, h);            // RowsPerStrip
    entry(279, 4, 1, pageBytes);    // StripByteCounts
    entry(284, 3, 1, 1);            // PlanarConfiguration
    buf.writeUInt32LE(p === pages - 1 ? 0 : ifd + ifdLen, o);

    buf.writeUInt16LE(8, bpsBase + p * 6);
    buf.writeUInt16LE(8, bpsBase + p * 6 + 2);
    buf.writeUInt16LE(8, bpsBase + p * 6 + 4);

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = data + (y * w + x) * 3;
        const edge = x < 6 || y < 6 || x >= w - 6 || y >= h - 6;
        const band = Math.floor(y / 40) % 2 === 0;
        buf[i] = edge ? 20 : (band ? 240 : 210);
        buf[i + 1] = edge ? 20 : 236;
        buf[i + 2] = edge ? 30 : 220;
      }
    }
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
  const tiff = makeTiff();
  fs.writeFileSync(path.join(DIR, 'multi.tiff'), tiff);
  fx['multi.tiff'] = tiff.toString('base64');

  const generated = await page.evaluate(() => window.__makeFixtures());
  for (const k of Object.keys(generated)) {
    const buf = Buffer.from(generated[k], 'base64');
    fs.writeFileSync(path.join(DIR, k), buf);
    fx[k] = generated[k];
  }
  return { fx, dir: DIR };
}

module.exports = { build, makeTiff, DIR, COMMITTED };
