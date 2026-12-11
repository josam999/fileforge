const os=require('os');const path0=require('path');
const puppeteer=require('puppeteer-core');const fs=require('fs');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage(); p.on('pageerror',e=>console.log('PAGEERR',e.message));
 await p.goto('http://localhost:8123/tests/harness.html');
 const res=await p.evaluate(async()=>{
  const out=[]; const T=FF.tools;
  const get=async n=>new File([await (await fetch('/tests/samples/'+n)).blob()],n);
  const b64=async bl=>{const ab=new Uint8Array(await bl.arrayBuffer());let s='';for(let i=0;i<ab.length;i+=8192)s+=String.fromCharCode.apply(null,ab.subarray(i,i+8192));return btoa(s);};
  async function run(label,fn){try{const r=await fn();const o={label,ok:true,name:r.name,size:r.blob.size,note:r.note,extra:{},b64:await b64(r.blob)};
   for(const k of ['pages','source','perSheet'])if(r[k]!==undefined)o.extra[k]=r[k];out.push(o);}catch(e){out.push({label,ok:false,err:String(e.message||e)});}}
  const ar=await get('ar-img.pdf'), bm=await get('bookmarks.pdf'), rot=await get('rot90.pdf');
  await run('nup2',()=>T.nupPdf(ar,{perSheet:2}));
  await run('nup4',()=>T.nupPdf(bm,{perSheet:4}));
  await run('nup2-portrait',()=>T.nupPdf(bm,{perSheet:2,orient:'portrait',paper:'letter',border:false}));
  await run('nup2-rot',()=>T.nupPdf(rot,{perSheet:2}));
  return out;
 });
 const OUT=path0.join(os.tmpdir(),'fileforge-tests','out-b4');fs.mkdirSync(OUT,{recursive:true});
 for(const r of res){
  if(!r.ok){console.log('FAIL',r.label,'|',r.err);continue;}
  const f=OUT+'/'+r.label+'__'+r.name;
  fs.writeFileSync(f,Buffer.from(r.b64,'base64'));
  console.log('OK  ',r.label,'->',r.name,r.size,r.note||'',JSON.stringify(r.extra));
 }
 await b.close();
})();
