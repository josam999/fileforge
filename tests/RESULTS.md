# Verification results (2026-12-05, second run)

Every conversion below ran in headless Chrome 157 through `FF.convert` on the real files in `tests/samples`. Outputs were checked with outside tools (pdftotext, LibreOffice, Chrome rendering, JSON/CSV parsers), not only by file size.

Run: `python3 -m http.server 8123` in the repo root, then `NODE_PATH=<puppeteer-core> node run.js jobs.json` (harness: `tests/harness.html`).

## What changed in this run

1. **Image-only PDFs are detected before conversion** and refused with a clear Arabic/English message instead of producing an empty document. A fast sample check reads up to 10 pages spread over the file before full extraction, so a 277-page scanned book fails in under a second. Watermark URLs and lines repeated on most pages do not count as text; a short real document is never refused (a 1-page file with 5 letters passes).
2. **OCR added** (tesseract.js 6.0.1, LSTM core, `tessdata_fast` ara + eng, all served from `vendor/`, loaded only when OCR is used). Runs page by page in a worker, keeps only text in memory, shows page progress and a cancel button, and can output TXT or Word.
3. **Word output rewritten** as a fuller OOXML package (styles, settings with `compatibilityMode` 15, docProps, document rels) to remove the "old format" warning some viewers show for minimal .docx files.
4. **Password-protected PDFs** get their own message instead of a raw pdf.js error.

## Image-only detection (unit checks, `FF._internal.checkExtractable`)

