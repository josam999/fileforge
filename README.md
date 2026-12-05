# FileForge | محول الملفات داخل المتصفح

Browser-only file converter. No server, no install, no upload: every file stays on your device.
محول ملفات يعمل بالكامل داخل المتصفح. بدون خادم وبدون رفع، والملفات لا تغادر جهازك.

Live: https://josam999.github.io/fileforge/

## Conversions / التحويلات

| From | To |
|---|---|
| PDF | TXT, Word (.docx), Excel (.xlsx, tables only), PNG, JPG (one image per page, zipped), OCR to TXT or Word |
| Word (.docx) | PDF, TXT, HTML, Markdown |
| Excel (.xlsx/.xls) and CSV | PDF (table, header repeated on every page), CSV, JSON |
| Excel (.xlsx, .xls) | CSV, JSON (one CSV per sheet, zipped) |
| PNG / JPG / WEBP / BMP / SVG | PNG, JPG, WEBP, BMP, SVG, with quality and size controls (same format = compress) |
| PNG / JPG / WEBP / BMP | OCR to TXT or Word (Arabic + English) |
| TXT / Markdown / HTML / JSON / CSV | any of the other four text formats |

No video and no audio.

## PDF tools / أدوات PDF

Five tools that work on PDFs directly, in a separate section of the page:

| Tool | What it does |
|---|---|
| صور إلى PDF / Images to PDF | Pick several images, see the order they will appear, reorder or remove them, choose image quality, get one PDF. One image per page. |
| دمج PDF / Merge | Add several PDFs, put them in the order you want, get one file. Text from normal PDFs stays selectable. |
| تقسيم PDF / Split | Type page ranges (1-3,5,8) or take one file per page. More than one output arrives as a ZIP. |
| ضغط PDF / Compress | Redraws the pages as images at a chosen quality (30-90). Always shows the size before and after. |
| ترتيب الصفحات / Organize pages | See every page as a thumbnail, delete it, rotate it 90 degrees either way, or drag it to a new position, then download the new PDF. Thumbnails are drawn only as they scroll into view. |

Compress measured on real files: the user's scanned PDF went from 495.4 KB to 236.8 KB (52% smaller); a small 2-page Arabic text PDF went from 26.0 KB to 41.0 KB (58% bigger). It wins on scans and loses on small text PDFs, and the page says so instead of promising a reduction.

