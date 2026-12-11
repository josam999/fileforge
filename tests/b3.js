const os=require('os');const path0=require('path');
const puppeteer=require('puppeteer-core');const fs=require('fs');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage(); p.on('pageerror',e=>console.log('PAGEERR',e.message));
 await p.goto('http://localhost:8123/tests/harness.html');
 const res=await p.evaluate(async()=>{
  const out=[]; const T=FF.tools; window.FF_DEBUG=true;
  const get=async n=>new File([await (await fetch('/tests/samples/'+n)).blob()],n);
  const b64=async bl=>{const ab=new Uint8Array(await bl.arrayBuffer());let s='';for(let i=0;i<ab.length;i+=8192)s+=String.fromCharCode.apply(null,ab.subarray(i,i+8192));return btoa(s);};
  async function run(label,fn){try{const r=await fn();const o={label,ok:true,name:r.name,size:r.blob.size,note:r.note,extra:{},b64:await b64(r.blob)};
   for(const k of ['pages','redacted','boxes','attempts','target','hit','changed','pagesA','pagesB'])if(r[k]!==undefined)o.extra[k]=r[k];out.push(o);}catch(e){out.push({label,ok:false,err:String(e.message||e)});}}
  const ar=await get('ar-img.pdf'), bm=await get('bookmarks.pdf'), ar2=await get('ar-chrome.pdf');
  await run('redact-one',()=>T.redactPdf(ar,{page:1,boxes:[{x:0.1,y:0.05,w:0.5,h:0.1}]}));
  await run('redact-all',()=>T.redactPdf(ar,{allPages:true,boxes:[{x:0.05,y:0.02,w:0.9,h:0.06}]}));
  await run('compress-target',()=>T.compressToSize(ar,{target:60000}));
  await run('compress-target-tight',()=>T.compressToSize(bm,{target:1200}));
  await run('compare-same',()=>T.comparePdfs(ar,ar,{}));
  await run('compare-diff',()=>T.comparePdfs(bm,ar,{}));
  return out;
 });
 const OUT=path0.join(os.tmpdir(),'fileforge-tests','out-b3');fs.mkdirSync(OUT,{recursive:true});
 for(const r of res){
  if(!r.ok){console.log('FAIL',r.label,'|',r.err);continue;}
  const f=OUT+'/'+r.label+'__'+r.name;
  fs.writeFileSync(f,Buffer.from(r.b64,'base64'));
  console.log('OK  ',r.label,'->',r.name,r.size,r.note||'',JSON.stringify(r.extra));
 }
 await b.close();
})();
