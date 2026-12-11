const puppeteer=require('puppeteer-core');const fs=require('fs');const {execFileSync}=require('child_process');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage();
 const viol=[];
 p.on('pageerror',e=>viol.push('PAGEERR '+e.message));
 p.on('console',m=>{ if(m.type()==='error' && /Content Security Policy|violates/.test(m.text())) viol.push('CSP '+m.text().slice(0,120)); });
 await p.goto('http://localhost:8123/index.html',{waitUntil:'networkidle2'});
 const res=await p.evaluate(async()=>{
  const out={};
  const get=async n=>new File([await (await fetch('/tests/samples/'+n)).blob()],n);
  const txt=async bl=>bl.text();
  // 1. html -> pdf: the script must not run
  try{
    const r=await FF.convert(await get('hostile.html'),'pdf',{});
    out.htmlToPdf={ok:true,size:r.blob.size,pwned:!!window.__pwned};
  }catch(e){ out.htmlToPdf={ok:false,err:String(e.message).slice(0,120)}; }
  // 2. markdown -> html: no script tag in the output
  try{
    const r=await FF.convert(await get('hostile.md'),'html',{});
    const h=await txt(r.blob);
    out.mdToHtml={ok:true,hasScript:/<script/i.test(h),hasOnerror:/onerror/i.test(h),hasJsUrl:/javascript:/i.test(h)};
  }catch(e){ out.mdToHtml={ok:false,err:String(e.message).slice(0,120)}; }
  // 3. html -> txt still works on the same file
  try{ const r=await FF.convert(await get('hostile.html'),'txt',{}); out.htmlToTxt={ok:true,text:(await txt(r.blob)).trim().slice(0,40)}; }
  catch(e){ out.htmlToTxt={ok:false,err:String(e.message).slice(0,120)}; }
  // 4. bookmark titles cannot become paths in the zip
  try{
    const r=await FF.tools.splitByBookmarks(await get('hostile-bm.pdf'),{});
    const ab=new Uint8Array(await r.blob.arrayBuffer());
    let s='';for(let i=0;i<ab.length;i+=8192)s+=String.fromCharCode.apply(null,ab.subarray(i,i+8192));
    out.bmSplit={ok:true,name:r.name,b64:btoa(s)};
  }catch(e){ out.bmSplit={ok:false,err:String(e.message).slice(0,120)}; }
  return out;
 });
 if(res.bmSplit && res.bmSplit.b64){
   fs.writeFileSync('/tmp/hostile-bm.zip',Buffer.from(res.bmSplit.b64,'base64'));
   const list=execFileSync('unzip',['-l','/tmp/hostile-bm.zip']).toString();
   res.bmSplit.entries=list.split('\n').filter(l=>/\.pdf/.test(l)).map(l=>l.trim().split(/\s+/).slice(3).join(' '));
   delete res.bmSplit.b64;
 }
 console.log(JSON.stringify(res,null,1));
 console.log('violations:',viol.length?viol.join('\n'):'none');
 await b.close();
})();
