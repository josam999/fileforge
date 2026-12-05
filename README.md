# FileForge | محول الملفات داخل المتصفح

Browser-only file converter. No server, no install, no upload: every file stays on your device.
محول ملفات يعمل بالكامل داخل المتصفح. بدون خادم وبدون رفع، والملفات لا تغادر جهازك.

Live: https://josam999.github.io/fileforge/

## Conversions / التحويلات

| From | To |
|---|---|
| PDF | TXT, Word (.docx), PNG, JPG (one image per page, zipped), OCR to TXT or Word |
| Word (.docx) | PDF, TXT, HTML |
| Excel (.xlsx, .xls) | CSV, JSON (one CSV per sheet, zipped) |
| PNG / JPG / WEBP / BMP / SVG | PNG, JPG, WEBP, BMP, SVG, with quality and size controls (same format = compress) |
| PNG / JPG / WEBP / BMP | OCR to TXT or Word (Arabic + English) |
| TXT / Markdown / HTML / JSON / CSV | any of the other four text formats |

No video and no audio.

## Known limits (stated plainly in the UI too)

- Arabic PDF text: plain Arabic comes out in the right order with connected letters. Lines mixing Arabic with English, digits and punctuation can still be wrong. Layout, tables and images are not kept in PDF to Word/TXT.
- Scanned PDFs have no text layer. They are detected before conversion and refused with a clear message plus an OCR button, never turned into an empty document.
- OCR (tesseract.js, Arabic + English): roughly 2-10 seconds per page on a phone, so a 277-page book takes a long time. It runs page by page with a progress bar, a cancel button and no memory growth (measured: 2-9 MB heap over 19 pages of a 277-page file). Arabic OCR is imperfect: body text is usable, but headings, names and Arabic-Indic numbers can come out wrong, so the text needs a human check. The engine (about 13 MB of WASM and language data) is downloaded only the first time someone uses OCR.
- Word to PDF: pages are rendered as images, so the text in the PDF is not selectable. Arabic renders correctly because the browser draws it.
- Raster to SVG embeds the bitmap in an SVG. It does not trace vectors.
- Large files can be slow on a weak phone. Everything loads lazily, so only the library for the chosen conversion is downloaded.


## Bad files and errors

Damaged or wrongly named files are refused with a plain Arabic and English message instead of a raw library error: invalid PDF, invalid Word document, invalid Excel workbook, password-protected PDF, empty (0-byte) file, empty text. Scanned PDFs offer OCR instead of producing an empty document. A low-confidence OCR result is flagged in the result row so it is not taken as correct text.

## Run locally

```
python3 -m http.server 8000
```

Open http://localhost:8000. There is no build step.

## Tests

`tests/samples` holds the real files used to verify each conversion (an Arabic PDF from Chrome, an Arabic PDF from LibreOffice, an Arabic Word file, Excel files with Arabic, images, text files). `tests/harness.html` plus `tests/run.js` (needs `puppeteer-core` and Chrome) run every conversion in a real browser. See `tests/RESULTS.md`.

## Third-party code (vendor/)

pdf.js 3.11.174 (Apache-2.0; the worker has a small patch so the Arabic lam-alef ligature is not reversed), mammoth 1.x (BSD-2), SheetJS community edition 0.18.5 (Apache-2.0), fflate (MIT), marked (MIT), tesseract.js 6.0.1 and tesseract.js-core 6.1.2 (Apache-2.0), Tesseract language data `ara` and `eng` from tessdata_fast (Apache-2.0). Font: Tajawal (OFL).

MIT licensed.
