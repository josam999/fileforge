const puppeteer=require('puppeteer-core');
(async()=>{
 const b=await puppeteer.launch({executablePath:'/usr/bin/google-chrome',headless:'new',args:['--no-sandbox','--disable-gpu']});
 const p=await b.newPage(); p.on('pageerror',e=>console.log('PAGEERR',e.message));
 await p.goto('http://localhost:8123/tests/harness.html');
 const r=await p.evaluate(async()=>{
  const out={};
  const buf=await (await fetch('/tests/samples/ar-img.pdf')).arrayBuffer();
  await FF.tools.getMeta(new File([buf],'x.pdf'));
  const doc=await window.PDFLib.PDFDocument.load(buf);
  const PDFLib=window.PDFLib;
  const ctx=doc.context, Name=PDFLib.PDFName, Dict=PDFLib.PDFDict;
  const page=doc.getPages()[0];
  out.hasRes = !!page.node.Resources();
  const res=page.node.Resources();
  out.resKeys = res ? res.keys().map(k=>k.asString()) : null;
  const xo=res && res.lookup(Name.of('XObject'), Dict);
  out.xoKeys = xo ? xo.keys().map(k=>k.asString()) : null;
  if(xo) out.entries = xo.entries().map(en=>{
    const ref=en[1]; let s=null;
    try{ s=ctx.lookup(ref); }catch(e){ return ['lookup-fail', String(e)]; }
    const d=s.dict;
    const get=k=>{ try{ const v=d.get(Name.of(k)); return v? (v.asString? v.asString(): String(v)) : null; }catch(e){ return 'ERR'; } };
    return { key: en[0].asString(), subtype:get('Subtype'), w:get('Width'), h:get('Height'), filter:get('Filter'), cs:get('ColorSpace'), bpc:get('BitsPerComponent'), hasContents: !!(s.contents), ctor: s.constructor && s.constructor.name };
  });
  try{ const x=await FF.tools.extractImages(new File([buf],'ar-img.pdf'),{}); out.ok=x.name; }catch(e){ out.err=String(e.stack||e.message); }
  return out;
 });
 console.log(JSON.stringify(r,null,1));
 await b.close();
})();