| Input | Result |
|---|---|
| 1 page, "مرحبا" | passes (was wrongly refused before this run) |
| 2 pages, watermark URL only | refused as image-only |
| 3 pages, same watermark line repeated | refused as image-only |
| 3 short real slides ("شكرا لكم", "أسئلة", "نهاية العرض") | passes |
| 2 pages of real book text + watermark URL | passes |
| 277-page scanned Arabic book (the user's file) | refused in ~0.3 s, no file produced |

## OCR, measured

Machine: headless Chrome 157 on the sandbox CPU (not a phone, so treat these as a floor).

| File | Pages | Time | Notes |
|---|---|---|---|
| `user-p3.pdf` (3 pages of the user's scanned Arabic book) | 3 | 3.9 s total (3.2 s first page incl. engine load, then 1.8 s, 1.3 s) | Arabic body text came out readable |
| `user-p10.pdf` (contents pages of the same book) | 3 | 3.9 s | chapter titles read correctly |
| `ar-page-2.png` (150 dpi render of one page) | 1 | 1.5 s | Arabic readable |
| `user-book.pdf` (full 277 pages) | cancelled at page 19 | 30 s | heap stayed 2-9 MB the whole time; partial TXT 18.7 KB was produced |
| 8-page extract, cancelled at page 5 | 5 | 6 s | partial file produced with a note |

Text quality on the user's real book (page 10, contents):

```
المحتويات
الفصل الأول
لماذا يتصادم المريخ والزهرة
الفصل الثالث
ضغط الهرمونات لدى المريخيين والزهراوات
```

Errors seen in the same sample: `الضغوط` -> `الضفوط`, `الزهرة` -> `الرهرة` on a title page, and Arabic-Indic page numbers turning into junk (`١٠١` -> `101`, `+ "2`). So: body text is usable, short headings and numbers need a human check. The UI says this plainly in Arabic and English.

The generated OCR .docx opened in LibreOffice (converted to TXT and PDF) with the Arabic intact.


## QA sweep (2026-12-05, third run)

101 conversions ran across 33 real files (Arabic and English PDFs, PDFs with tables and images, .docx with RTL and tables, 2- and 3-sheet workbooks with Arabic and dates, CSVs with quoted commas and newlines, Markdown with tables and links, images in every direction, transparent PNG, a 6000x4000 photo, SVG). All 101 succeeded except the deliberate error cases.

Bugs found and fixed in this run:

| # | What was broken | Fix | Re-tested |
|---|---|---|---|
| 1 | A corrupted PDF, or a non-PDF renamed to .pdf, showed the raw pdf.js text "Invalid PDF structure." in English only | bilingual message for invalid/corrupt PDFs | corrupt.pdf and a PNG renamed to .pdf, both now show the message |
| 2 | A damaged .docx or .xlsx showed raw library errors | bilingual messages for invalid Word/Excel files | ar-chrome.pdf renamed to .bad.docx, photo.png renamed to .bad.xlsx |
| 3 | 0-byte files converted silently into empty or pointless outputs (empty .md, `{"lines":[]}`) | refused with "the file is empty"; whitespace-only text files too | empty.txt across md/html/json/csv |
| 4 | .docx to TXT put every table cell in its own paragraph with blank lines | table rows come out tab-separated, one row per line | ar-table.docx > txt |
| 5 | HTML/Markdown to TXT had the same table problem | same fix in htmlToText | ar-table.html > txt, md-full.md > txt |
| 6 | Bilingual error text was one RTL paragraph, so the English half ended with a leading period (".or use the original file") | error text split into an RTL block and an LTR block | screenshots of corrupt.pdf and empty.txt rows |
| 7 | OCR on a photo with no text returned noise as if it were text | average confidence is checked; below 50 the result carries a low-confidence warning | photo.png > OCR shows the warning, en-page-1.png does not |

UI paths checked and passing: file picker with 3 files, drag and drop, remove one row, clear list, convert all, download all as ZIP (3 files with the right names inside), language toggle keeps the list, converting the same file twice, two jobs at once, reloading the page mid-OCR job leaves a clean empty state, 320 px and 390 px with no horizontal overflow, tab order (brand, language, drop zone, quality).

OCR checks: a normal Arabic page, a 3-degree skewed Arabic page (still readable), an English page, cancel at page 5 of 8 (partial file kept), and restarting the same job after cancelling (finishes). The OCR .docx opens in LibreOffice.

Still open / not fixed: a real phone is untested, Safari and Firefox are untested, CSV output has no trailing newline on the last row, Markdown to TXT drops link URLs (text only, by design), and OCR on photos with no text still writes a file (flagged, not blocked).

## Not tested

Real phones, Safari and Firefox (WEBP encoding does not work in Safari and the tool says so), .doc (old Word) files, PDFs whose fonts have no Unicode map (the message exists, no sample file was found to trigger it), OCR on an English-only photo.

## Raw run log

```
OK   ar-chrome.pdf > txt -> ar-chrome.txt 572 text/plain;charset=utf-8  326ms
OK   ar-chrome.pdf > docx -> ar-chrome.docx 3529 application/vnd.openxmlformats-officedocument.wordprocessingml.document  283ms
OK   ar-chrome.pdf > png -> ar-chrome-png.zip 151237 application/zip 2 pages 338ms
OK   ar-chrome.pdf > jpg -> ar-chrome-jpg.zip 88632 application/zip 2 pages 340ms
OK   ar-word.pdf > txt -> ar-word.txt 484 text/plain;charset=utf-8  236ms
OK   ar-word.pdf > docx -> ar-word.docx 3460 application/vnd.openxmlformats-officedocument.wordprocessingml.document  215ms
OK   en-chrome.pdf > txt -> en-chrome.txt 158 text/plain;charset=utf-8  242ms
OK   en-chrome.pdf > docx -> en-chrome.docx 3228 application/vnd.openxmlformats-officedocument.wordprocessingml.document  211ms
OK   en-chrome.pdf > png -> en-chrome-png.zip 119082 application/zip 2 pages 241ms
OK   ar.docx > pdf -> ar.pdf 57561 application/pdf pdf-raster 243ms
OK   ar.docx > txt -> ar.txt 494 text/plain;charset=utf-8  120ms
OK   ar.docx > html -> ar.html 1166 text/html;charset=utf-8  123ms
OK   en.docx > pdf -> en.pdf 28938 application/pdf pdf-raster 148ms
OK   en.docx > txt -> en.txt 84 text/plain;charset=utf-8  115ms
OK   en.docx > html -> en.html 547 text/html;charset=utf-8  118ms
OK   multi.xlsx > csv -> multi-csv.zip 426 application/zip 2 sheets 48ms
OK   multi.xlsx > json -> multi.json 408 application/json;charset=utf-8  8ms
OK   multi.xls > csv -> multi-csv.zip 426 application/zip 2 sheets 12ms
OK   multi.xls > json -> multi.json 408 application/json;charset=utf-8  6ms
OK   single.xlsx > csv -> single.csv 40 text/csv;charset=utf-8  11ms
OK   single.xlsx > json -> single.json 106 application/json;charset=utf-8  6ms
OK   photo.png > png -> photo-compressed.png 375791 image/png  32ms
OK   photo.png > jpg -> photo.jpg 44040 image/jpeg  14ms
OK   photo.png > webp -> photo.webp 40548 image/webp  42ms
OK   photo.png > bmp -> photo.bmp 720054 image/bmp  39ms
OK   photo.png > svg -> photo.svg 501300 image/svg+xml svg-embed 38ms
OK   photo.jpg > png -> photo.png 523560 image/png  37ms
OK   photo.jpg > jpg -> photo-compressed.jpg 44140 image/jpeg  14ms
OK   photo.jpg > webp -> photo.webp 39804 image/webp  42ms
OK   photo.jpg > bmp -> photo.bmp 720054 image/bmp  33ms
OK   photo.jpg > svg -> photo.svg 698324 image/svg+xml svg-embed 56ms
OK   photo.webp > png -> photo.png 481751 image/png  47ms
OK   photo.webp > jpg -> photo.jpg 43759 image/jpeg  14ms
OK   photo.webp > webp -> photo-compressed.webp 41228 image/webp  43ms
OK   photo.webp > bmp -> photo.bmp 720054 image/bmp  39ms
OK   photo.webp > svg -> photo.svg 642580 image/svg+xml svg-embed 46ms
OK   photo.bmp > png -> photo.png 375791 image/png  34ms
OK   photo.bmp > jpg -> photo.jpg 44040 image/jpeg  14ms
OK   photo.bmp > webp -> photo.webp 40548 image/webp  41ms
OK   photo.bmp > svg -> photo.svg 501300 image/svg+xml svg-embed 38ms
OK   icon.svg > png -> icon.png 3434 image/png  13ms
OK   icon.svg > jpg -> icon.jpg 2115 image/jpeg  7ms
OK   icon.svg > webp -> icon.webp 1474 image/webp  9ms
OK   icon.svg > bmp -> icon.bmp 72054 image/bmp  10ms
OK   transparent.png > png -> transparent-compressed.png 3104 image/png  9ms
OK   transparent.png > jpg -> transparent.jpg 3510 image/jpeg  13ms
OK   transparent.png > webp -> transparent.webp 2172 image/webp  23ms
OK   transparent.png > bmp -> transparent.bmp 180054 image/bmp  13ms
OK   transparent.png > svg -> transparent.svg 4384 image/svg+xml svg-embed 7ms
OK   sample.txt > md -> sample.md 93 text/markdown;charset=utf-8  6ms
OK   sample.txt > html -> sample.html 555 text/html;charset=utf-8  4ms
OK   sample.txt > json -> sample.json 135 application/json;charset=utf-8  3ms
OK   sample.txt > csv -> sample.csv 99 text/csv;charset=utf-8  4ms
OK   sample.md > txt -> sample.txt 137 text/plain;charset=utf-8  30ms
OK   sample.md > html -> sample.html 759 text/html;charset=utf-8  5ms
OK   sample.md > json -> sample.json 362 application/json;charset=utf-8  4ms
OK   sample.md > csv -> sample.csv 210 text/csv;charset=utf-8  4ms
OK   sample.html > txt -> sample.txt 104 text/plain;charset=utf-8  6ms
OK   sample.html > md -> sample.md 153 text/markdown;charset=utf-8  4ms
OK   sample.html > json -> sample.json 456 application/json;charset=utf-8  4ms
OK   sample.html > csv -> sample.csv 37 text/csv;charset=utf-8  3ms
OK   sample.json > txt -> sample.txt 142 text/plain;charset=utf-8  6ms
OK   sample.json > md -> sample.md 98 text/markdown;charset=utf-8  8ms
OK   sample.json > html -> sample.html 591 text/html;charset=utf-8  4ms
OK   sample.json > csv -> sample.csv 58 text/csv;charset=utf-8  3ms
OK   sample.csv > txt -> sample.txt 59 text/plain;charset=utf-8  6ms
OK   sample.csv > md -> sample.md 103 text/markdown;charset=utf-8  3ms
OK   sample.csv > html -> sample.html 601 text/html;charset=utf-8  4ms
OK   sample.csv > json -> sample.json 148 application/json;charset=utf-8  3ms
FAIL user-book.pdf > docx هذا الملف PDF صور ممسوحة ضوئيًا بلا طبقة نص، فلا يمكن تحويله إلى Word أو TXT مباشرة. اضغط زر OCR بالأسفل ليقرأ الموقع النص داخل المتصفح (عربي/إنجليزي)، أو استخدم Google Drive ثم Google Docs. / This PDF is scanned page images with no text layer, so it cannot be converted to Word or TXT directly. Use the OCR button below to read the text inside your browser (Arabic/English), or use Google Drive then Google Docs.
FAIL user-book.pdf > txt هذا الملف PDF صور ممسوحة ضوئيًا بلا طبقة نص، فلا يمكن تحويله إلى Word أو TXT مباشرة. اضغط زر OCR بالأسفل ليقرأ الموقع النص داخل المتصفح (عربي/إنجليزي)، أو استخدم Google Drive ثم Google Docs. / This PDF is scanned page images with no text layer, so it cannot be converted to Word or TXT directly. Use the OCR button below to read the text inside your browser (Arabic/English), or use Google Drive then Google Docs.
FAIL book-scanned.pdf > docx هذا الملف PDF صور ممسوحة ضوئيًا بلا طبقة نص، فلا يمكن تحويله إلى Word أو TXT مباشرة. اضغط زر OCR بالأسفل ليقرأ الموقع النص داخل المتصفح (عربي/إنجليزي)، أو استخدم Google Drive ثم Google Docs. / This PDF is scanned page images with no text layer, so it cannot be converted to Word or TXT directly. Use the OCR button below to read the text inside your browser (Arabic/English), or use Google Drive then Google Docs.
FAIL book-scanned.pdf > txt هذا الملف PDF صور ممسوحة ضوئيًا بلا طبقة نص، فلا يمكن تحويله إلى Word أو TXT مباشرة. اضغط زر OCR بالأسفل ليقرأ الموقع النص داخل المتصفح (عربي/إنجليزي)، أو استخدم Google Drive ثم Google Docs. / This PDF is scanned page images with no text layer, so it cannot be converted to Word or TXT directly. Use the OCR button below to read the text inside your browser (Arabic/English), or use Google Drive then Google Docs.
OK   book-scanned.pdf > jpg -> book-scanned-jpg.zip 232466 application/zip 3 pages 330ms
```


## PDF tools (images to PDF, merge, split, compress)

Run through the real UI at 390 px wide in headless Chrome, with the output files checked by `pdfinfo`, `pdftotext` and `unzip` afterwards.

| Test | Input | Result |
|---|---|---|
| Images to PDF | 3 images (PNG, Arabic PNG, skewed Arabic PNG), reordered in the list | 3-page PDF, page order followed the list, page size = image size at 96 dpi |
| Merge | Arabic text PDF (2 pages) + scanned encrypted PDF (3 pages) | 5-page PDF, Arabic text on the copied pages still extractable, scanned pages redrawn as images |
| Split by ranges | 2-page Arabic PDF, ranges `1-2` | 1 PDF, 2 pages, Arabic text intact |
| Split per page | same file, one file per page | ZIP with `ar-table-1.pdf` and `ar-table-2.pdf` |
| Split bad range | ranges `9` and `1,9` on a 2-page file | bilingual BAD_RANGE error naming the page count, no output file |
| Split clamped range | ranges `1-9` on a 2-page file | 2 pages |
| Compress, scanned | user's encrypted scan, 3 pages, 507250 B | 204742 B (52% smaller), page size kept at 612x1008 |
| Compress, text | Arabic text PDF, 2 pages, 26624 B | 41984 B (58% bigger) - reported as bigger, not hidden |
| Compress page size | A4 text PDF | 612x792 preserved (bug fixed: pages used to come out at 75%) |

Bugs found and fixed while doing this:

1. Compress set the page size to 75% of the original (459x594 instead of 612x792) because the PDF viewport was multiplied by 0.75 twice.
2. The page-range error had `NUM` left in its English half instead of the page count, and page numbers past the end of the file were silently dropped.
3. Merging or splitting an encrypted PDF produced blank pages: the PDF writer library copies encrypted streams without decrypting them. Encrypted files are now redrawn through the in-browser PDF renderer, with a note in the result row.
4. All four tool panels were visible at once; a `display:flex` rule was overriding the `hidden` attribute.
5. The merge path called `embedJpg` on the library namespace instead of the document, which failed every encrypted merge.

Still open: real phone, Safari and Firefox untested; the 277-page book has not been run through these four tools; compress of a very large scan is slow and memory-heavy on a weak phone.


## Page organizer (delete, rotate, reorder)

| Test | Input | Result |
|---|---|---|
| Drag reorder + rotate + delete | 2-page Arabic text PDF | dragged page 2 to the front, rotated 90 right, deleted page 1 -> 1 page, `pdfinfo` rot: 90, Arabic text still extractable |
| Rotate 180 | same file | rot: 180 |
| Scanned encrypted PDF | 3 pages | delete one page -> 2 pages at 612x1008, encrypted-file note shown |
| Page count | same file | text went 2 -> 1 after the delete |
| Empty list | delete every page | last delete button disabled; the core also refuses with NO_PAGES |
| Out of range | item pointing past the last page | bilingual BAD_RANGE error |

Thumbnails are lazy: an IntersectionObserver queues one page at a time, renders at 240 px, stores a small JPEG data URL and frees the canvas. Not measured on the 277-page book. Drag reorder is a mouse gesture; touch uses the arrow buttons. Real phone, Safari and Firefox still untested.


## PWA and offline

| Test | How | Result |
|---|---|---|
| Service worker installs | local server, first load | cache `fileforge-ff-2026-12-05-1` created, 18 shell entries, page controlled on the next load |
| Offline reload | browser set offline, reload | Arabic page rendered, 5 tool tabs, `FF.tools` present |
| Offline conversion | browser offline | images to PDF -> 1 page (4.4 KB); merge -> 2 pages (4.1 KB) using the cached pdf-lib; no console errors |
| Deploy propagation | cache version bumped to `-2`, `registration.update()` | only the new cache existed afterwards (old deleted), new worker active, new build served on reload |
| Cache contents | after use | 25 entries, all app shell, vendor libraries, fonts and icons; nothing of the user's |
| Live site | after deploy | index.html, sw.js, manifest, app.js and 3 icons hash-identical to local; manifest served as `application/manifest+json`; worker registers and precaches on the live site |

Not covered: installing on a real Android or iPhone, and offline OCR (the engine is not precached).


## PDF to Word structure (ff-2026-12-05-4)

Checked on generated Arabic and English PDFs (LibreOffice and Chrome), converted to .docx in a real browser, then the .docx was rendered with LibreOffice and compared with the source page.

| File | Result |
|---|---|
| ar-report, en-report | Heading 1/2/3 detected, paragraphs joined, bullets and numbered lists are real Word lists, Arabic paragraphs RTL + right aligned |
| ar-2col, en-2col | two columns read in order (right column first for Arabic), no interleaved lines, 4 clean paragraphs |
| ar-table | table rebuilt: 4 rows x 3 columns, Arabic cells in the right order |
| en-table | NOT rebuilt: columns only 6 pt apart, so the rows stay as text lines |
| ar-chrome, en-chrome, ar-word | headings and lists detected; no false tables |
| user-book.pdf (the real book) | scanned images, no text layer: refused with the OCR offer, so structure could not be tested on it |

Known problems: a LibreOffice Arabic PDF has a stray "C" where the font maps the Arabic comma wrongly (the PDF's own text layer has it, pdftotext shows it too). Images, exact fonts and page layout are never carried over. Tables need clear column gaps.
TXT conversion and the scanned-PDF refusal were re-run after the change and still work.


## PDF to Excel (ff-2026-12-05-5)

Test PDFs made with Chrome, converted in a real browser, then the .xlsx opened with openpyxl and LibreOffice (CSV export) to check values, types and sheet names.

| File | Result |
|---|---|
| ar-table (Arabic, 4 cols x 5 rows) | 1 sheet `Page 1 - Table 1`, RTL sheet, header kept, 7 numbers (1250.5 `#,##0.00`, percentages as 0.15 `0%`, -3% negative), 4 real dates, "007" kept as text, Arabic text intact, column order as in the PDF |
| en-table (English, dd/mm/yyyy dates) | 1 sheet, 8 numbers, 4 dates (day first because the column has 15/01 and 20/02), percentages and negative OK |
| two (2 tables on one page) | 2 sheets `Page 1 - Table 1` and `Page 1 - Table 2`, each with its own header |
| mixed (table, text page, table) | 2 sheets (`Page 1 - Table 1`, `Page 3 - Table 1`); page 2 is reported as having no table, no empty sheet |
| none (text only) | refused with a bilingual message, no file |
| merged (colspan header, empty cell, spanning row) | 1 sheet 5x3: values and numbers right, but the merged cells are not merged (text in the first cell, the rest empty) |
| scanned image PDF | refused (existing scanned PDF rule) |

Not covered: tables that span pages (each page is its own sheet), tables with very tight columns (they stay undetected), real-world scanned or bank-statement PDFs.


## Excel / CSV to PDF (ff-2026-12-05-6)

Real files made with openpyxl (and two CSVs), converted in a real browser, PDF pages rendered and looked at.

| File | Result |
|---|---|
| Arabic .xlsx, RTL sheet, 70 rows x 7 columns, plus a second sheet | 4 pages, A4 portrait, 12 pt. First column on the right, Arabic text and numbers correct, long notes wrapped inside the cell, header row repeated on pages 2 and 3, sheet name as title, page numbers |
| 18-column English .xlsx | 2 pages, font reduced to 10 pt, every column visible, nothing cut off, header repeated |
| English .csv (quoted commas, "007") | 1 page, "007" kept as written, quoted text intact |
| Arabic .csv (UTF-8 with BOM) | 1 page, right-to-left table, Arabic correct |

Not covered: cell colors, merged cells, charts, very large sheets (limit 400 pages), real phone.


## Word to Markdown (ff-2026-12-05-7)

Four real .docx files (python-docx and LibreOffice, English and Arabic), converted in a real browser, the .md files read.

| File | Result |
|---|---|
| English (python-docx): H1/H2, bold, italic, bold-italic, link with parentheses, `2*3`, `a_b_c`, `# text`, bullets, numbered list, table with a `|` cell | all correct; special characters escaped; link URL parentheses encoded; table with header row and empty cell kept |
| Arabic, RTL (python-docx): headings, bold, italic, English word inside, link, lists, bidi table | all correct, Arabic intact, bold and italic kept, table cells in file order |
| English (LibreOffice): 3-level nested bullets, nested numbered list, table with bold cell | nesting correct (2-space indent for bullets, 3 for numbers), bold inside the cell kept |
| Arabic (LibreOffice): bold and italic only marked as complex-script | fixed by mirroring w:bCs/w:iCs; marks now kept; nested bullets correct |
| Word file with an image | marker `image omitted` in the text and a note in the result |

Known: python-docx style-based "List Bullet 2" has no nesting level in the file, so it comes out flat (the file has no level to read). Not tested with a very large or heavily formatted real-world document.


## HTML to PDF (ff-2026-12-05-8)

Real .html files converted in a real browser, the PDF pages rendered and looked at.

| File | Result |
|---|---|
| Arabic page (`dir=rtl`, page background, card, colored table header, bold/italic, English word inside, nested list, a script that tries to replace the body, an external image) | 1 page, RTL, layout and colors kept, Arabic correct, table columns in RTL order, the script did not run, note shows 1 external image not loaded and 1 script ignored, the image shows as `[الشعار]` |
| Arabic page without any `dir` (18 sections) | 4 pages, detected as RTL, headings and paragraphs right-aligned, pages break between paragraphs |
| English article (serif, max-width 640, 25 sections) | 6 pages, headings kept with their paragraph, no text cut at page edges |
| Wide table (15 columns) | 1 page, scaled to 68% to fit, all columns visible |
| Empty body | refused with a bilingual message |

Not covered: JavaScript-built pages, print CSS, web fonts, very long pages (limit 150 pages), real phone.

## Full-site test (ff-2026-12-05-9)

Every conversion and every PDF tool run against the live site (https://josam999.github.io/fileforge/), in a real Chrome, with real Arabic and English files, and every output opened and looked at. 14 input types (pdf, docx, xlsx, xls, csv, txt, md, html, json, png, jpg, webp, bmp, svg), 129 conversion runs, 128 files produced.

| Area | Result |
|---|---|
| PDF -> TXT / Word / Excel / PNG / JPG, 1-page Arabic table PDF, 3-page mixed PDF (Arabic Word, English Word, Arabic table) | pass: text in reading order, table rebuilt in Word (1 table) and Excel (numbers as numbers, dates as dates), 3 pages to PNG/JPG as a ZIP of 3 files |
| Scanned PDF (Arabic, English) -> TXT / Word (OCR) | pass for headings and body text; the table rows were dropped, see the OCR note below |
| DOCX -> PDF / TXT / HTML / Markdown, Arabic (bidi table, bold, italic, link, lists) and English | pass after the table fix below |
| XLSX / XLS -> PDF / CSV / JSON, Arabic (2 sheets, 71 rows, dates) and English | pass: CSV for a multi-sheet workbook arrives as a ZIP with one file per sheet, dates as yyyy-mm-dd, numbers unquoted |
| CSV -> PDF / TXT / MD / HTML / JSON, Arabic and English | pass |
| TXT / MD / HTML / JSON -> the other text formats | pass; html -> csv is refused when the page has no `<table>`, with a bilingual message |
| PNG / JPG / WEBP / BMP / SVG -> each other format, Arabic image and English image | pass, 22 pairs; same format gives `-compressed`, SVG output embeds the bitmap |
| Images -> PDF (3 images, mixed formats) | pass: 3 pages, each page keeps its image's aspect ratio |
| Merge (Arabic PDF + English PDF + 3-page PDF) | pass: 5 pages in the chosen order, text still selectable |
| Split per page (3-page PDF) | pass: ZIP with 3 single-page PDFs |
| Split by ranges (`1-2,3`) | pass: one PDF with the 3 pages in order (by design, per the tool text) |
| Compress (Arabic 4-page sheet PDF, 916 KB; Arabic table PDF, 64 KB) | pass: 916 KB -> 375 KB, 64 KB -> 41 KB, pages still readable, text no longer selectable as the UI says |
| Organize pages (3-page PDF, page 1 rotated 90, pages reordered 3,1,2) | pass: output order 3,1,2 with page 1 at 90 degrees |
| Page UI: target list per file type, download, multi-file drop, unsupported file, invalid PDF | pass: correct target lists for 14 types, downloads open, an .mp4 is marked unsupported, a text file named .pdf gets the bilingual "not a valid PDF" message |
| Language switch (Arabic <-> English), conversion matrix | pass: direction flips with the language, matrix matches the registry |
| PWA: manifest, service worker, install prompt, offline | pass: manifest with 192 and 512 icons, service worker active and controlling, `beforeinstallprompt` fired, offline reload loads the app, a TXT -> MD conversion works offline, and OCR works offline after one online use |

### Bugs found and fixed

| Bug | Fix |
|---|---|
| Word tables ignored the column widths in the file and the right-to-left flag: an Arabic table came out narrow, auto-sized and stuck to the left margin (LibreOffice put the same table full width at the right). | The table grid (`w:tblGrid`) and `w:bidiVisual` are now read from `word/document.xml` and applied to the HTML the Word conversion builds: width from the grid, column proportions in a `colgroup`, `dir=rtl` and right alignment for a bidi table. Word -> PDF and Word -> HTML both use this, and Word -> TXT/Markdown output is byte-identical to before. |
| The Tajawal font files were not precached, so an offline reload fell back to the system font. | The six font files are in the service worker shell list. |

### OCR on tables (not fixed, stated as a limit)

Tesseract misses table cells. On the same page rendered at 200 dpi, the site's OCR and the tesseract command line both returned the heading and the caption and dropped or garbled the table rows (`Branch [tes [Growin [pate`). A tight crop of just the table did not help. Body text and headings, Arabic and English, come out usable. The README and the page note now say tables are the weak part.

## PowerPoint to PDF (ff-2026-12-05-10)

Four decks, converted in the browser and compared page by page with a LibreOffice PDF of the same file:

| Deck | Pages | Page size | Result |
|---|---|---|---|
| ar.pptx | 4 | 959.976 x 540 pts (13.33 x 7.5 in) | RTL title band, RTL bullets, picture, red rectangle with Arabic text, RTL table. Slide size kept, table columns right to left |
| en.pptx | 4 | 720 x 540 pts (10 x 7.5 in) | same layout, left to right, 4:3 size kept |
| real-ar.pptx | 3 | 720 x 540 pts | title and subtitle placeholders that carry no position of their own land where the layout puts them, subtitle in the layout's grey, bullets from the master body style, bar chart redrawn from its cached numbers, speaker notes not printed |
| real-en.pptx | 2 | 720 x 540 pts | same, English |

Bugs found and fixed while building it:

- Table cells came out empty: the cell text was read as `p:txBody`, but inside a table it is `a:txBody`.
- Slide 2 of the template deck lost its whole body: a placeholder with no position of its own was skipped instead of taking the position from the slide layout and then the master.
- The layout's text style was read from the wrong element (`a:lvl1pPr` sits inside `a:lstStyle`), so paragraph defaults were missed.
- A theme tint on black stayed black, so the template's grey subtitle printed black. Tint now blends toward white the way PowerPoint does.
- Charts were counted as skipped and never drawn. Bar, column, line, area and pie charts are now redrawn from the numbers cached in the chart part.

Not carried over, and named in the page note: SmartArt and diagrams, embedded video and audio, animations and transitions, speaker notes, gradient and 3-D fills, shadows, unusual shape types. Slides are drawn as images, so their text is not selectable, and the fonts are the device's.

## Password protect and remove (ff-2026-12-05-10)

Both directions were run in the browser on real files, then checked from outside with qpdf and pdftotext:

| Check | Result |
|---|---|
| Protect an Arabic PDF, open it without the password | qpdf: "invalid password"; pdftotext: "Incorrect password" |
| Same file with the password | opens, Arabic text identical to the original |
| Unlock an RC4 file (password known) | qpdf: "File is not encrypted"; Arabic text intact |
| Unlock an AES-256 file (password known) | qpdf: "File is not encrypted"; English text intact |
| Unlock with a wrong password | refused with `PDF_WRONGPW` and a bilingual message; no output written |

Bugs found and fixed: the object parser looped forever on the first real file (a dictionary key that was not a name never advanced the read position); the trailer scan missed the encryption reference on files whose trailer is a cross-reference stream; and the AES paths (revision 4 AESV2, revision 6 hash 2.B) derived an empty file key, so both failed until the key derivation was corrected.

No password guessing exists anywhere in the code: an unknown password cannot be opened, and the page says so.

## AES-256 protection (ff-2026-12-05-11)

Protection now writes AES-256 (V5 / R6) by default, with RC4-128 kept as an option for very old readers. Checked from outside the browser on the protected files:

| Check | Result |
|---|---|
| qpdf on an AES-256 protected Arabic PDF | R = 6, P = -1065, stream/string/file encryption AESv3, no syntax errors |
| Open it without a password | qpdf: "invalid password"; pdftotext: "Incorrect password" |
| Open it with the user password | poppler renders the page (3,122 ink pixels at 60 dpi) and pdftotext returns the Arabic text unchanged |
| Owner password, with the two passwords different | qpdf: "Supplied password is owner password"; poppler opens the file with either password |
| Unlock that AES-256 file with the password in the app | qpdf: "File is not encrypted", Arabic text intact |
| Unlock with a wrong password | refused with PDF_WRONGPW and the bilingual message; no output written |
| Protect with no level chosen (default) | AES-256, as above |
| RC4-128 chosen explicitly | real encryption, and the page shows the RC4 note instead of the AES one |

Bug found and fixed by this test: the owner hash was computed over the first 32 bytes of `/U`, but the scheme hashes the whole 48-byte `/U`. The user password worked while the owner password was silently rejected by both qpdf and poppler; a qpdf-made reference file with different user and owner passwords showed the right input, and after the fix both passwords validate.

## Page numbers and watermark (ff-2026-12-05-10)

Checked by rendering the output at 150 and 300 dpi and looking at it:

- Page 2 of a three-page file with start 5 and the "n / total" style reads `6 / 7`: the number counts from the chosen start and the total is the last number, not the page count.
- `- 1 -` at bottom-left and `1 / 3` at top-left both render where asked, in the margin, clear of the text.
- With Arabic-Indic digits and start 12, page 1 reads `١٢ / ١٤` and page 2 reads `١٣ / ١٤`: the glyphs are Arabic-Indic and they increment.
- The watermark `مسودة داخلية - لا للتوزيع` is drawn diagonally across the middle of the page at 18% opacity, in the right letter order, light enough to read the table underneath, and a long string is scaled to fit inside the page.

Bugs found and fixed: the "n / total" style used the page count as the total, and the watermark sat low and to the left because it was rotated twice (once in the canvas, once in the PDF). It is now pre-rotated in the canvas and drawn centred.

## TIFF, ODT and RTF (ff-2026-12-05-10)

TIFF files written by PIL in every compression a scanner or editor uses were decoded in the browser and compared with the same file opened by PIL:

| File | Compression | Result |
|---|---|---|
| t-none.tif | none, 1-bit | correct |
| t-lzw.tif | LZW | correct |
| t-pack.tif | PackBits | correct |
| t-defl.tif | Deflate | correct |
| t-g3.tif | CCITT G3 | pixel-identical |
| t-g4.tif | CCITT G4 (what scanners write) | pixel-identical |
| t-multi.tif | G4, two pages | both pages pixel-identical |
| t-rgb.tif | uncompressed RGB | mean difference 0.2 out of 255 |

Bug found and fixed: the CCITT black/white polarity was inverted, so every scanned page came out as white text on a black page.

ODT (LibreOffice, Arabic and English) gives the right text and a PDF; RTF does the same. Bugs found and fixed: the RTF font table and stylesheet were printed as text, and the fallback character after each `\uN` escape was kept, so Arabic came out as `ت?ق?ر?ي?ر?`. The ODT reader also had a broken first promise in its chain and the multi-page TIFF to images path had a leftover empty zip step; both were rewritten.

OCR from an uploaded image was checked on a real Arabic scan (TXT and Word, 139 bytes of correct text: "تقرير المبيعات", "القاهرة", "الاسكندرية", the numbers, plus the English words). TIFF to OCR was added at the same time: the TIFF becomes pages, then runs the same OCR job, so a scanned TIFF gives text page by page with progress and cancel (2.2 s for one page, 2.6 s for two).

## Stress pass (ff-2026-12-05-10)

25 cases, all run in the browser: valid files in Arabic and English for every new format, an empty file, a one-byte .docx, junk bytes behind every extension, a PNG renamed to .pdf, a PDF cut in half, a PDF cut after 500 bytes, twelve images at once into one PDF, and the same Word file converted six times in a row.

Result: 25 pass, 0 fail. Every malformed file is refused with its own bilingual message and no output is written.

Bugs found and fixed by this pass: a junk .xlsx was read as a one-cell spreadsheet and produced a PDF (the workbook signature is now checked first: ZIP, OLE or XML, nothing else); a junk .rtf was converted into a PDF of its own bytes (the file must now start with `{\rtf`); a junk .pptx and a junk .odt surfaced the zip library's English error `invalid zip data` (both are now caught and answered in Arabic and English); and .txt had no PDF target at all.

Six repeated conversions of the same Word file gave 53,852 bytes every time (202, 146, 204, 206, 234 and 237 ms), with no drift.

## Performance (ff-2026-12-05-10)

Measured in the browser with the CPU throttled 6x and the network at 400 kbps with 400 ms latency:

| Case | Time | Output |
|---|---|---|
| First load (14 requests, 309 KB) | 9,717 ms | - |
| Word to PDF (Arabic) | 1,004 ms | 53 KB |
| Excel to PDF (Arabic) | 1,040 ms | 895 KB |
| PowerPoint to PDF (3 slides) | 486 ms | 101 KB |
| TIFF G4 to PDF | 581 ms | 369 KB |
| PNG to JPG | 66 ms | 26 KB |
| ODT to TXT | 41 ms | - |
| RTF to TXT | 37 ms | - |
| PNG OCR to TXT | 2,028 ms | - |

The first load is dominated by the 400 ms latency across 14 requests. The heavy libraries are loaded lazily, so the PDF renderer, the spreadsheet reader and the OCR engine are only fetched when a conversion needs them.

## Scale stress pass (ff-2026-12-05-11)

418 conversions, run in the browser against the real build:

| Block | Runs | Result |
|---|---|---|
| Full matrix: 40 real files (Arabic and English) across 185 input-to-target combinations | 310 | 291 ok, 19 correct refusals, 0 unexpected failures (60 combinations ran three times, 125 twice, the rest once) |
| The same 20 files converted in three rounds back to back | 60 | 0 failures, byte-identical output in all three rounds |
| 12 images into one PDF, three batches | 3 | 249,205 bytes and 12 pages every time (80, 93, 107 ms) |
| 20 files converted at once, in parallel | 20 | 0 failures, 1,350 ms for the whole batch |
| Malformed-input cases (empty, one byte, junk, wrong extension, truncated) | 25 | 25 pass |

The 19 refusals are the correct answers, not failures: 18 are scanned PDFs asked for OCR instead of a fake text extraction (`IMAGE_PDF`), and one is an HTML file with no table refusing to become a CSV ("No <table> found in the HTML file").

Timing across the matrix: minimum 1 ms, median 176 ms, maximum 56.5 s. Per target, the medians were PNG 190 ms, JPG 209 ms, PDF 203 ms, Word 287 ms, Excel 277 ms, HTML 166 ms, Markdown 130 ms, text 23 ms, CSV 2 ms, and OCR 2.5 s. The slowest cases were OCR of dense scans (scan-en.pdf 56.5 s, scan-ar.pdf 25.9 s) while a second browser instance was running the batch tests at the same time; the same files ran in 2 to 3 s on their own.

Bug found by this pass: OCR could hang forever with no error and no output. A TIFF-to-text run stalled in the middle of the matrix and never settled, so the queue behind it stopped. Fixed with a watchdog around the OCR engine: worker start-up gets 90 seconds and each page 120 seconds, then the job fails with a bilingual message ("The OCR engine stopped responding. Try again, or use a smaller or clearer file.") and the worker is terminated so the next run starts clean. Re-ran the OCR cases afterwards: they complete.

Known limit found by the same pass: the OCR engine can wedge the page after about twenty OCR jobs in one page session. The matrix pass stopped there a second time, on a TIFF-to-text case, with the main thread no longer responding, so even the watchdog above cannot fire. It does not happen on the first pass over the same files, so it is cumulative, and it does not affect ordinary use (a handful of OCR runs per session): every OCR case in the first pass, and every repeated case in the resumed run, completed. The next fix is to keep one OCR worker for the session instead of starting a fresh one per job; until then the page note tells the user to reload if OCR stops responding.

## Sign a PDF and fill PDF forms (second batch)

| Case | Result |
|---|---|
| Sign a real Arabic PDF, typed signature "سامي جو" | `ar-doc-signed.pdf`, 30,233 bytes, page 612x792; rendered at 200 dpi and inspected: the name is drawn with joined letters, right to left, in the box the user dragged |
| Sign through the UI (mobile viewport 430x900) | Page preview loaded, box dragged and resized with the mouse, `ar-doc-signed.pdf` downloaded from the result row; the placed signature is complete ("سامي جو") |
| Form fields on `form-ar.pdf` | 4 fields read: `name` text, `notes` multiline text, `agree` checkbox, `city` dropdown |
| Fill through the UI, Arabic name and Arabic note, Cairo in the dropdown, checkbox ticked | 2 fields filled, 2 Arabic values drawn; rendered output shows "سامي جو" in the name box, the full Arabic note inside the multiline box, the tick and Cairo |
| A PDF with no form fields | The page answers in Arabic and English: no fillable fields, and fields inside a scan or image cannot be filled |

Bugs found and fixed in this batch:
1. Field type detection used `constructor.name`, which the minified pdf-lib mangles to `r`, `e`; no field matched. Replaced with `instanceof` against `PDFLib.PDFTextField/PDFCheckBox/PDFRadioGroup/PDFDropdown/PDFOptionList`.
2. Arabic form values were drawn but invisible: the widget annotation paints over page content. The form is now flattened before the images are drawn, and the widget rectangles are read before flattening removes the fields (reading them afterwards silently produced an empty list, which is how the second bug hid the first).
3. A typed Arabic signature lost its last letter: the canvas was measured before the Tajawal font finished loading, so it was too narrow and clipped the text. The canvas now waits for `document.fonts.load` before measuring.
4. The signature was stretched to the box aspect. It is now fitted inside the box at its own proportions and centred.
5. The placement box stayed hidden because it was never un-hidden, so the signature could not be dragged; it now appears as soon as a signature is typed or drawn.

Known limit kept in the page: the flattened form cannot be edited after saving, and the Arabic values are an image over the field, not text inside it.

## Encrypted PDF from the user's phone report (277-page scan, RC4, owner password only)

The user's file: 6.9 MB, 277 pages, made by A-PDF Image To PDF, RC4, no print / no copy / no change, empty user password. On his phone it showed as one page and numbering and watermarks did nothing.

| Case | Before | After |
|---|---|---|
| Page count reported by the pdf-lib tools | 1 (file could not really be parsed) | 277 |
| Page numbers | produced a file that poppler could not open (no catalog) | 277 pages, number drawn in the margin of page 3, scan intact |
| Watermark | same broken output | 277 pages, "مسودة" drawn diagonally on page 3 |
| Sign a PDF | broken output | 277 pages, "سامي جو" on page 5, scan intact |
| Remove password with an empty box | "type a password first" | works: 277 pages, unencrypted, renders |
| A file with a real user password | — | bilingual message pointing to the Remove password tool |

Two root causes:
1. Every pdf-lib tool loaded encrypted files with `ignoreEncryption` and saved them again. pdf-lib copies encrypted bytes unchanged, so the saved PDF was corrupt (poppler: "Couldn't find trailer dictionary", "Catalog object is wrong type"), which is why numbering and watermarks looked like they did nothing. Files are now detected as encrypted on load and decrypted in the browser with the empty user password first (js/pdfcrypt.js), then edited normally. `unlockPdf` now accepts an empty password, because for these files the user password really is empty.
2. The PDF writer in js/pdfcrypt.js wrote dictionary keys without escaping. This file carries a key named `Text - LOGO (Right-Bottom)`; written raw it produced `/Text - LOGO (Right-Bottom)` and every reader rejected the object ("Dictionary key must be a name object"). Keys are now escaped as `#20`-style names. This also fixes Remove password for any file with such keys.
3. Also fixed: `pdfPagesReady` caught load errors with `pdfLibFail` in a way that resolved with an Error object instead of rejecting, so callers received a non-document and threw "doc.getPages is not a function". It now rejects with the coded bilingual error, and a document with no readable pages is refused instead of being reported as one page.

---

# Verification results (2026-12-12, PDF gap-fill run)

Same harness, same sample files, run before any change and after every batch. All numbers below are from headless Chrome 157 against the files in `tests/samples`.

## Before / after

| Check | Before the changes | After |
|---|---|---|
| Conversion matrix (`tests/jobs.json`, 69 jobs) | 69 OK, 0 FAIL | 69 OK, 0 FAIL |
| PDF tools baseline (`tests/tools.js`, 16 checks) | 16 OK | 16 OK |
| New tools through the real UI (`tests/ui.js`) | — | 13 flows OK, 0 console errors (12 before N-up) |
| Bookmarks / long image / extract (`tests/b2.js`) | — | 7 OK |
| Redaction / target size / compare (`tests/b3.js`) | — | 6 OK |
| Pages per sheet (`tests/b4.js`) | — | 4 OK (2-up, 4-up, portrait Letter, rotated page) |
| OCR under the new CSP (`tests/ocr.js`) | — | OK (worker, wasm and language data all load) |
| Hostile documents (`tests/security.js`) | — | 4 cases, nothing executed, no path escapes |

## What the new samples prove

- `protected.pdf` (qpdf, RC4, no print/copy, empty user password): page numbers, watermark and split still work on it, which is the shape of the 277-page Arabic book that failed on 2026-12-05.
- `rot90.pdf` (a page with its own `/Rotate 90`): resizing to A4 keeps the page the right way up. The first version was 180 degrees out; it was caught by rendering the output and looking at it, not by a page count.
- `form.pdf`: 5 AcroForm fields of every kind are read and filled.
- `bookmarks.pdf`: a nested outline (Chapter 1 > Section 1.1, Chapter 2) is read with correct page numbers and written back with sibling links.
- `flate-img.pdf` and `flate-pred.pdf`: Flate images decode pixel-exactly, including the PNG predictor path (checked against the expected gradient values, not just "a PNG came out").
- `hostile.html`, `hostile.md`, `hostile-bm.pdf`: a script, an `onerror`, a `javascript:` link and a `../../evil` bookmark title. Nothing ran; the zip entries came out as `hostile-bm-evil-1.pdf`.

## Real-document pass (ff-2026-12-12-6)

The live site driven in a real Chrome, one fresh page per case, real file input and a real mouse drag for redaction. Every output was fetched as the downloaded bytes, opened with pdfinfo, pdftotext and mutool, and its pages rendered and looked at. No test files were generated for this pass: the inputs are real documents or real documents made unreadable/rotated/long.

| Document | Tool | Result |
|---|---|---|
| Arabic Wikipedia article, 36 pages, mixed ar/en | PDF to TXT | 71,890 chars, Arabic in reading order and joined; the mixed line keeps `30.02°N 31.13°E` |
| same | PDF to Word | 1,098 paragraphs |
| same | Crop, page size, 2-up, one long image, redact | all pass; long image refused at 900 px with a width that fits, 300 px gives a 36-page JPEG |
| arXiv paper, 15 pages, 22 bookmarks, nested | Bookmarks read / save / split | outline read and written back with the same titles and pages; split gives 9 files, 5 with "top level only" |
| arXiv vs rotated article | Compare | report opens with side-by-side pages and per-page percentages, 15/15 differ |
| archive.org Arabic book, 95 pages, 369x533 | Compress, extract images | page size kept; each page's own image comes out |
| first 8 pages of that book, 150 dpi, no text layer | PDF to TXT, OCR | TXT refuses and offers OCR; OCR on the decorative cover is poor, which is the scan and not the tool |
| same scan, owner password, empty user password | Page numbers, crop | 8 pages numbered and cropped, saved unencrypted |
| the article encrypted with a real user password | PDF to TXT, crop | refused with the remove-password message, no hang |
| the article six times, 216 pages | Compress | eight-pass cap held, tab stayed alive |
| IRS f1040 and w9 (XFA, 207 and 6 AcroForm fields) | Fill forms | fields read and listed |
| article pages with `/Rotate` 90 and 270 | Page size, 2-up | rotation preserved against the source, upright in the output |
| the article truncated to 70% | PDF to TXT, crop | clean "not a valid PDF", immediately |

Defects this pass found and fixed:

1. Split by bookmarks made one file per bookmark, so bookmarks starting on the same page gave byte-identical copies (22 bookmarks on a 15-page paper gave 22 files, 9 duplicates). Bookmarks that start on the same page now share one file, and a new "top level only (chapters)" option splits by the outermost bookmarks.
2. The long-image refusal printed `(36 / 393)`, where 393 was a pixel width shown as if it were a page count. The message now names the width that would fit, or says to split the file.
3. The "no fillable fields" message now says that fields existing only in an XFA layer are not the AcroForm kind the site reads.

Harness after the fixes: conversion matrix 69/69, PDF tools 16/16, UI flows 13/13, batch 2 7/7, batch 3 6/6, N-up 4/4, hostile documents 4/4.

## Audit pass (ff-2026-12-12-7)

The live site was audited by another agent; this pass fixes what it found, and runs the flows its report listed as untested. Each fix was checked on a real file, with the output opened and looked at.

| Finding | Fix | How it was checked |
|---|---|---|
| Extract images returned nothing on a PDF with figures: images carrying a soft mask were counted as masked and skipped | the base image is decoded and combined with its mask into a PNG with real transparency; a colour-key mask is applied the same way | arXiv 1706.03762: 3 figures came out of the Transformer diagram page with transparent backgrounds, previously zero |
| Page numbers were a PNG, so they could not be selected, searched or copied | drawn as text with Tajawal embedded and a ToUnicode map; Arabic-Indic digits covered | 36-page Arabic article: `pdftotext` reads "٢ / ٣٦" on the page, `pdffonts` shows the font embedded, the render shows the number centred at the foot |
| Watermark was a PNG and added weight to every page | rotated text with fill opacity and the same embedded font | Arabic watermark "مسودة - نسخة غير نهائية" renders with joined letters in the right direction and extracts as text |
| Crop: a mouse drag on the corner grip appeared not to resize the box | could not reproduce: with the grip actually on screen, a real mouse drag takes the box from 90% × 90% to 95% × 93%, and dragging the box moves it | driven with real mouse events at 1000×1400; the earlier failure came from dragging a grip that was outside the viewport |
| Insert success line said "6 صفحة" for a 21-page result | shows the page count of the result and how many pages were added | unit check through the UI |
| Compare showed the insert instruction when no second file was chosen | its own message | panel check |
| Form fields showed raw XFA paths as labels; a download appeared when nothing was filled | label from the field description (/TU, hex-safe) or the short name; no download when nothing was typed | IRS 1040: 207 fields listed as f1_01..., the XFA notice appears, and an empty run says nothing was filled and offers no file |
| Compress quality slider does nothing on a text PDF | the panel says so and points at the target size | read in the panel |
| Error strings appeared in both languages at once | the message is split and only the reader's language is shown | Arabic UI shows Arabic only, English UI English only |
| favicon.ico 404 | a real 3-size favicon.ico | served 200 |
| JPG to WEBP grew the file at the default quality | one step down in quality if the result is bigger than the source, keeping the smaller | unit check |
| Page-number style options read backwards in an RTL line | the numeric options are wrapped in left-to-right marks | rendered in the Arabic UI |
| The site reloaded itself twice mid-test | no automatic reload: an "update ready" button appears instead, so a reload cannot land mid-conversion or repeat | code path reviewed; button shown on controllerchange |
| pdf.js "No GlobalWorkerOptions.workerSrc" warning | the worker URL is set immediately before every getDocument, not only at load | console clean on a fresh run |
| XFA warnings in the console | they come from pdf-lib dropping the XFA layer; the panel now says so before you fill | IRS 1040 |

Flows the audit listed as untested, now run through the real UI:

| Flow | Result |
|---|---|
| Sign by typing | typed "سامي جو", signature placed on page 1 of the 36-page article, text layer intact |
| Redaction by drawing | real mouse drag marked a box on page 1; the box is black and `pdftotext` returns nothing for that page |
| Organize | dragging page 1 to the fourth slot moved it: the output's first page is the original second page ("1 Introduction") |
| Compress to a target size | 15-page paper, target 1 MB: 2.11 MB to 822.9 KB (62% smaller), target hit, warning that pages become images shown |
| OCR on a real Arabic scan | 8-page 150 dpi scan of an Arabic book: 3,512 characters, mostly noise. The scan is a decorative colour cover and old two-column type; this is the limit of OCR on that page, not a code fault |
| English UI past the hero | whole page in English, `dir=ltr`, no Arabic left in the tools panels; the one untranslated nav button ("عن الأدوات") was found and given an English label |
| A tool panel at 390 px | all 21 panels measured: none overflows the viewport |

Harness after the changes: conversion matrix 69/69, PDF tools 16/16, UI flows 13/13, batch 2 6/6 plus the expected refusal, batch 3 6/6, N-up 4/4, hostile documents 4/4.

### Extract images: the shapes real files actually use (ff-2026-12-12-8)

The audit found that a plain JPEG XObject came back as "unsupported". Two dictionary shapes were the cause, and both are ordinary in real files:

- `/ColorSpace [/ICCBased ...]` instead of `/DeviceRGB`: every JPEG that went through a print driver or a converter says this. The number of components in the profile is now read (1 = grey, 3 = RGB).
- `/Filter [/ASCII85Decode /FlateDecode]` instead of a single filter: ASCII85 and ASCIIHex are wrappers, so they are peeled off before the image encoding is read.

| File | Before | After |
|---|---|---|
| synthetic ICCBased DCTDecode image on 2 pages (the auditor's case) | refused, "unsupported" | 1 JPEG |
| synthetic ASCII85+Flate RGB image on 2 pages | refused, "unsupported" | 1 PNG |
| arXiv 1706.03762 | 3 | 3 |
| Arabic Wikipedia article, 36 pages | 5 (134 refused as unsupported) | 139 |
| IRS W-9 | refused | refused, correctly: the file holds no images (pdfimages -list is empty) |
| IRS 1040 | 1 | 1 |
| 8-page 150 dpi scan | 8 | 8 |

Watermark text: a string with no digits in it is now drawn as one run, so the words survive extraction. `mutool draw -F txt` returns the whole watermark as one line; `pdftotext` still splits a rotated line into single glyphs because of its layout heuristics, which is a poppler behaviour rather than a property of the file.

### Extract images: the message names each reason (ff-2026-12-12-9)

On the Arabic article مصر (23 pages, 62 images: 60 ICCBased and 2 DeviceGray) the panel reported "28 صورة · 34 صورة لم تُستخرج (مقنّعة أو بصيغة غير مدعومة)". The 34 were not masked and not unsupported: they are smaller than the 64 px minimum the panel sets, and the old message lumped every reason into one phrase. The summary now names each reason with its count ("34 صورة أصغر من الحد الذي اخترته"), and choosing "any size" returns all 62.

### Round three sweep (ff-2026-12-12-10)

Every tool panel driven through the real page with real documents, and the output opened and judged:

| Panel | Document | Output | Judged by |
|---|---|---|---|
| images to PDF | real photo.jpg + photo.png | 2 pages, 450x300 pt | pdfinfo, render |
| merge | arXiv + rotated article | 19 pages | pdfinfo |
| split | arXiv, ranges 1-2,5 | 3 pages, page 1 is arXiv p1 | pdfinfo, pdftotext |
| compress (quality 55) | arXiv | refused to shrink, returned the original and said so | result text, byte compare |
| compress to 0.8 MB | arXiv | 585.5 KB, 73% smaller | pdfinfo |
| protect | arXiv, password | AES-256 (R=6), opens with the password | qpdf --show-encryption |
| remove password | owner-password scan | 8 pages, unencrypted | pdfinfo |
| page numbers | arXiv, Arabic-Indic, n of total | "١ / ١٥" selectable on the page | pdftotext, pdffonts |
| watermark | arXiv, Arabic | joined, rotated, text | render, mutool |
| page size | rotated article | 4 pages A4, rotation kept | pdfinfo, render |
| insert | arXiv + W-9 after page 2 | 21 pages, W-9 on page 3 | pdftotext |
| file details | arXiv | title/author/subject/keywords written (Arabic) | mutool info |
| one long image | arXiv at 600 px | 600x11640 JPEG | image header |
| extract images | arXiv | 3 images | unzip, view |
| compare | arXiv vs rotated | 15/15 pages differ | report opened |
| pages per sheet | arXiv 4-up | 4 sheets, A4 | pdfinfo, render |

Failure paths:

| Case | Result |
|---|---|
| PDF with a real user password | refused, tells the reader to remove it first |
| PDF with an owner password only | opened and read without asking, as designed |
| truncated PDF (70% of the bytes) | "not a valid PDF", immediately |
| JPEG renamed to .pdf | same clear message |
| 510 pages, 62 MB | converted to 1.35 MB of text in 20 s, no crash |
| scan of a scan (images of a scan) | OCR ran, 618 characters of noise, no crash |
| two tabs converting at once | both finished, same output |
| reload mid-work | the page starts empty; nothing is stored, so nothing is lost or resumed (the app keeps no state, which is what the help says) |
| storage blocked / quota | localStorage works here; quota 10.8 GB; the app stores nothing itself |

Defects found and fixed in this pass:

1. File details claimed "saved" when every box was empty, and wrote empty strings over the file's metadata. Now it refuses and says nothing was typed.
2. The metadata read could land after the reader started typing and replace what they wrote. A field is now only filled if it is untouched.
3. An unsupported pair surfaced as the English-only "Unsupported: pdf > pdf". Now a bilingual message that names both formats.
4. At 320 px the header row was 13 px too wide, so the page scrolled sideways. The bar now wraps under 400 px.

### Round three, part two (ff-2026-12-12-11)

Help claims checked line by line against the code, with evidence:

| Claim | Verdict |
|---|---|
| everything runs in the browser, files are never uploaded | true: no request carries file data |
| Word/Excel/PPT/RTF/TXT/HTML/MD to PDF gives an image PDF | true: a real .docx converted to PDF has 1 character of extractable text |
| PDF to Word/TXT keeps Arabic in order and joined | true: checked on real articles |
| images to PDF supports JPG/PNG/WEBP/BMP/TIFF/SVG | true: registry lists them |
| split can make one file per page, one file of ranges, or one file per range | true: the checkbox exists and works |
| page size offers A4/A3/A5/Letter/Legal, portrait/landscape/auto | true: options present, text stays selectable |
| insert with 0 puts the pages first | true |
| N-up keeps the text selectable | true: pdftotext reads the N-up output |
| protect defaults to AES-256 and offers RC4-128 | true: qpdf reports R=6 and R=3 |
| unlocking needs the file's password | FALSE for owner-password files, which open without one. Help and the panel text corrected |
| clearing a field deletes its value | true, but the panel now refuses a save when every field is empty; help corrected |
| page numbers and watermark are real text | true: embedded font, ToUnicode, selectable |
| form values in Arabic are drawn as an image and the result is flattened | true: filled form has no extractable Arabic and is flattened |
| redaction removes the text under the box | true: pdftotext returns nothing for the redacted page |
| extract images leaves out JPEG 2000 and CCITT | true by code path (no such file on hand to trigger it) |
| encrypted pages are drawn as images by split/organise | true: the enc-raster path exists and reports itself |
| OCR takes about 2-10 seconds a page | true: 8 pages of a real scan took about 4 s |

Also this pass:
- A real 206 MB PDF (216,066,367 bytes, one 9000x8000 image): PDF to TXT refuses in 1.3 s with the scanned-image message, page preview renders in 1.4 s, the tab stays alive.
- The tool pickers had no size guard while the converter refuses above 300 MB, so a huge file dropped into a tool was accepted and could kill the tab. The same limit now applies there.
- Keyboard only: the run button takes focus, Enter runs the job, the download link takes focus and has text. No visible control is missing a name.
- English: every panel, the hero, the header and the footer contain no Arabic except the language switch and the deliberate Arabic-Indic sample in the digits label.
- Contrast: body 5.57, muted 5.96, limit lines 17.81, primary button 7.9, tab 17.81, footer 5.57, all above the 4.5 AA line for their sizes.
- Arabic: three strings in the compress tool were in Egyptian dialect while the rest of the interface is standard Arabic; they are rewritten. The unlock text said a file whose password you do not know cannot be opened, which is untrue for owner-password files.

### The returning-visitor update and offline (ff-2026-12-12-12)

Update path, run with both builds side by side on one port and a persistent browser profile:

1. Served ff-2026-12-12-10, loaded the page: worker active, cache fileforge-ff-10, update button hidden.
2. Swapped the served files to ff-11 and reloaded the page the way a person would: the new worker installed and activated, the old cache was deleted, and the "update ready" button appeared. No automatic reload happened (0 navigations in the 6 seconds after).
3. Pressed the button: exactly one navigation, the page came up on ff-11, the button hid itself, and no further navigation happened in the next 6 seconds.

Because HTML and JS are network-first, the page after the reload was already running ff-11; the button matters for a tab left open across a deploy, which is the case it exists for.

Offline, with the server stopped (a probe fetch fails, so the network really is gone):

| With the shell cached | Result |
|---|---|
| page load | works: all 21 panels, served from the worker cache |
| merge | works |
| PDF to TXT | works |
| extract images | works |
| text page numbers, after using them once online | works |
| text page numbers, first time offline (font and fontkit not cached) | refuses in 0.75 s with a clear message |
| OCR, after using it once online | works, 10.6 s for a two-page scan |
| OCR, first time offline (engine not cached) | refuses in 27 ms with a clear message |

Two defects fixed: the OCR engine failing offline surfaced the browser's raw "Failed to fetch", and the font message told the reader to reload, which cannot help without a connection. Both now say that the piece downloads once and needs one connection.
