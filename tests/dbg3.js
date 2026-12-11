const puppeteer=require('puppeteer-core');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage(); p.on('pageerror',e=>console.log('PAGEERR',e.message)); p.on('console',m=>console.log('LOG',m.type(),m.text()));
 await p.goto('http://localhost:8123/tests/harness.html');
 const r=await p.evaluate(async()=>{
  const out={}; window.FF_DEBUG=true;
  try{ await FF.tools.getMeta(new File([await (await fetch('/tests/samples/ar-img.pdf')).blob()],'x.pdf')); }catch(e){}
  out.fflate = typeof window.fflate;
  out.keys = window.fflate ? Object.keys(window.fflate).filter(k=>/zlib|inflate|deflate/i.test(k)) : null;
  const buf = await (await fetch('/tests/samples/ar-chrome.pdf')).arrayBuffer();
  try{
    const x = await FF.tools.extractImages(new File([buf],'ar-chrome.pdf'), {minSide:20});
    out.ok = x.name; out.count = x.count; out.skipped = x.skipped;
  }catch(e){ out.err = String(e.message); out.stack = String(e.stack).slice(0,600); }
  return out;
 });
 console.log(JSON.stringify(r,null,1));
 await b.close();
})();
