// The returning-visitor update: serve ff-10, let the worker settle, swap the files to ff-11,
// reload the way a person would, and watch exactly what happens.
const puppeteer = require('puppeteer-core');
const { spawn } = require('child_process');
const fs = require('fs');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const PORT = 8130;

let srv = null;
function serve(dir) {
  return new Promise(res => {
    if (srv) { try { srv.kill('SIGKILL'); } catch (e) {} srv = null; }
    srv = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: dir, stdio: 'ignore' });
    setTimeout(res, 900);
  });
}

(async () => {
  await serve('/tmp/ff10');
  const b = await puppeteer.launch({
    executablePath: '/usr/bin/google-chrome',
    headless: 'new',
    userDataDir: '/tmp/ffprofile',
    args: ['--no-sandbox', '--disable-gpu'],
  });
  const p = await b.newPage();
  const navs = [];
  p.on('framenavigated', f => { if (f === p.mainFrame()) navs.push(Date.now()); });
  p.on('pageerror', e => console.log('PAGEERR', e.message));

  const state = async () => p.evaluate(async () => {
    const regs = await navigator.serviceWorker.getRegistrations();
    let swv = 'none';
    try { const r = await fetch('sw.js', { cache: 'no-store' }); const t = await r.text(); const m = t.match(/VERSION = '([^']+)'/); swv = m ? m[1] : '?'; } catch (e) { swv = 'fetch-failed'; }
    const keys = await caches.keys();
    const btn = document.getElementById('updBtn');
    return {
      servedSw: swv,
      controller: navigator.serviceWorker.controller ? 'yes' : 'no',
      regs: regs.map(r => (r.active ? 'active' : r.installing ? 'installing' : r.waiting ? 'waiting' : '?')),
      caches: keys,
      updateBtn: btn ? (btn.style.display === 'none' ? 'hidden' : 'VISIBLE') : 'missing',
    };
  });

  await p.goto('http://localhost:' + PORT + '/index.html', { waitUntil: 'networkidle2' });
  // let the worker install, activate and cache the shell
  for (let i = 0; i < 30; i++) {
    await sleep(500);
    const s = await state();
    if (s.controller === 'yes' && s.caches.length) break;
  }
  console.log('after first visit (ff-10):', JSON.stringify(await state()));

  // ---- swap the served files to ff-11, then reload like a person ----
  await serve('/tmp/ff');
  const before = navs.length;
  await p.reload({ waitUntil: 'networkidle2' });
  console.log('reload 1 done, navigations so far:', navs.length - before + 1);
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    const s = await state();
    if (s.updateBtn === 'VISIBLE') break;
  }
  const afterReload = await state();
  console.log('after reload with new files:', JSON.stringify(afterReload));
  const navsAfterReload = navs.length;

  // watch for a spontaneous second reload / loop for 6 seconds
  await sleep(6000);
  const loopCheck = { extraNavigations: navs.length - navsAfterReload, state: await state() };
  console.log('spontaneous reloads after the first:', JSON.stringify(loopCheck));

  // press the button like a person
  const pressed = await p.evaluate(() => {
    const btn = document.getElementById('updBtn');
    if (!btn || btn.style.display === 'none') return false;
    btn.click();
    return true;
  });
  await sleep(4000);
  const afterPress = await state();
  const navsAfterPress = navs.length;
  console.log('button pressed:', pressed, 'state:', JSON.stringify(afterPress));
  await sleep(6000);
  console.log('after pressing, extra navigations (loop?):', navs.length - navsAfterPress, JSON.stringify(await state()));
  console.log('total navigations seen:', navs.length);

  await b.close();
  try { srv.kill('SIGKILL'); } catch (e) {}
})();
