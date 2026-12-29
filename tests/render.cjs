// Independently collect each actual canvas at a known size. No external network.
const assert = require('node:assert/strict'), fs=require('node:fs');
const path=require('node:path'), {pathToFileURL}=require('node:url');
const {chromium}=require('playwright');
if(!process.argv[2]||!process.argv[3])throw Error('Usage: node tests/render.cjs <review.html|PaperReview.html> <output> [phrase] [pdf] [sources...]');
const html=path.resolve(process.argv[2]),out=path.resolve(process.argv[3]);
const net=[],errors=[];
(async()=>{
 const browser=await chromium.launch({headless:true,channel:process.env.PAPERREVIEW_BROWSER||undefined,args:['--disable-extensions','--disable-background-networking','--no-default-browser-check']});
 try{
   fs.mkdirSync(out,{recursive:true});
   const p=await browser.newPage({offline:true,viewport:{width:1160,height:920},locale:'zh-CN'});
   p.on('request',r=>{if(/^https?:/.test(r.url()))net.push(r.url())});
   p.on('console',msg=>{if(msg.type()==='error')errors.push(msg.text());if(msg.type()==='warning')console.log(msg.text().slice(0,180))});
   p.on('pageerror',err=>errors.push(err.message));
   await p.goto(pathToFileURL(html).href);
   p.setDefaultTimeout(60000);
   if(process.argv[5]){
     await p.waitForSelector('#drop:enabled');
     await p.setInputFiles('#pdfFile',process.argv[5]);
     await p.waitForSelector('#generate:enabled');
     if(process.argv.length>6)await p.setInputFiles('#texFile',process.argv.slice(6));
     const result=p.waitForEvent('download',{timeout:240000});
     await p.click('#generate');
     const generated=path.join(out,'review.html');
     await (await result).saveAs(generated);
     console.log(await p.textContent('#message'));
     await p.goto(pathToFileURL(generated).href);
   }
   const n=Number(await p.locator('#total').innerText());assert(n>0);
   for(let i=1;i<=n;i++){
     await p.fill('#pageNum',String(i));await p.press('#pageNum','Enter');
     const page='.page[data-page="'+i+'"]';
     const c=p.locator(page+' canvas'); await c.waitFor({timeout:18000});
     const b64=await c.evaluate(c=>c.toDataURL('image/png').split(',')[1]);
     fs.writeFileSync(path.join(out,String(i)+'.png'),Buffer.from(b64,'base64'));
     if(i%10===0)console.log(i,'/',n);
   }
   const quote=process.argv[4];
   if(quote){
     await p.fill('#pageNum','1');await p.press('#pageNum','Enter');
     const line=p.locator('.page[data-page="1"] .line').filter({hasText:quote}).first();
     await line.waitFor({state:'attached'});
     await line.evaluate(el=>el.scrollIntoView({block:'center'}));
     const [x1,x2,y]=await line.evaluate((el,word)=>{
       const r=el.closest('.page').getBoundingClientRect(),row=el.getBoundingClientRect(),
         pos=el.textContent.indexOf(word),xs=JSON.parse(el.dataset.x);
       return [r.left+r.width*xs[pos],r.left+r.width*xs[pos+word.length],row.top+row.height/2];
     },quote);
     await p.click('[data-tool="comment"]');
     await p.mouse.move(x1+.18,y);await p.mouse.down();await p.mouse.move(x2-.18,y,{steps:10});await p.mouse.up();
     await p.fill('#comment','模拟批注，检查此处的英文用词。');await p.click('#save');
     const [d]=await Promise.all([p.waitForEvent('download'),p.click('#export')]);
     const dest=path.join(out,'trial.json');await d.saveAs(dest);
     const trial=JSON.parse(fs.readFileSync(dest,'utf8'));
     assert.equal(trial.annotations[0].quote,quote);
     console.log('Trial quote matched');
   }
   assert.deepEqual(errors,[]);assert.deepEqual(net,[]);
   console.log(n,'pages, Chrome',browser.version(), 'no external requests, no JS errors');
 }finally{await browser.close()}
})().catch(e=>{console.error(e,errors,net);process.exitCode=1});
