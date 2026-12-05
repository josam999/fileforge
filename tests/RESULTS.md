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
