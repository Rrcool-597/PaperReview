const $=id=>document.getElementById(id);
const config=JSON.parse($('config').textContent);
const asset={BINARY:$('binary').textContent,LIB:$('library').textContent,WORKER:$('worker').textContent,LICENSES:$('licenses').textContent};
const unbase64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const moduleUrl=data=>URL.createObjectURL(new Blob([unbase64(data)],{type:'text/javascript'}));
const svg=name=>'<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round">'+config.glyphs[name]+'</svg>';
const elem=(tag,text,cls='')=>{const node=document.createElement(tag);node.className=cls;node.textContent=text;return node};
const safeJson=value=>JSON.stringify(value).replace(/</g,'\\u003c');
const htmlEscape=value=>value.replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#x27;'}[ch]));
const baseName=name=>name.slice(0,-4).replace(/[\\/:*?"<>|\u0000-\u001f]/g,'_');
const sizeText=size=>size>=1048576?(size/1048576).toFixed(1)+' MiB':Math.ceil(size/1024)+' KiB';
const samplePDF=new File([unbase64(config.pdf)],'sample.pdf',{type:'application/pdf'});
const sampleTex=new File([unbase64(config.tex)],'sample.tex',{type:'text/plain'});
const defaultText='生成后，将 HTML 文件发给审阅人即可。';
let lib,exampleDoc,currentPdf=null,docRef=null,pageNum=1,ratio=.75,busy=false,collecting=false;
let originalFile=null,reviewFile=null,checklistFile=null;
const sources=[[],[]];
const sourceList=()=>sources[+collecting];
function message(text='',cls=''){$('message').textContent=text;$('message').className=cls}
function update(){
  for(const button of document.querySelectorAll('.form button,.form input,nav button,#example'))button.disabled=busy;
  $('generate').disabled=busy||!currentPdf;
  $('inspect').disabled=busy||!originalFile||!reviewFile;
  $('back').disabled=busy||pageNum===1;
  $('forward').disabled=busy||!docRef||pageNum===docRef.numPages;
}
async function run(task){
  if(busy)return;
  busy=true;update();
  try{await task()}
  catch(e){
    message(e.name==='PasswordException'?'PDF 受密码保护，请先导出可直接打开的版本。':
      e.name==='InvalidPDFException'?'无法打开此 PDF，请检查文件是否完整。':
      e instanceof SyntaxError?'文件内容无法解析，请检查是否选中了原审阅网页和回传 JSON。':
      e.message||'无法处理文件，请检查文件格式。','error');
  }finally{busy=false;$('progress').hidden=true;update()}
}
function progress(n,max,label){
  $('progress').hidden=false;$('progress').value=100*n/max;message(label);
}
function download(file){
  const a=elem('a','');a.href=URL.createObjectURL(file);a.download=file.name;
  document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000);
}
function asBase64(file){
  return new Promise((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(reader.result.split(',')[1]);
    reader.onerror=()=>reject(Error('读取 PDF 失败，请重新选择文件'));
    reader.readAsDataURL(file);
  });
}
async function openDocument(data){
  return lib.getDocument({data,...pdfOptions}).promise;
}
async function draw(page,target){
  const view=page.getViewport({scale:1});
  const viewport=page.getViewport({scale:Math.min(target/view.width,3200/view.height)});
  const canvas=elem('canvas','');
  canvas.width=Math.max(1,Math.round(viewport.width));canvas.height=Math.max(1,Math.round(viewport.height));
  await page.render({canvasContext:canvas.getContext('2d',{alpha:false}),viewport}).promise;
  return canvas;
}
function fitPaper(){
  const frame=$('preview'),width=Math.min(frame.clientWidth*.94,frame.clientHeight*ratio);
  if(width>0){$('paper').style.width=width+'px';$('paper').style.height=width/ratio+'px'}
}
async function preview(doc,n){
  const page=await doc.getPage(n),canvas=await draw(page,980);
  canvas.id='previewCanvas';canvas.setAttribute('aria-label','PDF 第 '+n+' 页');
  $('previewCanvas').replaceWith(canvas);
  page.cleanup();
  ratio=canvas.width/canvas.height;fitPaper();
  pageNum=n;docRef=doc;
  const demo=doc===exampleDoc;
  $('pageLabel').textContent=n+'  /  '+doc.numPages;
  $('previewTitle').innerHTML=svg('Eye')+(demo&&n===1?'审阅效果示例':'原文预览');
  $('sampleNote').hidden=!demo||n!==1;
  $('previewBadge').textContent=demo?'示例论文':currentPdf?.name;
}
async function selectPdf(file){
  if(file&&(!/\.pdf$/i.test(file.name)||!file.size))throw Error('请选择一个有效的 PDF 文件。');
  message('正在读取 PDF…');
  const old=docRef;
  const next=!file||file===samplePDF?exampleDoc:await openDocument(await file.arrayBuffer());
  try{await preview(next,1)}catch(e){if(next!==exampleDoc)await next.destroy();throw e}
  if(old&&old!==exampleDoc&&old!==next)await old.destroy();
  // A new PDF starts a separate round. Keep a previous return page in the
  // collection tab, but never silently attach stale sources to a new paper.
  const replaced=currentPdf&&currentPdf!==file&&sources[0].length>0;
  if(replaced)sources[0]=[];
  currentPdf=file;
  $('drop').hidden=!!file;$('pdfPicked').hidden=!file;
  if(file){
    $('pdfName').textContent=file.name;
    $('pdfInfo').textContent=docRef.numPages+' 页 · '+sizeText(file.size)+' · 点击更换';
    $('previewBadge').textContent=file===samplePDF?'示例论文':file.name;
  }
  syncSource();
  message(file===samplePDF?'示例中摘要与表格有一处矛盾，试着给它提个修改建议。':
    replaced&&file?'已更换 PDF。需要校对源码时，请重新选择对应的源文件。':defaultText);
}
function syncSource(){
  const list=sourceList();
  $('texName').textContent=list.length>1?list.length+' 个源文件':list[0]?.name||'添加 .tex 或 .bib 文件';
  $('texName').title=list.map(f=>f.webkitRelativePath||f.name).join('\n');
  $('texInfo').textContent=list.length?sizeText(list.reduce((n,f)=>n+f.size,0))+' · 点击重新选择':'可一次选择多个文件';
  $('removeTex').hidden=!list.length;$('folder').hidden=!!list.length;
}
function chooseSources(files,folder=false){
  const list=[...files].filter(f=>/\.(tex|bib)$/i.test(f.name)&&!f.webkitRelativePath.split('/').some(p=>p.startsWith('.')));
  if(files.length&&(!list.length||(!folder&&list.length!==files.length)))throw Error('请选取 .tex 或 .bib 文件。');
  sources[+collecting]=list;syncSource();
  if(collecting)resetReport();else message(defaultText);
}
async function readSources(){
  const files=[],hashes=[];
  for(const file of sourceList()){
    const bytes=await file.arrayBuffer();
    hashes.push(await digest(bytes));
    let body;
    try{body=new TextDecoder('utf-8',{fatal:true}).decode(bytes)}
    catch{throw Error(file.name+' 无法按 UTF-8 读取，请转换编码后再试。')}
    const filename=file.webkitRelativePath?.split('/').slice(1).join('/')||file.name;
    files.push({filename,body});
  }
  const hash=hashes.length>1?await digest(hashes.sort().join('\n')):hashes[0]||null;
  return {files,hash};
}
async function bookmarks(pdf){
  const result=[];
  async function add(items,level){
    for(const item of items||[]){
      try{
        const dest=typeof item.dest==='string'?await pdf.getDestination(item.dest):item.dest;
        if(dest?.[0]!=null){
          const page=Number.isInteger(dest[0])?dest[0]:await pdf.getPageIndex(dest[0]);
          if(page>=0&&page<pdf.numPages)result.push([level,item.title,page+1]);
        }
      }catch{/* Skip individual unresolved bookmarks. */}
      if(item.items?.length)await add(item.items,level+1);
    }
  }
  try{await add(await pdf.getOutline(),0)}catch{/* A PDF may have no usable outline. */}
  return result;
}
async function generate(){
  const pdf=currentPdf,documentRef=docRef;
  const {files,hash}=await readSources();
  const vocabulary=files.map(f=>f.body).join('\n').toLowerCase();
  const pages=[],thumbs=[],empty=[];
  let measured=0,total=0;
  for(let n=1;n<=documentRef.numPages;n++){
    progress(n-1,documentRef.numPages,'正在处理第 '+n+' / '+documentRef.numPages+' 页…');
    const page=await documentRef.getPage(n);
    const canvas=await draw(page,230);
    thumbs.push(canvas.toDataURL('image/jpeg',.82).split(',')[1]);
    canvas.width=canvas.height=1;
    const layer=await extractPage(lib,page,vocabulary);
    measured+=layer.measured;total+=layer.total;
    if(!layer.data.lines.length)empty.push(n);
    pages.push(layer.data);page.cleanup();
  }
  progress(1,1,'正在打包离线网页…');
  const index=safeJson(pages),pdfBytes=await pdf.arrayBuffer();
  const doc={name:pdf.name,pages:pages.length,sha256:await digest(pdfBytes),
    sourceSha256:hash,layerSha256:await digest(index)};
  const data={doc,thumbs,outline:await bookmarks(documentRef),glyphs:config.glyphs};
  const map={...asset,PDF:await asBase64(pdf),JSON:safeJson(data),INDEX:index,TITLE:htmlEscape(pdf.name.slice(0,-4))};
  const contents=config.template.replace(/@@([A-Z]+)@@/g,(_,k)=>map[k]);
  const review=new File([contents],baseName(pdf.name)+'_审阅.html',{type:'text/html;charset=utf-8'});
  originalFile=review;reviewFile=null;sources[1]=sourceList().slice();syncInputs();
  download(review);
  const caution=empty.length?'有 '+empty.length+' 页未识别到横排文字，请用框选。':
    measured<total*.9?'部分字宽为估计值，请在审阅页试选原文。':'保留一份 HTML，再发给审阅人。';
  message('已生成 '+pages.length+' 页 · '+sizeText(review.size)+'。'+caution,'success');
}
function mode(collect){
  if(collecting===collect)return;
  collecting=collect;
  $('makeTab').setAttribute('aria-pressed',!collect);$('collectTab').setAttribute('aria-pressed',collect);
  $('title').textContent=collect?'整理批注':'制作审阅页';
  $('subtitle').textContent=collect?'核对回传文件，生成一份逐条待确认的修改清单。':'把 PDF 做成一个独立网页，审阅人用浏览器打开就能修订和批注。';
  $('texHint').textContent=collect?'选取送审时的同一组文件，核对版本并查找候选行号。':'辅助识别断词并记录版本，源码不会嵌入审阅页。';
  for(const id of ['make','example','generate','preview','pager'])$(id).hidden=collect;
  document.querySelector('.stageHead').hidden=collect;
  for(const id of ['receive','report','inspect'])$(id).hidden=!collect;
  $('stage').setAttribute('aria-label',collect?'批注清单':'审阅页预览');
  syncSource();syncInputs();resetReport();fitPaper();update();
}
async function selectFiles(key,files){
  if(!files.length)return;
  if(key==='texFile'||key==='texFolder')return chooseSources(files,key==='texFolder');
  if(files.length!==1)throw Error('此处一次只能选择一个文件。');
  const file=files[0];
  if(key==='pdfFile')return selectPdf(file);
  if(key==='reviewFile'){
    if(!/\.json$/i.test(file.name)||file.size>fileLimit)throw Error('请选择 16 MiB 以内的批注 JSON 文件。');
    reviewFile=file;
  }else{
    if(!/\.html?$/i.test(file.name))throw Error('请选择生成的审阅 HTML 文件。');
    if(originalFile!==file){
      // The first import may follow a JSON or sources the author already picked.
      if(originalFile){sources[1]=[];syncSource();reviewFile=null}
      originalFile=file;
    }
  }
  syncInputs();resetReport();
}
for(const node of document.querySelectorAll('[data-icon]'))node.insertAdjacentHTML('afterbegin',svg(node.dataset.icon));
for(const button of document.querySelectorAll('[data-select]'))button.onclick=()=>$(button.dataset.select).click();
for(const input of document.querySelectorAll('input[type=file]')){
  input.onchange=()=>{const files=[...input.files];input.value='';run(()=>selectFiles(input.id,files))};
}
for(const drop of document.querySelectorAll('[data-drop]')){
  drop.ondragover=e=>{e.preventDefault();if(!busy)drop.classList.add('over')};
  drop.ondragleave=()=>drop.classList.remove('over');
  drop.ondrop=e=>{e.preventDefault();drop.classList.remove('over');run(()=>selectFiles(drop.dataset.drop,[...e.dataTransfer.files]))};
}
window.addEventListener('drop',e=>e.preventDefault());
window.addEventListener('dragover',e=>e.preventDefault());
$('help').onclick=()=>$('guide').showModal();
$('closeGuide').onclick=$('closeHelp').onclick=()=>$('guide').close();
$('makeTab').onclick=()=>mode(false);$('collectTab').onclick=()=>mode(true);
$('drop').onclick=()=>$('pdfFile').click();
$('example').onclick=()=>run(async()=>{await selectPdf(samplePDF);sources[0]=[sampleTex];syncSource()});
$('removePdf').onclick=()=>run(()=>selectPdf(null));$('removeTex').onclick=()=>chooseSources([]);
$('back').onclick=()=>run(()=>preview(docRef,pageNum-1));$('forward').onclick=()=>run(()=>preview(docRef,pageNum+1));
$('generate').onclick=()=>run(generate);$('inspect').onclick=()=>run(inspect);
$('downloadList').onclick=()=>download(checklistFile);
new ResizeObserver(fitPaper).observe($('preview'));
run(async()=>{
  lib=await import(moduleUrl(asset.LIB));
  const worker=moduleUrl(asset.WORKER);
  lib.GlobalWorkerOptions.workerSrc=worker;await import(worker);
  exampleDoc=await openDocument(await samplePDF.arrayBuffer());
  await preview(exampleDoc,1);
});
