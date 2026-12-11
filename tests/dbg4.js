const puppeteer=require('puppeteer-core');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage(); p.on('console',m=>{ if(m.type()==='log') console.log('LOG',m.text()); });
 await p.goto('http://localhost:8123/tests/harness.html');
 const r=await p.evaluate(async()=>{
  window.FF_DEBUG=true;
  const out={};
  for (const n of ['flate-img.pdf','flate-pred.pdf']) {
    const buf=await (await fetch('/tests/samples/'+n)).arrayBuffer();
    try{ const x=await FF.tools.extractImages(new File([buf],n),{}); out[n]=x.name+' '+x.count; }
    catch(e){ out[n]='ERR '+e.message; }
  }
  return out;
 });
 console.log(JSON.stringify(r,null,1));
 await b.close();
})();
