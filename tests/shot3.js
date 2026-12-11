const puppeteer=require('puppeteer-core');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage();
 await p.setViewport({width:420,height:950,deviceScaleFactor:2});
 await p.goto('http://localhost:8123/index.html',{waitUntil:'networkidle2'});
 await p.evaluate(()=>document.querySelector('.tab[data-tool="redact"]').click());
 await p.evaluate(async()=>{
   const dt=new DataTransfer();
   dt.items.add(new File([await (await fetch('/tests/samples/ar-img.pdf')).blob()],'ar-img.pdf'));
   const el=document.querySelector('#toolFile'); el.files=dt.files; el.dispatchEvent(new Event('change',{bubbles:true}));
 });
 await p.waitForFunction(()=>{const i=document.querySelector('#redactPageImg');return i&&i.naturalWidth>0;},{timeout:10000});
 await p.evaluate(()=>{
   const l=document.querySelector('#redactLayer'); const r=l.getBoundingClientRect();
   const mk=(t,x,y)=>new PointerEvent(t,{bubbles:true,cancelable:true,clientX:x,clientY:y,pointerId:1,pointerType:'mouse',isPrimary:true});
   l.dispatchEvent(mk('pointerdown', r.x+r.width*0.08, r.y+r.height*0.03));
   l.dispatchEvent(mk('pointermove', r.x+r.width*0.62, r.y+r.height*0.09));
   l.dispatchEvent(mk('pointerup', r.x+r.width*0.62, r.y+r.height*0.09));
 });
 await p.evaluate(()=>document.querySelector('#redactStage').scrollIntoView({block:'center'}));
 await p.screenshot({path:'/tmp/ui-redact.png'});
 await b.close();
})();
