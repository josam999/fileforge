const puppeteer=require('puppeteer-core');const fs=require('fs');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage();
 p.on('pageerror',e=>console.log('PAGEERR',e.message));
 p.on('console',m=>{ if(m.type()==='error') console.log('CONSOLE',m.text().slice(0,200)); });
 await p.goto('http://localhost:8123/index.html',{waitUntil:'networkidle2'});
 const r=await p.evaluate(async()=>{
   const bl=await (await fetch('/tests/samples/photo.png')).blob();
   const f=new File([bl],'photo.png');
   const out={};
   try{
     const res=await FF.convert(f,'ocr-txt',{});
     const txt=await res.blob.text();
     out.ok=true; out.name=res.name; out.chars=txt.trim().length; out.sample=txt.trim().slice(0,80);
   }catch(e){ out.ok=false; out.err=String(e.message||e); }
   return out;
 });
 console.log(JSON.stringify(r));
 await b.close();
})();
