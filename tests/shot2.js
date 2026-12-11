const puppeteer=require('puppeteer-core');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage();
 await p.setViewport({width:420,height:1000,deviceScaleFactor:2});
 await p.goto('http://localhost:8123/index.html',{waitUntil:'networkidle2'});
 await p.evaluate(()=>document.querySelector('.tab[data-tool="bookmarks"]').click());
 await p.evaluate(async()=>{
   const dt=new DataTransfer();
   dt.items.add(new File([await (await fetch('/tests/samples/bookmarks.pdf')).blob()],'bookmarks.pdf'));
   const el=document.querySelector('#toolFile'); el.files=dt.files; el.dispatchEvent(new Event('change',{bubbles:true}));
 });
 await new Promise(r=>setTimeout(r,1200));
 await p.evaluate(()=>document.querySelector('#bmUI').scrollIntoView());
 await p.screenshot({path:'/tmp/ui-bm.png'});
 await b.close();
})();
