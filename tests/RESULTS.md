# Verification results (2026-12-05)

Every conversion below ran in headless Chrome 157 through `FF.convert` on the real files in `tests/samples`. Outputs were then checked with outside tools (pdftotext, LibreOffice, Pillow, Chrome rendering, JSON/CSV parsers), not only by file size.

Run: `python3 -m http.server 8123` in the repo root, then `NODE_PATH=<puppeteer-core> node tests/run.js tests/jobs.json`.

Not tested: real phones, Safari and Firefox (WEBP encoding does not work in Safari and the tool says so), files over a few MB, password-protected PDFs, scanned PDFs (they have no text and fail with a clear message), .doc (old Word) files.

## Raw run log
```
OK   ar-chrome.pdf > txt -> ar-chrome.txt 572 text/plain;charset=utf-8  325ms
OK   ar-chrome.pdf > docx -> ar-chrome.docx 1491 application/vnd.openxmlformats-officedocument.wordprocessingml.document  240ms
OK   ar-chrome.pdf > png -> ar-chrome-png.zip 151237 application/zip 2 pages 277ms
OK   ar-chrome.pdf > jpg -> ar-chrome-jpg.zip 88632 application/zip 2 pages 264ms
OK   ar-word.pdf > txt -> ar-word.txt 484 text/plain;charset=utf-8  214ms
OK   ar-word.pdf > docx -> ar-word.docx 1420 application/vnd.openxmlformats-officedocument.wordprocessingml.document  213ms
OK   en-chrome.pdf > txt -> en-chrome.txt 158 text/plain;charset=utf-8  198ms
OK   en-chrome.pdf > docx -> en-chrome.docx 1191 application/vnd.openxmlformats-officedocument.wordprocessingml.document  230ms
OK   en-chrome.pdf > png -> en-chrome-png.zip 119082 application/zip 2 pages 242ms
OK   ar.docx > pdf -> ar.pdf 57561 application/pdf pdf-raster 238ms
OK   ar.docx > txt -> ar.txt 494 text/plain;charset=utf-8  120ms
OK   ar.docx > html -> ar.html 1166 text/html;charset=utf-8  123ms
OK   en.docx > pdf -> en.pdf 28938 application/pdf pdf-raster 148ms
OK   en.docx > txt -> en.txt 84 text/plain;charset=utf-8  114ms
OK   en.docx > html -> en.html 547 text/html;charset=utf-8  118ms
OK   multi.xlsx > csv -> multi-csv.zip 426 application/zip 2 sheets 49ms
OK   multi.xlsx > json -> multi.json 408 application/json;charset=utf-8  12ms
OK   multi.xls > csv -> multi-csv.zip 426 application/zip 2 sheets 14ms
OK   multi.xls > json -> multi.json 408 application/json;charset=utf-8  7ms
OK   single.xlsx > csv -> single.csv 40 text/csv;charset=utf-8  15ms
OK   single.xlsx > json -> single.json 106 application/json;charset=utf-8  9ms
OK   photo.png > png -> photo-compressed.png 375791 image/png  33ms
OK   photo.png > jpg -> photo.jpg 44040 image/jpeg  14ms
OK   photo.png > webp -> photo.webp 40548 image/webp  41ms
OK   photo.png > bmp -> photo.bmp 720054 image/bmp  39ms
OK   photo.png > svg -> photo.svg 501300 image/svg+xml svg-embed 38ms
OK   photo.jpg > png -> photo.png 523560 image/png  37ms
OK   photo.jpg > jpg -> photo-compressed.jpg 44140 image/jpeg  13ms
OK   photo.jpg > webp -> photo.webp 39804 image/webp  40ms
OK   photo.jpg > bmp -> photo.bmp 720054 image/bmp  33ms
OK   photo.jpg > svg -> photo.svg 698324 image/svg+xml svg-embed 55ms
OK   photo.webp > png -> photo.png 481751 image/png  49ms
OK   photo.webp > jpg -> photo.jpg 43759 image/jpeg  16ms
OK   photo.webp > webp -> photo-compressed.webp 41228 image/webp  42ms
OK   photo.webp > bmp -> photo.bmp 720054 image/bmp  39ms
OK   photo.webp > svg -> photo.svg 642580 image/svg+xml svg-embed 46ms
OK   photo.bmp > png -> photo.png 375791 image/png  33ms
OK   photo.bmp > jpg -> photo.jpg 44040 image/jpeg  13ms
OK   photo.bmp > webp -> photo.webp 40548 image/webp  41ms
OK   photo.bmp > svg -> photo.svg 501300 image/svg+xml svg-embed 39ms
OK   icon.svg > png -> icon.png 3434 image/png  12ms
OK   icon.svg > jpg -> icon.jpg 2115 image/jpeg  7ms
OK   icon.svg > webp -> icon.webp 1474 image/webp  21ms
OK   icon.svg > bmp -> icon.bmp 72054 image/bmp  14ms
OK   transparent.png > png -> transparent-compressed.png 3104 image/png  8ms
OK   transparent.png > jpg -> transparent.jpg 3510 image/jpeg  7ms
OK   transparent.png > webp -> transparent.webp 2172 image/webp  11ms
OK   transparent.png > bmp -> transparent.bmp 180054 image/bmp  11ms
OK   transparent.png > svg -> transparent.svg 4384 image/svg+xml svg-embed 7ms
OK   sample.txt > md -> sample.md 93 text/markdown;charset=utf-8  5ms
OK   sample.txt > html -> sample.html 555 text/html;charset=utf-8  4ms
OK   sample.txt > json -> sample.json 135 application/json;charset=utf-8  3ms
OK   sample.txt > csv -> sample.csv 99 text/csv;charset=utf-8  4ms
OK   sample.md > txt -> sample.txt 137 text/plain;charset=utf-8  30ms
OK   sample.md > html -> sample.html 759 text/html;charset=utf-8  4ms
OK   sample.md > json -> sample.json 362 application/json;charset=utf-8  5ms
OK   sample.md > csv -> sample.csv 210 text/csv;charset=utf-8  3ms
OK   sample.html > txt -> sample.txt 104 text/plain;charset=utf-8  6ms
OK   sample.html > md -> sample.md 153 text/markdown;charset=utf-8  4ms
OK   sample.html > json -> sample.json 456 application/json;charset=utf-8  4ms
OK   sample.html > csv -> sample.csv 37 text/csv;charset=utf-8  4ms
OK   sample.json > txt -> sample.txt 142 text/plain;charset=utf-8  6ms
OK   sample.json > md -> sample.md 98 text/markdown;charset=utf-8  7ms
OK   sample.json > html -> sample.html 591 text/html;charset=utf-8  4ms
OK   sample.json > csv -> sample.csv 58 text/csv;charset=utf-8  4ms
OK   sample.csv > txt -> sample.txt 59 text/plain;charset=utf-8  5ms
OK   sample.csv > md -> sample.md 103 text/markdown;charset=utf-8  3ms
OK   sample.csv > html -> sample.html 601 text/html;charset=utf-8  4ms
OK   sample.csv > json -> sample.json 148 application/json;charset=utf-8  3ms
```