Encrypted PDFs (the user's own book is one: RC4, copy disabled) are decrypted by the browser's PDF renderer and redrawn page by page, because the PDF writer library copies encrypted bytes without decrypting them and would produce blank pages. Those pages arrive as images, so their text is not selectable; the result row says so.

## Known limits (stated plainly in the UI too)

- Arabic PDF text: plain Arabic comes out in the right order with connected letters. Lines mixing Arabic with English, digits and punctuation can still be wrong. PDF to Word keeps structure, not looks: lines of a paragraph are joined, headings (by font size and bold) become Word headings, bullet and numbered lists become real lists, RTL paragraphs stay right-aligned and LTR ones left-aligned, and two-column pages are read column by column. Tables are rebuilt only when the columns are clearly spaced. Images, exact fonts, colors and page layout are not kept; heading and paragraph detection is a heuristic and can be wrong on unusual layouts. TXT output has no structure.
- PDF to Excel: finds tables with clearly spaced columns (3+ rows), one sheet per table named `Page N - Table M`, header row kept as row 1, plain numbers stored as numbers (Arabic-Indic digits, thousands commas and percentages understood; values with leading zeros stay text), dates only when clearly dates (yyyy-mm-dd, or d/m/yyyy when the column shows which part is the day; ambiguous ones stay text). Arabic tables get a right-to-left sheet so the first column is on the right as in the PDF. Pages with no table are listed in the result and never produce an empty sheet; a PDF with no table at all is refused. Limits: merged cells are not merged (the text lands in the first cell), tables with tight columns or no spacing are missed, borderless layouts are guessed from spacing only, scanned PDFs need OCR first and are refused.
- Scanned PDFs have no text layer. They are detected before conversion and refused with a clear message plus an OCR button, never turned into an empty document.
- OCR (tesseract.js, Arabic + English): roughly 2-10 seconds per page on a phone, so a 277-page book takes a long time. It runs page by page with a progress bar, a cancel button and no memory growth (measured: 2-9 MB heap over 19 pages of a 277-page file). Arabic OCR is imperfect: body text is usable, but headings, names and Arabic-Indic numbers can come out wrong, so the text needs a human check. Table cells are the weakest part: in tests at 200 dpi the rows were dropped or the header came out garbled, so treat OCR of a table as a starting point, not a copy of the numbers. The engine (about 13 MB of WASM and language data) is downloaded only the first time someone uses OCR.
- Word to PDF: pages are rendered as images, so the text in the PDF is not selectable. Arabic renders correctly because the browser draws it. Tables keep the column widths stored in the file and a right-to-left Word table stays right-to-left and sits at the right margin.
- Raster to SVG embeds the bitmap in an SVG. It does not trace vectors.
- Compress always redraws pages as images: text stops being selectable, and small text PDFs get bigger. Merge and split of an encrypted PDF also turn its pages into images.
- A 277-page book takes minutes to merge or compress on a phone, because every page is rendered one at a time.
- Large files can be slow on a weak phone. Everything loads lazily, so only the library for the chosen conversion is downloaded.


## Bad files and errors

Damaged or wrongly named files are refused with a plain Arabic and English message instead of a raw library error: invalid PDF, invalid Word document, invalid Excel workbook, password-protected PDF, empty (0-byte) file, empty text. Scanned PDFs offer OCR instead of producing an empty document. A low-confidence OCR result is flagged in the result row so it is not taken as correct text.

## Works offline / يعمل بدون إنترنت

FileForge is a PWA. After the first visit the app shell and the conversion libraries are cached, so it opens and converts with no network, and it can be added to the home screen (Android Chrome offers install; iOS uses Share -> Add to Home Screen).

- HTML, our own JS and CSS are network-first, so a new deploy reaches you on the next online visit. Vendor libraries and icons are cache-first and version-pinned.
- The cache is versioned in `sw.js` (`VERSION`). Activating a new version deletes every older cache, so an old build cannot be served.
- The six Tajawal font files are cached with the shell, so the Arabic typeface is the same offline. The OCR engine and its language data (about 13 MB) are cached on the first OCR use rather than at install, so OCR works offline only after it has been used once online; every other conversion works offline from the first visit.
- The worker only handles same-origin GETs without a query string. Your files never leave the browser, so there is nothing of yours in the cache.
- OCR is not precached (13 MB of engine and language data): it needs one online use before it works offline.

## Run locally

```
python3 -m http.server 8000
```

Open http://localhost:8000. There is no build step.

## Tests

`tests/samples` holds the real files used to verify each conversion (an Arabic PDF from Chrome, an Arabic PDF from LibreOffice, an Arabic Word file, Excel files with Arabic, images, text files). `tests/harness.html` plus `tests/run.js` (needs `puppeteer-core` and Chrome) run every conversion in a real browser. See `tests/RESULTS.md`.

## Third-party code (vendor/)

pdf-lib (MIT), pdf.js 3.11.174 (Apache-2.0; the worker has a small patch so the Arabic lam-alef ligature is not reversed), mammoth 1.x (BSD-2), SheetJS community edition 0.18.5 (Apache-2.0), fflate (MIT), marked (MIT), tesseract.js 6.0.1 and tesseract.js-core 6.1.2 (Apache-2.0), Tesseract language data `ara` and `eng` from tessdata_fast (Apache-2.0). Font: Tajawal (OFL).

MIT licensed.


## Excel / CSV to PDF

Every sheet becomes a clean table: header row repeated on each page, columns sized to the content, long text wrapped, A4 portrait or landscape (and a smaller font down to 6 pt) chosen so nothing is cut off. Arabic tables (detected from the text) are laid out right-to-left with the first column on the right. Dates and numbers print as formatted in the file. The pages are images (same as Word to PDF), so text in the PDF cannot be selected. Cell colors, fonts, merged cells and charts are not carried over. Over 400 pages is refused, and a table too wide for any page size is refused with a message.


## Word to Markdown

Headings, bold, italic, bold-italic, lists (nested, bullet and numbered), links and tables become Markdown. Special characters in the text are escaped so they are not read as Markdown. Arabic text is kept as is, including Arabic bold and italic (Word marks those as complex-script formatting, which is handled). Markdown has no text direction, so right-to-left paragraphs are not marked: the text is in logical order and a Markdown viewer shows it RTL by itself when the text is Arabic. Tables keep the cell order of the file (a right-to-left Word table has its first cell on the right in Word and first in the Markdown row). Not carried over: images (replaced by a visible `image omitted` marker and counted in the result note), colors, fonts, underline, footnotes layout, merged cells (the text stays in the first cell), tables inside tables, and text boxes.


## HTML to PDF

An uploaded .html file is rendered by the browser itself (nothing is uploaded) and cut into A4 pages. The file's own CSS is used (colors, backgrounds, tables, lists, borders, flex and grid as the browser supports them). Pages break between paragraphs, rows and list items, and a heading stays with the paragraph after it. Content wider than the page is scaled down to fit. Arabic is right-to-left (taken from `dir`, or detected from the text when the file has none) and each paragraph gets its own direction. Scripts are never run and are reported. The pages are images, so the text is not selectable.

What does not carry over: external images, stylesheets and web fonts (the file is not allowed to fetch other sites, so they are counted in the result note and an image shows as its alt text in brackets), anything the page builds with JavaScript, print-only CSS (`@media print` is ignored), `page-break-*` rules, fixed or sticky positioning, viewport units, and forms. Fonts are the system fonts of the device.
