const puppeteer=require('puppeteer-core');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage(); p.on('pageerror',e=>console.log('PAGEERR',e.message)); p.on('console',m=>console.log('LOG',m.text()));
 await p.goto('http://localhost:8123/index.html',{waitUntil:'networkidle2'});
 await p.evaluate(()=>document.querySelector('.tab[data-tool="redact"]').click());
 await p.evaluate(async()=>{
   const dt=new DataTransfer();
   dt.items.add(new File([await (await fetch('/tests/samples/ar-img.pdf')).blob()],'ar-img.pdf'));
   const el=document.querySelector('#toolFile'); el.files=dt.files; el.dispatchEvent(new Event('change',{bubbles:true}));
 });
 await p.waitForFunction(()=>{const i=document.querySelector('#redactPageImg');return i&&i.naturalWidth>0;},{timeout:10000});
 const info=await p.evaluate(()=>{
   const l=document.querySelector('#redactLayer');
   const r=l.getBoundingClientRect();
   const out={rect:{x:r.x,y:r.y,w:r.width,h:r.height}, pe:typeof PointerEvent};
   // synthetic pointer sequence
   const mk=(type,x,y)=>new PointerEvent(type,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:1,pointerType:'mouse',isPrimary:true});
   l.dispatchEvent(mk('pointerdown', r.x+r.width*0.1, r.y+r.height*0.05));
   l.dispatchEvent(mk('pointermove', r.x+r.width*0.6, r.y+r.height*0.15));
   l.dispatchEvent(mk('pointerup', r.x+r.width*0.6, r.y+r.height*0.15));
   out.boxes=l.querySelectorAll('.rbox').length;
   out.count=(document.querySelector('#redactCount')||{}).textContent;
   return out;
 });
 console.log(JSON.stringify(info));
 await b.close();
})();
