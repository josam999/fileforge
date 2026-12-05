const puppeteer=require('puppeteer-core');const fs=require('fs');const path=require('path');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage();
 p.on('pageerror',e=>console.log('PAGEERR',e.message));
 await p.goto('http://localhost:8123/tests/harness.html');
 const jobs=JSON.parse(fs.readFileSync(process.argv[2]));
 fs.mkdirSync('out',{recursive:true});
 for(const [file,to,opts] of jobs){
  const t0=Date.now();
  const r=await p.evaluate(async(file,to,opts)=>{
   try{
    const bl=await (await fetch('/tests/samples/'+file)).blob();
    const f=new File([bl],file);
    const res=await FF.convert(f,to,opts||{});
    const ab=new Uint8Array(await res.blob.arrayBuffer());
    let s='';for(let i=0;i<ab.length;i+=8192)s+=String.fromCharCode.apply(null,ab.subarray(i,i+8192));
    return {ok:true,name:res.name,b64:btoa(s),size:ab.length,type:res.blob.type,note:res.note};
   }catch(e){return {ok:false,err:String(e.message||e)}}
  },file,to,opts);
  if(r.ok){fs.writeFileSync('out/'+file.replace(/[.]/g,'_')+'__'+to+'__'+r.name,Buffer.from(r.b64,'base64'));console.log('OK  ',file,'>',to,'->',r.name,r.size,r.type,r.note||'',(Date.now()-t0)+'ms');}
  else console.log('FAIL',file,'>',to,r.err);
 }
 await b.close();
})();
