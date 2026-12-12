// Local engine checks on the real documents in /downloads/real.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const os = require('os');
const OUT = path.join(os.tmpdir(), 'fileforge-real');
fs.mkdirSync(OUT, { recursive: true });
const F = '/downloads/real';
const cases = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  p.on('pageerror', e => console.log('PAGEERR', e.message));
  await p.goto('http://localhost:8123/tests/harness.html');
  for (const c of cases) {
    const payload = fs.readFileSync(path.join(F, c.file)).toString('base64');
    const r = await p.evaluate(async (c, payload) => {
      const bin = atob(payload); const u8 = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
      const file = new File([u8], c.file);
      const b64 = async blob => { const ab = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192)); return btoa(s); };
      try {
        const res = await FF.tools[c.fn](file, c.opts || {});
        const out = { ok: true, name: res.name, size: res.blob.size, note: res.note };
        for (const k of ['pages','files','count','source','redacted','changed','hit','after','before']) if (res[k] !== undefined) out[k] = res[k];
        out.b64 = await b64(res.blob);
        return out;
      } catch (e) { return { ok: false, err: String(e.message || e) }; }
    }, c, payload);
    if (r.ok && r.b64) {
      const f = path.join(OUT, (c.id || c.fn) + '__' + r.name);
      fs.writeFileSync(f, Buffer.from(r.b64, 'base64'));
      delete r.b64;
      r.out = f;
    }
    console.log(r.ok ? 'OK  ' : 'FAIL', c.id || c.fn, '->', r.name || r.err, r.size || '', JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => !['name','size','out','ok'].includes(k)))).slice(0, 200));
  }
  await b.close();
})();
