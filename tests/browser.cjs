// Run against local files with a fresh, offline browser profile.
const {chromium}=require('playwright');
const path=require('node:path'),fs=require('node:fs');
const assert=require('node:assert/strict');
const {pathToFileURL}=require('node:url');
const {createHash}=require('node:crypto');
const [author,output,extra]=process.argv.slice(2);
if(!output||!author)throw Error('Usage: node tests/browser.cjs PaperReview.html <scratch-directory>');
fs.mkdirSync(output,{recursive:true});
const file=name=>path.resolve(output,name);
const href=name=>pathToFileURL(path.resolve(name)).href;
const sample=name=>path.resolve(__dirname,'../examples/sample.'+name);
const hash=data=>createHash('sha256').update(data).digest('hex');
const errors=[],requests=[];
const viewport={width:1440,height:950};
let browser;
async function fresh(){
  const context=await browser.newContext({offline:true,acceptDownloads:true,viewport,locale:'zh-CN'});
  context.on('request',req=>{if(/^https?:/i.test(req.url()))requests.push(req.url())});
  const tab=await context.newPage();tab.setDefaultTimeout(15000);
  tab.on('pageerror',e=>{console.error('Browser:',e.message.slice(0,350));errors.push(e.message.slice(0,350))});
  tab.on('console',e=>{if(e.type()==='error')console.error(e.text().slice(0,270))});
  return tab;
}
async function download(tab,selector,name){
  const pending=tab.waitForEvent('download');
  await tab.click(selector);
  const result=await pending;await result.saveAs(file(name));
  return file(name);
}
async function openAuthor(){
  const tab=await fresh();
  await tab.goto(href(author));
  await tab.waitForFunction(()=>!document.getElementById('example').disabled&&document.getElementById('previewCanvas').width>300);
  return tab;
}
async function run(){
  browser=await chromium.launch({channel:process.env.PAPERREVIEW_BROWSER||undefined,headless:true,
    args:['--disable-background-networking','--disable-extensions','--no-default-browser-check']});
  const tab=await openAuthor();
  await tab.screenshot({path:file('author.png')});
  await tab.click('#example');
  const review=await download(tab,'#generate','sample-review.html');
  console.log('Created',await tab.textContent('#message'));
  const reader=await fresh();
  await reader.goto(href(review));await reader.waitForSelector('.page.ready');
  await reader.screenshot({path:file('reader.png')});
  const payload=await reader.evaluate(()=>JSON.parse(document.getElementById('payload').textContent));
  const index=await reader.evaluate(()=>JSON.parse(document.getElementById('index').textContent));
  assert.equal(payload.doc.sha256,hash(fs.readFileSync(sample('pdf'))));
  assert.equal(payload.doc.sourceSha256,hash(fs.readFileSync(sample('tex'))));
  assert.equal(payload.outline.length,3);
  assert(index[1].lines.some(l=>l.c===2&&l.t.includes('far desk')));
  assert(index[1].lines.some(l=>l.c===1&&l.t.includes('window desk')));
  assert(!fs.readFileSync(review,'utf8').includes('pdfinfoomitdate'));
  await testReader(reader,index,review);
  await tab.click('#collectTab');
  assert.equal(await tab.textContent('#originalName'),'sample_审阅.html');
  await testReport(tab);
  const again=await openAuthor();await again.click('#collectTab');
  await again.setInputFiles('#originalFile',review);
  await again.setInputFiles('#texFile',sample('tex'));
  await again.setInputFiles('#reviewFile',file('return.json'));
  await again.click('#inspect');await again.waitForSelector('#downloadList:visible');
  await again.setInputFiles('#texFile',{name:'changed.tex',mimeType:'text/plain',buffer:Buffer.from('changed')});
  await again.click('#inspect');await again.waitForSelector('#message.error');
  assert.match(await again.textContent('#message'),/源文件版本不一致/);
  assert.equal(await again.isVisible('#downloadList'),false);
  await again.click('#removeTex');
  await again.setInputFiles('#reviewFile',file('shifted.json'));await again.click('#inspect');
  await again.waitForSelector('#message.error');
  assert.match(await again.textContent('#message'),/坐标/);
  await tab.click('#makeTab');await tab.click('#removePdf');await tab.waitForSelector('#drop:enabled');
  await tab.setInputFiles('#pdfFile',{name:'broken.pdf',mimeType:'application/pdf',buffer:Buffer.from('not pdf')});
  await tab.waitForSelector('#message.error');assert(await tab.isDisabled('#generate'));
  await tab.setInputFiles('#pdfFile',{name:'测试 <tag> @@PDF@@ &.pdf',mimeType:'application/pdf',buffer:fs.readFileSync(sample('pdf'))});
  await tab.waitForSelector('#generate:enabled');
  const pdfOnly=await download(tab,'#generate','pdf-only.html');
  const solo=await fresh();await solo.goto(href(pdfOnly));await solo.waitForSelector('.page.ready');
  assert.equal(await solo.locator('h1').textContent(),'测试 <tag> @@PDF@@ &.pdf');
  assert.equal(await solo.evaluate(()=>JSON.parse(document.getElementById('payload').textContent).doc.sourceSha256),null);
  await solo.setInputFiles('#file',file('return.json'));
  await solo.waitForFunction(()=>document.getElementById('toast').textContent.includes('版本不匹配'));
  await solo.context().close();
  await tab.setInputFiles('#texFile',[sample('tex'),{name:'part.tex',mimeType:'text/plain',buffer:Buffer.from('xx')}].map(f=>typeof f==='string'?{name:'main.tex',mimeType:'text/plain',buffer:fs.readFileSync(f)}:f));
  const multi=await download(tab,'#generate','multi.html');
  const multiTab=await fresh();await multiTab.goto(href(multi));await multiTab.waitForSelector('.page.ready');
  const combined=hash([hash(fs.readFileSync(sample('tex'))),hash('xx')].sort().join('\n'));
  assert.equal(await multiTab.evaluate(()=>JSON.parse(document.getElementById('payload').textContent).doc.sourceSha256),combined);
  await multiTab.context().close();
  await tab.setInputFiles('#pdfFile',sample('pdf'));
  await tab.waitForSelector('#generate:enabled');
  assert.equal(await tab.isVisible('#removeTex'),false);
  assert.match(await tab.textContent('#message'),/重新选择对应的源文件/);
  await tab.setInputFiles('#texFile',sample('tex'));
  await tab.setViewportSize({width:390,height:844});
  assert(await tab.evaluate(()=>document.body.scrollWidth<=innerWidth));
  await tab.screenshot({path:file('small.png'),fullPage:true});
  if(extra){
    const cli=await fresh();await cli.goto(href(extra));await cli.waitForSelector('.page.ready');
    const layer=await cli.evaluate(()=>JSON.parse(document.getElementById('index').textContent));
    await testReader(cli,layer,extra,'cli-');
    await again.setInputFiles('#originalFile',extra);
    await again.setInputFiles('#reviewFile',file('cli-return.json'));await again.click('#inspect');
    await again.waitForSelector('#downloadList:visible');
  }
  assert.deepEqual(errors,[]);assert.deepEqual(requests,[]);
  console.log('PASS: offline creation, all five tools, two columns, zoom, JSON replay, checklist, mismatch rejection, PDF-only and multiple source files.');
}
async function drag(tab,page,from,to){
  const rect=await tab.locator('.page[data-page="'+page+'"]').boundingBox();
  const xy=([x,y])=>[rect.x+rect.width*x,rect.y+rect.height*y];
  for(const point of [from,to]){
    assert(xy(point)[1]>120&&xy(point)[1]<viewport.height,JSON.stringify(xy(point)));
  }
  await tab.mouse.move(...xy(from));await tab.mouse.down();await tab.mouse.move(...xy(to),{steps:12});await tab.mouse.up();
}
async function phrase(tab,index,page,begin,end=begin){
  const lines=index[page-1].lines;
  const row=lines.find(l=>l.t.includes(begin)),last=lines.find(l=>l.t.includes(end));
  assert(row&&last,'Could not find indexed phrase '+begin+' … '+end);
  const start=[row.x[row.t.indexOf(begin)],row.y+row.h/2],finish=[last.x[last.t.indexOf(end)+end.length],last.y+last.h/2];
  await drag(tab,page,start,finish);
}
async function testReader(reader,index,review,prefix=''){
  await phrase(reader,index,1,'The middle desk','consistent light.');
  await reader.click('[data-action=replace]');
  assert.equal(await reader.textContent('#quote'),'The middle desk receives the most consistent light.');
  await reader.fill('#replacement','The far desk has the smallest daily range.');
  await reader.fill('#comment','请核对第 2 页的表 1。');await reader.click('#save');
  await reader.click('[data-tool=area]');
  await drag(reader,1,[.29,.419],[.717,.574]);
  await reader.fill('#comment','请注明照度单位和采样间隔。');await reader.click('#save');
  await reader.screenshot({path:file(prefix+'review.png')});
  await reader.click('[data-tool=highlight]');await phrase(reader,index,1,'reading desks');
  await reader.click('[data-tool=strike]');await phrase(reader,index,1,'illustrative');
  await reader.click('#undo');assert.equal(await reader.textContent('#count'),'3');
  await reader.click('#redo');assert.equal(await reader.textContent('#count'),'4');
  await reader.click('#next');await reader.waitForSelector('.page.ready[data-page="2"]');
  await reader.click('[data-tool=comment]');
  await phrase(reader,index,2,'The window desk','noon.');
  assert.equal(await reader.textContent('#quote'),'The window desk reaches its peak at noon.');
  await reader.fill('#comment','检查采样时段。\n<img src="data:,bad"> [link](#test)');await reader.click('#save');
  assert.equal(await reader.locator('#cards img').count(),0);
  await reader.click('#zoomIn');
  const checkMarks=async tab=>{
    const error=await tab.evaluate(()=>{
      const page=document.querySelector('.page'),rect=page.getBoundingClientRect();
      const layer=JSON.parse(document.getElementById('index').textContent);
      const row=layer[0].lines.find(l=>l.t.includes('The middle desk'));
      const box=page.querySelector('.mark[data-id="R001"]').getBoundingClientRect();
      return Math.max(Math.abs((box.x-rect.x)/rect.width-row.x[row.t.indexOf('The middle desk')]),
        Math.abs((box.y-rect.y)/rect.height-row.y));
    });
    assert(error<.0001,'Misaligned mark after zoom/import');
  };
  await checkMarks(reader);
  const returned=await download(reader,'#export',prefix+'return.json');
  const data=JSON.parse(fs.readFileSync(returned));
  assert.equal(data.annotations.length,5);
  assert.equal(data.annotations[0].segments.length,2);
  assert.equal(data.annotations[0].visibleQuote,'The middle desk\nreceives the most consistent light.');
  assert.deepEqual(data.annotations.map(a=>a.type),['replace','area','highlight','strike','comment']);
  assert.equal(data.annotations[2].quote,'reading desks');
  assert.equal(data.annotations[3].quote,'illustrative');
  await reader.reload();await reader.waitForSelector('.page.ready');
  assert.equal(await reader.textContent('#count'),'5');
  await reader.context().close();
  const repeat=await fresh();await repeat.goto(href(review));await repeat.waitForSelector('.page.ready');
  assert.equal(await repeat.textContent('#count'),'0');
  await repeat.setInputFiles('#file',returned);
  await repeat.waitForFunction(()=>document.getElementById('count').textContent==='5');
  await checkMarks(repeat);
  const out=await download(repeat,'#export',prefix+'repeat.json');
  assert.deepEqual(JSON.parse(fs.readFileSync(out)).annotations,data.annotations);
  const shifted=structuredClone(data);shifted.annotations[0].rects[0][0]-=.001;
  fs.writeFileSync(file(prefix+'shifted.json'),JSON.stringify(shifted));
  await repeat.setInputFiles('#file',file(prefix+'shifted.json'));
  await repeat.waitForFunction(()=>document.getElementById('toast').textContent.includes('坐标'));
  assert.equal(await repeat.textContent('#count'),'5');
  const missing=structuredClone(data);delete missing.annotations[0].segments;
  await repeat.setInputFiles('#file',{name:'missing.json',mimeType:'application/json',buffer:Buffer.from(JSON.stringify(missing))});
  await repeat.waitForFunction(()=>document.getElementById('toast').textContent.includes('格式'));
  await repeat.context().close();
}
async function testReport(tab){
  await tab.setInputFiles('#reviewFile',file('return.json'));await tab.click('#inspect');
  await tab.waitForSelector('#downloadList:visible');
  assert.equal(await tab.locator('#entries article').count(),5);
  assert.equal(await tab.locator('#entries img').count(),1);
  assert.match(await tab.textContent('#entries'),/sample.tex · 第 \d+/);
  await tab.screenshot({path:file('report.png')});
  const list=await download(tab,'#downloadList','report.md');
  assert.match(fs.readFileSync(list,'utf8'),/R005/);
}
run().catch(e=>{console.error(e.stack.slice(0,1200));process.exitCode=1}).finally(async()=>{await browser?.close()});
