const puppeteer = require('puppeteer-core');
const fs = require('fs');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('https://josam999.github.io/fileforge/', { waitUntil: 'networkidle2' });
  const data = fs.readFileSync('/tmp/masr.pdf').toString('base64');
  const out = await p.evaluate(async (b64) => {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    const f = new File([arr], 'masr.pdf', { type: 'application/pdf' });
    const res = {};
    try { const r = await FF.tools.extractImages(f, { minSide: 0 }); res.count = r.count; res.skipped = r.skipped; res.size = r.blob.size; }
    catch (e) { res.err = String(e.message); }
    // what does this page's pdf-lib see for the first image's colour space?
    try {
      const buf = await f.arrayBuffer();
      const doc = await PDFLib.PDFDocument.load(new Uint8Array(buf), { ignoreEncryption: true });
      const ctx = doc.context;
      const N = PDFLib.PDFName.of.bind(PDFLib.PDFName);
      const page = doc.getPages()[0];
      const xo = page.node.Resources().get(N('XObject'));
      const d = xo instanceof PDFLib.PDFRef ? ctx.lookup(xo) : xo;
      const first = d.entries()[0];
      const st = ctx.lookup(first[1]);
      const dict = st.dict || st;
      const csRaw = dict.get(N('ColorSpace'));
      res.csRawType = csRaw && csRaw.constructor.name;
      const arr = csRaw instanceof PDFLib.PDFRef ? ctx.lookup(csRaw) : csRaw;
      res.arrType = arr && arr.constructor.name;
      if (arr && arr.asArray) {
        res.entries = arr.asArray().map(x => (x instanceof PDFLib.PDFRef ? 'ref' : String(x)));
        const icc = arr.asArray()[1];
        const iccObj = icc instanceof PDFLib.PDFRef ? ctx.lookup(icc) : icc;
        res.iccType = iccObj && iccObj.constructor.name;
        res.hasDict = !!(iccObj && iccObj.dict);
        res.N = iccObj && iccObj.dict ? String(iccObj.dict.get(N('N'))) : null;
      }
    } catch (e) { res.probeErr = String(e.message); }
    return res;
  }, data);
  console.log(JSON.stringify(out, null, 1));
  await b.close();
})();
