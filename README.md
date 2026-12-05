# FileForge | محول الملفات داخل المتصفح

Browser-only file converter. No server, no install, no upload: every file stays on your device.
محول ملفات يعمل بالكامل داخل المتصفح. بدون خادم وبدون رفع، والملفات لا تغادر جهازك.

Live: https://josam999.github.io/fileforge/

## Conversions / التحويلات

| From | To |
|---|---|
| PDF | TXT, Word (.docx), PNG, JPG (one image per page, zipped) |
| Word (.docx) | PDF, TXT, HTML |
| Excel (.xlsx, .xls) | CSV, JSON (one CSV per sheet, zipped) |
| PNG / JPG / WEBP / BMP / SVG | PNG, JPG, WEBP, BMP, SVG, with quality and size controls (same format = compress) |
| TXT / Markdown / HTML / JSON / CSV | any of the other four text formats |

No video and no audio.

## Known limits (stated plainly in the UI too)

- Arabic PDF text: plain Arabic comes out in the right order with connected letters. Lines mixing Arabic with English, digits and punctuation can still be wrong. Layout, tables and images are not kept in PDF to Word/TXT. Scanned PDFs have no text and fail.
- Word to PDF: pages are rendered as images, so the text in the PDF is not selectable. Arabic renders correctly because the browser draws it.
- Raster to SVG embeds the bitmap in an SVG. It does not trace vectors.
- Large files can be slow on a weak phone. Everything loads lazily, so only the library for the chosen conversion is downloaded.

## Run locally

```
python3 -m http.server 8000
```

Open http://localhost:8000. There is no build step.

## Tests

`tests/samples` holds the real files used to verify each conversion (an Arabic PDF from Chrome, an Arabic PDF from LibreOffice, an Arabic Word file, Excel files with Arabic, images, text files). `tests/harness.html` plus `tests/run.js` (needs `puppeteer-core` and Chrome) run every conversion in a real browser. See `tests/RESULTS.md`.

## Third-party code (vendor/)

pdf.js 3.11.174 (Apache-2.0; the worker has a small patch so the Arabic lam-alef ligature is not reversed), mammoth 1.x (BSD-2), SheetJS community edition 0.18.5 (Apache-2.0), fflate (MIT), marked (MIT). Font: Tajawal (OFL).

MIT licensed.
