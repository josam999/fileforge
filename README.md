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
| TXT | PDF |
| PowerPoint (.pptx) | PDF (one page per slide, the slide's own size) |
| TIFF (.tif/.tiff), single or multi-page | PDF, PNG, JPG (multi-page images arrive as a ZIP), OCR to TXT or Word |
| OpenDocument Text (.odt) and Rich Text (.rtf) | PDF, TXT |

No video and no audio.

## PDF tools / أدوات PDF

Five tools that work on PDFs directly, in a separate section of the page:

| Tool | What it does |
|---|---|
| صور إلى PDF / Images to PDF | Pick several images, see the order they will appear, reorder or remove them, choose image quality, get one PDF. One image per page. |
| دمج PDF / Merge | Add several PDFs, put them in the order you want, get one file. Text from normal PDFs stays selectable. |
| تقسيم PDF / Split | Type page ranges (1-3,5,8) to take those pages into one file, tick "one file per range" to get a separate file for each range, or take one file per page. More than one output arrives as a ZIP. |
| ضغط PDF / Compress | Redraws the pages as images at a chosen quality (30-90). Always shows the size before and after. |
| حماية بكلمة سر / Password protect | Type a password; the new PDF asks for it when opened. Real encryption, done in the browser: AES-256 by default, RC4-128 if you need a very old reader. |
| إزالة كلمة السر / Remove password | Type the password you already know and get an unlocked copy. |
| ترقيم الصفحات / Page numbers | Numbers on every page, top or bottom, left, centre or right, with a starting number, three styles, and Arabic-Indic digits if wanted. |
| علامة مائية / Watermark | Your text drawn diagonally across every page, with adjustable opacity and size. |
| ترتيب الصفحات / Organize pages | See every page as a thumbnail, delete it, rotate it 90 degrees either way, or drag it to a new position, then download the new PDF. Thumbnails are drawn only as they scroll into view. |
| التوقيع على PDF / Sign a PDF | Type your name and pick one of three styles, or draw with a finger or mouse. The page preview shows the signature box: drag it to move it, drag the blue dot to resize it, change pages with the buttons. Arabic names are drawn on a canvas so they shape and join correctly; the signature is a transparent PNG placed on the page at its own proportions (never stretched). |
| تعبئة نماذج PDF / Fill PDF forms | Reads the real AcroForm fields and shows each one as an input: text, multiline text, checkbox, radio, dropdown, list. Values are written with pdf-lib, the form is flattened, and the filled copy downloads. A file with no fields says so plainly in Arabic and English instead of producing an empty copy. |
| قص الصفحات / Crop pages | Drag a box over the part of the page to keep, then crop the page on screen or every page. CropBox and MediaBox move together, so print dialogs agree with the screen; the content stream is untouched, so text stays selectable and the file shrinks. |
| مقاس الصفحة / Page size | A4, A3, A5, Letter or Legal, portrait, landscape or following each page, with an optional margin. Each page is embedded as a form XObject and scaled onto the new sheet, so text and vectors survive; pages whose own `/Rotate` is 90/180/270 are turned back correctly. |
| إدراج صفحات / Insert pages | Insert the pages of a second PDF after any page of the first (0 puts them at the start). |
| بيانات الملف / File details | Read and edit title, author, subject and keywords. Arabic values are stored as UTF-16 in the document information dictionary. |
| الفهرس / Bookmarks | Lists the file's bookmarks (read through pdf.js), and writes them back with pdf-lib's low-level objects: title, page, nesting, sibling links. Saving rebuilds the outline. |
| تقسيم حسب الفهرس / Split by bookmarks | One file per chapter, named after the bookmark, from each bookmark to the page before the next. |
| صورة واحدة طويلة / One long image | All pages stacked into one JPG or PNG at a chosen width. Capped at about 12 megapixels so a phone keeps its memory. |
| استخراج الصور / Extract images | Walks each page's XObject resources: JPEG passes through untouched, Flate images are inflated (with PNG and TIFF prediction handled) and re-encoded as PNG. Masked, JPEG 2000 and CCITT images are skipped and counted. |
| حجب المحتوى / Redact | Marks areas on a page and really removes what is under them: the page is drawn at up to 1800 px, the areas are filled black, and the original page is dropped, so the text cannot be extracted again. Pages that are not marked are copied untouched. |
| ضغط إلى حجم / Compress to a size | Type a target in MB; up to eight render passes walk from 1600 px / q70 down to 600 px / q25 and stop at the first result under the target. If none fits, it returns the smallest and says so. |
| عدة صفحات في ورقة / Pages per sheet | Two or four source pages on one sheet, A4/A3/Letter, with the same form-XObject embedding the page-size tool uses (its own copy of the rotation maths, so the page-size path is untouched). Text stays selectable. |
| مقارنة ملفين / Compare two PDFs | Draws both documents at 420 px wide and compares every pixel, then writes a self-contained HTML report with the change percentage per page and both thumbnails for the changed pages. |

Compress measured on real files: the user's scanned PDF went from 495.4 KB to 236.8 KB (52% smaller); a small 2-page Arabic text PDF went from 26.0 KB to 41.0 KB (58% bigger). It wins on scans and loses on small text PDFs, and the page says so instead of promising a reduction.

Encrypted PDFs (the user's own book is one: RC4, copy disabled) are decrypted by the browser's PDF renderer and redrawn page by page, because the PDF writer library copies encrypted bytes without decrypting them and would produce blank pages. Those pages arrive as images, so their text is not selectable; the result row says so.

## Known limits (stated plainly in the UI too)

- OCR: reading text from images and scans is the heaviest thing here. After about twenty OCR runs in one session the engine can stop responding and the page needs a reload; ordinary use (a few runs) is unaffected.
- Arabic PDF text: plain Arabic comes out in the right order with connected letters. Lines mixing Arabic with English, digits and punctuation can still be wrong. PDF to Word keeps structure, not looks: lines of a paragraph are joined, headings (by font size and bold) become Word headings, bullet and numbered lists become real lists, RTL paragraphs stay right-aligned and LTR ones left-aligned, and two-column pages are read column by column. Tables are rebuilt only when the columns are clearly spaced. Images, exact fonts, colors and page layout are not kept; heading and paragraph detection is a heuristic and can be wrong on unusual layouts. TXT output has no structure.
- PDF to Excel: finds tables with clearly spaced columns (3+ rows), one sheet per table named `Page N - Table M`, header row kept as row 1, plain numbers stored as numbers (Arabic-Indic digits, thousands commas and percentages understood; values with leading zeros stay text), dates only when clearly dates (yyyy-mm-dd, or d/m/yyyy when the column shows which part is the day; ambiguous ones stay text). Arabic tables get a right-to-left sheet so the first column is on the right as in the PDF. Pages with no table are listed in the result and never produce an empty sheet; a PDF with no table at all is refused. Limits: merged cells are not merged (the text lands in the first cell), tables with tight columns or no spacing are missed, borderless layouts are guessed from spacing only, scanned PDFs need OCR first and are refused.
- Scanned PDFs have no text layer. They are detected before conversion and refused with a clear message plus an OCR button, never turned into an empty document.
- OCR (tesseract.js, Arabic + English): roughly 2-10 seconds per page on a phone, so a 277-page book takes a long time. It runs page by page with a progress bar, a cancel button and no memory growth (measured: 2-9 MB heap over 19 pages of a 277-page file). Arabic OCR is imperfect: body text is usable, but headings and names can come out wrong, so the text needs a human check. Arabic-Indic numerals (٠١٢٣٤٥٦٧٨٩) are not read at all: the bundled Arabic model has no character for ٢ to ٩, so they come out as Latin letters or a wrong digit, and any number has to be checked against the page. Table cells are the weakest part: in tests at 200 dpi the rows were dropped or the header came out garbled, so treat OCR of a table as a starting point, not a copy of the numbers. The engine (about 13 MB of WASM and language data) is downloaded only the first time someone uses OCR.
- Word to PDF: pages are rendered as images, so the text in the PDF is not selectable. Arabic renders correctly because the browser draws it. Tables keep the column widths stored in the file and a right-to-left Word table stays right-to-left and sits at the right margin.
- Raster to SVG embeds the bitmap in an SVG. It does not trace vectors.
- Compress always redraws pages as images: text stops being selectable, and small text PDFs get bigger. Merge and split of an encrypted PDF also turn its pages into images.
- A 277-page book takes minutes to merge or compress on a phone, because every page is rendered one at a time.
- Large files can be slow on a weak phone. Everything loads lazily, so only the library for the chosen conversion is downloaded.
- Sign a PDF: the signature is an image on the page, so every viewer shows it, but it is not a certified digital signature and it does not protect the file from edits. Typed Arabic signatures wait for the Tajawal font before measuring the canvas, otherwise the last letter is clipped (found and fixed while testing).
- Fill PDF forms: PDF form fields cannot carry shaped Arabic. English values go into the real fields; Arabic values are drawn over the field as an image and the form is flattened, so the fields cannot be edited afterwards. Fields drawn inside a scanned page or an image cannot be filled. pdf-lib's flatten leaves the output with a few invalid cross-reference entries that poppler reports as syntax errors while still rendering every page correctly; qpdf checks the same file and finds no syntax or stream errors, and pdf.js/Chrome open it normally.
- Encrypted PDFs (owner password, empty user password: the common case for scans bought or downloaded from a site): every pdf-lib tool used to load the file with pdf-lib's ignoreEncryption and save it again, which copied encrypted bytes as they were and produced a corrupt file, and the page count came back wrong. Files are now detected as encrypted on load and decrypted in the browser with the empty user password before any editing, so numbering, watermark, signing and form filling work and the output is a normal unencrypted PDF. A file that needs a real user password is refused with a bilingual message that points to the Remove password tool, and a document that cannot be parsed is refused instead of reporting one page. Found on the user's own 277-page scan (RC4, no-print/no-copy), which reported one page and ignored numbering and watermarks.
- Crop: the box is stored as a fraction of the page, so cropping an already cropped page uses the area the reader sees and never adds the offset twice. MediaBox follows CropBox because most print dialogs ignore CropBox.
- Page size: pages keep their proportions and are never stretched, so a page with an unusual shape can leave white space on one side. A file that needs a real password cannot be resized until it is unlocked.
- Insert pages and file details: both refuse a file that needs a password, and clearing a metadata box removes that value from the file.
- Bookmarks: saving rewrites the whole outline, so an existing outline can come back flat or slightly rearranged even though the order follows the list. Bookmark titles are file content and are sanitised before they become ZIP entry names.
- One long image: drawn at screen resolution, so its text is not selectable; the pixel ceiling refuses a file that would not fit rather than crashing the tab.
- Extract images: masked images, JPEG 2000 and CCITT are left out and counted. A PDF with no images says so instead of producing an empty file.
- Redact: the honest cost is that a redacted page becomes an image, so the rest of that page's text is no longer selectable. It is stated in the UI and in help.html. Covering text with a box on a live page would leave the text extractable, which is why the page is redrawn instead.
- Pages per sheet: scaling shrinks the type, so a document already set in very small type can become hard to read in print. The last sheet can be partly empty. An encrypted file that needs a password is refused until it is unlocked.
- Compare: the check is visual, so a font or background change counts as a change; the report embeds page pictures, so it should be kept somewhere private.
- Help page: a separate help.html (linked from the header) explains every tool and its limits in Arabic and English, so the home page stays light for a weak phone.


## Security

- A Content Security Policy is set on every page: scripts and styles only from this origin (plus the analytics counter the site already used), images from `data:`/`blob:`, no `object`, no `base`, no form posts. It is a second lock behind the code: an injected inline handler is blocked even if a sanitiser ever misses one.
- Anything that came out of a document is cleaned before it reaches the page or a generated file: `script`, `style`, `iframe`, `object`, `embed`, `link`, `meta`, `base`, `form`, `svg` are dropped, every `on*` attribute is removed, and `javascript:`/`vbscript:`/`data:text/html` URLs are stripped. Applied to Word output, to HTML input before it is measured, to Markdown before it becomes an HTML file, and to plain text extraction.
- pdf.js runs with `isEvalSupported: false`, so a PDF cannot push the renderer into evaluating generated code.
- ZIP entry names and download names are sanitised at the choke point: path separators, control characters and leading dots are removed, and duplicate names get a suffix instead of overwriting each other. A bookmark title such as `../../evil` becomes `evil`.
- Compare refuses more than 150 pages, the long image has a pixel ceiling, compress-to-size stops after eight passes, and a file over 300 MB is refused with a message instead of killing the tab.
- PDF JavaScript, launch actions and embedded files are never executed: the app only reads page content, and it never renders annotations or links.
- Verified in the test harness: a hostile HTML file with `onclick`, `onerror`, an inline `script` and a `javascript:` link converts without running anything (`window.__pwned` stays unset) and its Markdown counterpart produces an HTML file with no `script`, no `onerror` and no `javascript:` URL.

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


## PowerPoint to PDF

Read straight from the .pptx file (it is a ZIP of XML): slide order from the presentation part, the real slide size from `p:sldSz` (a 16:9 deck stays 16:9, a 4:3 deck stays 4:3, never forced to A4), then for each slide the shapes, pictures, tables and charts in their real positions.

Carried over: text boxes and placeholders with their geometry taken from the slide, then the layout, then the master (so placeholders with no position of their own still land where PowerPoint puts them); font size, bold, italic, underline, colour including theme tints; paragraph alignment and right-to-left paragraphs; bullets (from the paragraph, the layout list style, or the master's body style); solid fills and outlines on rectangles, rounded rectangles, ellipses and lines; pictures (JPEG, PNG, GIF, WebP, SVG); tables with column widths, header rows and right-to-left column order; and bar, column, line, area and pie charts, which are redrawn from the chart's own cached numbers.

Not carried over, and named in the result note: SmartArt and diagrams, embedded video and audio, animations and transitions, speaker notes, 3-D and gradient fills, shadows, word art, and unusual shape types. Charts are redrawn simply: the values and categories are right, the styling is not PowerPoint's. Slides are drawn as images, so the text in the PDF cannot be selected, and the fonts are the device's fonts, so spacing can differ slightly from PowerPoint.

## Password protect and remove

Protecting writes a real encrypted PDF using the PDF Standard Security Handler, with two choices:

- **AES-256 (revision 6), the default.** The strongest encryption PDF has, and what every modern reader (Chrome, Edge, Firefox, Acrobat, Preview, Adobe Reader, Foxit, phone viewers) opens. The file key is random 32 bytes; the password only unlocks it, and the owner password is kept separately.
- **RC4-128 (revision 3).** The older scheme, offered only for a very old device or program. It opens everywhere, and it is weaker; the page says so in Arabic and English when it is chosen.

The file asks for the password in any reader; without it the pages cannot be read. The password is never stored or sent anywhere, and the page says so: whoever loses it cannot open the file.

Removing a password works on both schemes (it reads RC4 40/128, AES-128, AES-256 revisions 5 and 6), and only when you know it. The site never guesses, never tries a list of common passwords and never brute-forces: a document whose password is unknown cannot be opened here, and the page says that plainly. It reads RC4 (40 and 128-bit), AES-128 (revision 4) and AES-256 (revisions 5 and 6), and writes a genuinely unencrypted file: the text stays text, the Arabic stays intact and nothing is redrawn as an image.

## Page numbers and watermark

Both are drawn on the real pages with a small canvas-rendered stamp, which is why Arabic works: the browser shapes the text and picks the font, instead of a PDF base font that has no Arabic in it.

Page numbers sit in the margin at the chosen corner or centre, 16 points in from the edge, so they do not sit on top of the text. Three styles (1, 1 / 10, - 1 -), any starting number, and Arabic-Indic digits (١، ٢، ٣) if you tick the box. The watermark is your text, drawn diagonally across the middle of every page in a light colour, with an opacity slider (5-60%) and a size slider (24-96); a long Arabic string shrinks to fit the page instead of running off it.

## TIFF, ODT and RTF

Browsers cannot open a TIFF in an image tag, so the file is read here instead: the strips, their compression and their colour layout are read from the TIFF itself and handed to the PDF renderer the browser already has. That covers what scanners and image editors actually write: uncompressed, LZW, PackBits, Deflate, CCITT G3 and CCITT G4 (the fax compression most scanned documents use), 1-bit, 8-bit grey, 16-bit grey, RGB, palette, and multi-page files. A multi-page TIFF becomes a multi-page PDF, or one image per page in a ZIP, and a scanned TIFF can go straight to text through OCR (page by page, with progress and a cancel button, the same as a scanned PDF).

ODT is read from `content.xml` inside the file: headings, paragraphs, bold and italic from the automatic styles, lists, tables with column spans and links, then rendered through the same path as HTML to PDF. RTF is read with its own parser: character escapes including `\uN` and code-page bytes (Arabic comes through correctly), bold, italic, underline, paragraph and line breaks, and the font, colour and style tables are skipped rather than printed. Both also give a clean TXT.

## Performance on a weak phone (measured, throttled)

Measured with the CPU throttled 6x and the network at 400 kbps with 400 ms latency, which is roughly a low-end Android on a weak connection:

| Case | Time |
|---|---|
| First load of the page (14 requests, 309 KB total) | 9.7 s |
| Word to PDF (Arabic, 1 page) | 1.0 s |
| Excel to PDF (Arabic, 1 sheet) | 1.0 s |
| PowerPoint to PDF (3 slides with a chart) | 0.49 s |
| TIFF (G4 scan) to PDF | 0.58 s |
| PNG to JPG | 0.07 s |
| ODT to TXT | 0.04 s |
| RTF to TXT | 0.04 s |
| Image OCR to TXT (engine included) | 2.0 s |
| TIFF (G4 scan) OCR to TXT | 2.2 s |
| 12 images to one PDF | 0.07 s |
| The same Word file to PDF six times in a row | 0.20-0.24 s each, 53,852 bytes every time |

A bulk run of 418 conversions (185 different input-to-target combinations over 40 real files, three rounds of the same 20 files back to back, three batches of 12 images at once, 20 files converted in parallel, and the malformed-input cases) finished with no unexpected failure. The only refusals were the correct ones: scanned PDFs asked for OCR instead of pretending to extract text, and an HTML file with no table refused to become a CSV. The same file converted three times gave a byte-identical result every time. Median conversion was 176 ms; OCR of a dense scan is the slowest case, a few seconds per page.

The first load is the slowest part, and most of those 9.7 seconds is the 400 ms latency multiplied by 14 requests. The libraries are loaded lazily, so opening the page does not pull the PDF renderer, the spreadsheet reader or the OCR engine; each comes down the first time a conversion needs it.

## Keywords

file converter online · PDF to Word · Word to PDF · Excel to CSV and JSON · PDF merge, split, compress, password, watermark, page numbers · OCR for Arabic and English · image converter (PNG, JPG, WEBP, BMP, TIFF, SVG) · no-upload file converter · offline file converter · محول ملفات · تحويل PDF إلى وورد

## More projects by the same developer

Everything here is free, runs in the browser or on your own machine, and is built by [josam999](https://github.com/josam999).

| Project | What it does | Try it |
| --- | --- | --- |
| **FrameForge** | Type a script, get a finished short video. One Go binary, runs on a phone in Termux. | [repo](https://github.com/josam999/frameforge) |
| **CVForge** | Free ATS-friendly CV builder: 24 templates, ATS score, job-ad keyword match, Word and PDF. | [live](https://josam999.github.io/cvforge/) |
| **FileForge** | Converts files inside the browser: PDF, Word, Excel, images, OCR, PDF tools. Nothing is uploaded. | [live](https://josam999.github.io/fileforge/) |
| **EngForge** | English course from zero to C2 for Arabic speakers, offline in the browser. | [live](https://josam999.github.io/EngForge/) |
| **FrenForge** | French course from zero to C2 for Arabic speakers, with recorded audio. | [live](https://josam999.github.io/FrenForge/) |
| **DownloadForge** | Paste a video link, get the file in any quality or audio only, with the real size of every option. | [live](https://josam999.github.io/DownloadForge/) |
