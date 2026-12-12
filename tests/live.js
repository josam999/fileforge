// End-to-end against the LIVE site: real files in, result bytes out, inspected afterwards.
const puppeteer = require('puppeteer-core');
const fs = require('fs');
const path = require('path');
const os = require('os');

const LIVE = 'https://josam999.github.io/fileforge/';
const FILES = '/downloads/real';
const OUT = path.join(os.tmpdir(), 'fileforge-live');
fs.mkdirSync(OUT, { recursive: true });

const cases = JSON.parse(fs.readFileSync(process.argv[2] || '/tmp/live-cases.json', 'utf8'));

function b64ToBlobInPage() {}

(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.setViewport({ width: 420, height: 900 });
  const errs = [];
  p.on('pageerror', e => errs.push('PAGEERR ' + e.message));
  p.on('console', m => { if (m.type() === 'error') errs.push('CONSOLE ' + m.text().slice(0, 160)); });

  await p.goto(LIVE, { waitUntil: 'networkidle2', timeout: 60000 });
  const version = await p.evaluate(async () => {
    const r = await fetch('/fileforge/sw.js'); const t = await r.text();
    const m = /VERSION = '([^']+)'/.exec(t); return m ? m[1] : 'unknown';
  });
  console.log('LIVE sw VERSION:', version);

  const rows = [];
  for (const c of cases) {
    await p.goto(LIVE, { waitUntil: 'networkidle2', timeout: 60000 });
    const bytes = fs.readFileSync(path.join(FILES, c.file));
    const payload = bytes.toString('base64');
    if (c.other && c.other.file) {
      c.other.b64 = fs.readFileSync(path.join(FILES, c.other.file)).toString('base64');
      c.other.name = c.other.file;
    }
    let res;
    const t0 = Date.now();
    try {
      if (c.kind === 'convert') {
        res = await p.evaluate(async (c, payload) => {
          const bin = atob(payload); const u8 = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          const file = new File([u8], c.file);
          const b64 = async blob => { const ab = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192)); return btoa(s); };
          try {
            const r = await FF.convert(file, c.to, c.opts || {});
            return { ok: true, name: r.name, size: r.blob.size, b64: await b64(r.blob) };
          } catch (e) { return { ok: false, err: String(e.message || e) }; }
        }, c, payload);
      } else {
        // pick the file in the real UI
        const prep = await p.evaluate(async (c, payload) => {
          const bin = atob(payload); const u8 = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
          const file = new File([u8], c.file);
          document.querySelector('.tab[data-tool="' + c.tab + '"]').click();
          const input = document.querySelector('#toolFile');
          const dt = new DataTransfer(); dt.items.add(file);
          input.files = dt.files; input.dispatchEvent(new Event('change', { bubbles: true }));
          if (c.other) {
            const of = new File([new Uint8Array(atob(c.other.b64).split('').map(x => x.charCodeAt(0)))], c.other.name);
            const dt2 = new DataTransfer(); dt2.items.add(of);
            const i2 = document.querySelector('#toolFile2');
            i2.files = dt2.files; i2.dispatchEvent(new Event('change', { bubbles: true }));
          }
          if (c.setup) { try { (new Function('return ' + c.setup))()(); } catch (e) {} }
          return { ok: true };
        }, c, payload);

        if (c.drag) {
          // wait for the page preview, then drag with real mouse events
          await p.waitForFunction(sel => { const el = document.querySelector(sel); if (!el) return false; const r = el.getBoundingClientRect(); return r.width > 50 && r.height > 100; }, { timeout: 30000 }, c.drag);
          const r = await p.evaluate(sel => { const b = document.querySelector(sel).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; }, c.drag);
          await p.evaluate(sel => document.querySelector(sel).scrollIntoView({ block: 'center' }), c.drag);
          const r2 = await p.evaluate(sel => { const b = document.querySelector(sel).getBoundingClientRect(); return { x: b.x, y: b.y, w: b.width, h: b.height }; }, c.drag);
          await p.mouse.move(r2.x + r2.w * 0.1, r2.y + r2.h * 0.05);
          await p.mouse.down();
          await p.mouse.move(r2.x + r2.w * 0.7, r2.y + r2.h * 0.12, { steps: 6 });
          await p.mouse.up();
        }
        await new Promise(r => setTimeout(r, c.wait || 1200));
        res = await p.evaluate(async (c) => {
          const b64 = async blob => { const ab = new Uint8Array(await blob.arrayBuffer()); let s = ''; for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192)); return btoa(s); };
          const btn = document.querySelector(c.btn || ('[data-run="' + c.tab + '"]'));
          if (!btn) return { ok: false, err: 'no button for ' + c.tab };
          if (btn.disabled) btn.disabled = false;
          btn.click();
          const box = document.querySelector('[data-res="' + c.tab + '"]');
          const t1 = Date.now();
          while (Date.now() - t1 < (c.timeout || 60000)) {
            const bad = box.querySelector('.bad');
            if (bad) return { ok: false, err: bad.textContent.trim() };
            const a = box.querySelector('a[download]');
            if (a) {
              const r = await fetch(a.href); const blob = await r.blob();
              const panel = document.querySelector('[data-panel="' + c.tab + '"]');
              const info = (panel ? panel.textContent.replace(/\s+/g, ' ').trim().slice(0, 160) : '') + ' || ' + box.textContent.replace(/\s+/g, ' ').trim().slice(0, 160);
              return { ok: true, name: a.getAttribute('download'), size: blob.size, b64: await b64(blob), ui: info };
            }
            await new Promise(r => setTimeout(r, 300));
          }
          return { ok: false, err: 'timeout' };
        }, c);
      }
    } catch (e) { res = { ok: false, err: String(e.message || e).slice(0, 200) }; }

    let file = null;
    if (res.ok && res.b64) {
      file = path.join(OUT, (c.id || c.file + '-' + (c.to || c.tab)) + '__' + res.name);
      fs.writeFileSync(file, Buffer.from(res.b64, 'base64'));
      delete res.b64;
    }
    const row = { id: c.id || (c.file + ' ' + (c.to || c.tab)), ...res, ms: Date.now() - t0, out: file };
    rows.push(row);
    console.log(res.ok ? 'OK  ' : 'FAIL', row.id, '->', res.name || res.err, res.size || '', row.ms + 'ms', res.ui ? '| ' + res.ui.slice(0, 90) : '');
  }
  fs.writeFileSync(path.join(OUT, 'rows.json'), JSON.stringify(rows, null, 1));
  console.log('ERRORS:', errs.length ? errs.slice(0, 6).join(' | ') : 'none');
  await b.close();
})();
