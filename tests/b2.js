const os=require('os');const path0=require('path');
const puppeteer=require('puppeteer-core');const fs=require('fs');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage(); p.on('pageerror',e=>console.log('PAGEERR',e.message)); p.on('console',m=>{ if(m.type()==='log') console.log('LOG',m.text()); });
 await p.goto('http://localhost:8123/tests/harness.html');
 const res=await p.evaluate(async()=>{
  const out=[]; const T=FF.tools;
  const get=async n=>new File([await (await fetch('/tests/samples/'+n)).blob()],n);
  const b64=async bl=>{const ab=new Uint8Array(await bl.arrayBuffer());let s='';for(let i=0;i<ab.length;i+=8192)s+=String.fromCharCode.apply(null,ab.subarray(i,i+8192));return btoa(s);};
  async function runErr(label,fn,re){try{await fn();out.push({label,ok:false,err:'expected an error, got a result'});}catch(e){const msg=String(e.message||e);out.push({label,ok:re.test(msg),name:'refused: '+msg.slice(0,60),size:0,note:'expected-error',pages:0,count:0,extra:{},b64:''});}}
  async function run(label,fn){try{const r=await fn();const o={label,ok:true,name:r.name,size:r.blob.size,note:r.note,pages:r.pages,count:r.count,extra:{},b64:await b64(r.blob)};
   for(const k of ['w','h','files','skipped','total'])if(r[k]!==undefined)o.extra[k]=r[k];out.push(o);}catch(e){out.push({label,ok:false,err:String(e.message||e)});}}
  const bm=await get('bookmarks.pdf'), ar=await get('ar-img.pdf'), fl=await get('flate-img.pdf'), fp=await get('flate-pred.pdf'), ch=await get('ar-chrome.pdf');
  // read
  const r1=await T.readBookmarks(bm);
  out.push({label:'read-bookmarks',ok:true,name:JSON.stringify(r1.items.map(i=>[i.title,i.page,i.depth])),size:0,note:'',pages:r1.pages,count:r1.count,extra:{},b64:''});
  await run('write-bookmarks',()=>T.setBookmarks(bm,{items:[{title:'الفصل الأول',page:1,depth:0},{title:'Section A',page:2,depth:1},{title:'الفصل الثاني',page:4,depth:0}]}));
  await run('split-bookmarks',()=>T.splitByBookmarks(bm,{}));
  await run('long-image',()=>T.longImage(ar,{width:800,quality:80}));
  await run('extract-jpg',()=>T.extractImages(ar,{}));
  await run('extract-flate',()=>T.extractImages(fl,{minSide:20}));
  await run('extract-flate-pred',()=>T.extractImages(fp,{}));
  await runErr('extract-none',()=>T.extractImages(ch,{}),/No extractable images/);
  return out;
 });
 const OUT=path0.join(os.tmpdir(),'fileforge-tests','out-b2');fs.mkdirSync(OUT,{recursive:true});
 for(const r of res){
  if(!r.ok){console.log('FAIL',r.label,'|',r.err);continue;}
  let f=null;
  if(r.b64){f=OUT+'/'+r.label+'__'+r.name;fs.writeFileSync(f,Buffer.from(r.b64,'base64'));}
  console.log('OK  ',r.label,'->',r.name,r.size,r.note||'',JSON.stringify(r.extra),f?'[file]':r.name);
 }
 await b.close();
})();
