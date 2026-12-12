const puppeteer = require('puppeteer-core');
const fs = require('fs');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/tests/harness.html');
  const out = await p.evaluate(async () => {
    const get = async (u, n) => new File([await (await fetch(u)).blob()], n);
    const b64 = async blob => { const ab = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192)); return btoa(s); };
    const res = {};
    const arx = await get('/out-real/arxiv.pdf', 'arxiv.pdf');
    try { const r = await FF.tools.protectPdf(arx, { password: 'Test1234', level: 'rc4' }); res.rc4 = { size: r.blob.size, b64: await b64(r.blob) }; } catch (e) { res.rc4 = { err: String(e.message) }; }
    const w9 = await get('/out-real/w9.pdf', 'w9.pdf');
    try { const r = await FF.tools.insertPages(arx, w9, { after: 0 }); res.insert0 = { pages: r.pages, b64: await b64(r.blob) }; } catch (e) { res.insert0 = { err: String(e.message) }; }
    try { const d = await get('/tests/samples/ar.docx', 'ar.docx'); const r = await FF.convert(d, 'pdf', {}); res.docx = { size: r.blob.size, b64: await b64(r.blob) }; } catch (e) { res.docx = { err: String(e.message) }; }
    try {
      const form = await get('/tests/samples/form.pdf', 'form.pdf');
      const flds = await FF.tools.formFields(form);
      const vals = {};
      flds.fields.forEach(f => { if (f.type === 'text' && vals[f.name] === undefined) vals[f.name] = 'سامي جو'; });
      const r = await FF.tools.fillForm(form, { values: vals });
      res.forms = { filled: r.filled, drawn: (r.drawn || []).length, flattened: !!r.flattened, b64: await b64(r.blob) };
    } catch (e) { res.forms = { err: String(e.message) }; }
    return res;
  });
  const save = (name, d) => { if (d && d.b64) { fs.writeFileSync('/tmp/claims-' + name, Buffer.from(d.b64, 'base64')); delete d.b64; } };
  save('rc4.pdf', out.rc4); save('insert0.pdf', out.insert0); save('docx.pdf', out.docx); save('forms.pdf', out.forms);
  console.log(JSON.stringify(out));
  await b.close();
})();
