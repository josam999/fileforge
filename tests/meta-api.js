const puppeteer = require('puppeteer-core');
const fs = require('fs');
(async () => {
  const b = await puppeteer.launch({ executablePath: '/usr/bin/google-chrome', headless: 'new', args: ['--no-sandbox', '--disable-gpu'] });
  const p = await b.newPage();
  await p.goto('http://localhost:8123/tests/harness.html');
  const out = await p.evaluate(async () => {
    const f = new File([await (await fetch('/out-real/arxiv.pdf')).blob()], 'arxiv.pdf');
    const r = await FF.tools.setMeta(f, { title: 'عنوان تجريبي', author: 'سامي', subject: 'اختبار', keywords: 'pdf, test' });
    const ab = new Uint8Array(await r.blob.arrayBuffer());
    let s = '';
    for (let i = 0; i < ab.length; i += 8192) s += String.fromCharCode.apply(null, ab.subarray(i, i + 8192));
    const read = await FF.tools.getMeta(new File([ab], 'x.pdf'));
    const empty = await FF.tools.setMeta(f, { title: '', author: '', subject: '', keywords: '' }).then(() => 'accepted-empty').catch(e => 'refused: ' + e.message.slice(0, 60));
    return { b64: btoa(s), read, empty };
  });
  fs.writeFileSync('/tmp/sweep/meta-api.pdf', Buffer.from(out.b64, 'base64'));
  console.log(JSON.stringify({ read: out.read, empty: out.empty }));
  await b.close();
})();
