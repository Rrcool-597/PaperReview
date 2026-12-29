// Everything needed at runtime is embedded in this document, including the PDF worker.
const $=id=>document.getElementById(id);
const {doc,thumbs,outline,glyphs}=JSON.parse($('payload').textContent);
const pages=JSON.parse($('index').textContent);
const viewer=$('viewer'), sheets=[], thumbsUI=[];
const svg=key=>'<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-linejoin="round" stroke-linecap="round">'+glyphs[key]+'</svg>';
const elem=(name,cls='',text='')=>{
  const el=document.createElement(name); el.className=cls; el.textContent=text; return el;
};
const clamp=(v,a,b)=>Math.min(b,Math.max(a,v));
function makeIcon(name,label){
  const btn=elem('button','icon'); btn.type='button'; btn.innerHTML=svg(name);
  btn.title=label;btn.setAttribute('aria-label',label);return btn;
}
function box(el,[x,y,w,h]){
  Object.assign(el.style,{left:x*100+'%',top:y*100+'%',width:w*100+'%',height:h*100+'%'});
  return el;
}
let current=1, paperWidth=0, fit=true, zoomFactor=1, pdf, toastTimer, lastWidth=0;
let tool='select', draft=null, editing=null, drag=null, active='', historyPast=[],historyFuture=[];
let notes=[], nextId=1;
function tell(msg){
  clearTimeout(toastTimer);$('toast').textContent=msg;$('toast').hidden=false;
  toastTimer=setTimeout(()=>$('toast').hidden=true,3100);
}
function bytes(id){
  const data=atob($(id).textContent.trim()), buffer=new Uint8Array(data.length);
  for(let i=0;i<data.length;i++)buffer[i]=data.charCodeAt(i);
  $(id).remove();return buffer;
}
function moduleURL(id){return URL.createObjectURL(new Blob([bytes(id)],{type:'text/javascript'}))}
async function startReader(){
  try{
    const workerURL=moduleURL('worker'),lib=await import(moduleURL('library'));
    lib.GlobalWorkerOptions.workerSrc=workerURL;
    // file:// origins can reject module worker ports. Load PDF.js' own
    // in-process worker path explicitly, without a network or localhost fallback.
    await import(workerURL);
    const original=bytes('pdf');
    if(await digest(original)!==doc.sha256||await digest($('index').textContent)!==doc.layerSha256)
      throw Error('审阅文件中的 PDF 或文字索引已改变，请向作者索取原件。');
    pdf=await lib.getDocument({data:original,...pdfOptions}).promise;
    if(pdf.numPages!==doc.pages)throw Error('页数与索引不一致');
    refreshView();
  }catch(e){
    console.error(e);$('loading').hidden=false;$('loading').textContent=e.message?.startsWith('审阅文件')?e.message:'打开失败。请将 HTML 下载到本机，使用新版 Chrome 或 Edge 打开。';
  }
}
function buildPages(){
  $('total').textContent=doc.pages;
  $('outlineTab').hidden=!outline.length;
  if(!outline.length)$('thumbTab').disabled=true;
  document.querySelector('h1').title=doc.name;
  for(const [i,data] of pages.entries()){
    const num=i+1, sheet=elem('div','page'), img=elem('img'),btn=elem('button','thumb');
    img.src='data:image/jpeg;base64,'+thumbs[i];img.alt='';img.style.aspectRatio=data.width+' / '+data.height;img.draggable=false;
    btn.title='第 '+num+' 页';btn.onclick=()=>{jump(num);closeMobile()};
    btn.append(img,elem('span','',num));thumbsUI.push(btn);$('thumbs').append(btn);
    sheet.style.setProperty('--preview','url('+img.src+')');
    sheet.style.aspectRatio=data.width+' / '+data.height;
    sheet.dataset.page=num; sheet.setAttribute('aria-label',btn.title);
    sheet.append(elem('div','lines'),elem('div','marks'),elem('div','drawing'));
    $('pages').append(sheet);sheets.push(sheet);
  }
  for(const [level,title,num] of outline){
    const link=elem('button',level?'child':'',title);link.dataset.page=num;
    link.append(elem('span','',num));link.onclick=()=>{jump(num);closeMobile()};$('outline').append(link);
  }
}
// Render only the pages near the viewport. Keep the old sharp canvas while zooming.
const rendering=new Map();
function release(i){
  const sheet=sheets[i],run=rendering.get(i);
  if(run){run.cancelled=true;run.task?.cancel();rendering.delete(i)}
  if(!sheet.classList.contains('ready'))return;
  const c=sheet.querySelector('canvas');
  if(c){c.width=c.height=1;c.remove()}
  sheet.querySelector('.lines').replaceChildren();sheet.classList.remove('ready');
}
async function paint(i){
  const sheet=sheets[i], data=pages[i], target=Math.min(2920,Math.round(paperWidth*Math.max(1.9,devicePixelRatio)));
  if(!pdf||rendering.get(i)?.target===target)return;
  const previous=rendering.get(i);
  if(previous){previous.cancelled=true;previous.task?.cancel();rendering.delete(i)}
  if(sheet.querySelector('canvas')?.width===target)return;
  const run={target}; rendering.set(i,run);
  try{
    const p=await pdf.getPage(i+1);if(run.cancelled)return;
    const view=p.getViewport({scale:target/p.getViewport({scale:1}).width}), c=elem('canvas');
    c.width=target;c.height=Math.round(view.height);
    run.task=p.render({canvasContext:c.getContext('2d',{alpha:false}),viewport:view});
    await run.task.promise;if(run.cancelled)return;
    const lines=sheet.querySelector('.lines');
    if(!lines.childElementCount){
      const frag=document.createDocumentFragment();
      for(const {t,x,y,h} of data.lines){
        const line=box(elem('span','line',t),[x[0],y,x.at(-1)-x[0],h]);
        line.dataset.x=JSON.stringify(x);frag.append(line);
      }
      lines.append(frag);
    }
    sheet.querySelector('canvas')?.remove();sheet.prepend(c);sheet.classList.add('ready');$('loading').hidden=true;
    p.cleanup();
  }catch(e){
    if(!run.cancelled){console.error(e);tell('第 '+(i+1)+' 页加载失败，请重新打开。')}
  }finally{if(rendering.get(i)===run)rendering.delete(i)}
}
function refreshView(){
  const height=viewer.clientHeight, vTop=viewer.getBoundingClientRect().top;
  let best=0,n=1;
  for(const [i,s] of sheets.entries()){
    const r=s.getBoundingClientRect(),top=r.top-vTop,bottom=r.bottom-vTop;
    const shown=Math.min(height,bottom)-Math.max(0,top);
    if(shown>best){n=i+1;best=shown}
    if(top<height+320&&bottom>-320)paint(i);
    else if(top>height+1400||bottom< -1400)release(i);
  }
  updatePage(n);
}
function updatePage(n){
  if(current!==n || !thumbsUI[n-1].classList.contains('active')){
    current=n;
    thumbsUI.forEach((t,i)=>t.classList.toggle('active',i+1===n));
    const thumb=thumbsUI[n-1],r=thumb.getBoundingClientRect(),v=$('thumbs').getBoundingClientRect();
    if(r.bottom>v.bottom||r.top<v.top)$('thumbs').scrollTop+=r.top-v.top-v.height*.3;
    for(const link of $('outline').children)link.classList.toggle('active',+link.dataset.page===n);
  }
  if(document.activeElement!==$('pageNum'))$('pageNum').value=n;
  $('prev').disabled=n===1;$('next').disabled=n===doc.pages;
}
function jump(n,rect){
  n=clamp(Math.round(Number(n))||1,1,doc.pages);
  const s=sheets[n-1], pad=parseFloat(getComputedStyle($('pages')).paddingTop);
  const y=rect?Math.max(-pad,rect[1]*s.offsetHeight-viewer.clientHeight*.32):-pad;
  const x=rect?s.offsetLeft+(rect[0]+rect[2]/2)*paperWidth-viewer.clientWidth*.5:0;
  viewer.scrollTo({top:s.offsetTop+y,left:Math.max(x,0),behavior:'instant'});
  updatePage(n);refreshView();
}
function resizePaper(){
  if(!sheets.length||!viewer.clientWidth)return;
  const pad=parseFloat(getComputedStyle($('pages')).paddingTop);
  const prev=sheets[current-1],delta=(viewer.scrollTop+pad-prev.offsetTop)/Math.max(1,prev.offsetHeight);
  const center=(viewer.scrollLeft+(lastWidth||viewer.clientWidth)/2-prev.offsetLeft)/Math.max(1,paperWidth);
  lastWidth=viewer.clientWidth;
  if(fit)zoomFactor=(lastWidth-2*pad)/794;
  paperWidth=Math.round(794*zoomFactor);$('pages').style.setProperty('--paper',paperWidth+'px');
  $('zoom').textContent=Math.round(100*zoomFactor)+'%';
  $('zoomOut').disabled=zoomFactor<=.35;$('zoomIn').disabled=zoomFactor>=3;
  if(paperWidth>0){
    viewer.scrollTop=prev.offsetTop-pad+delta*prev.offsetHeight;
    viewer.scrollLeft=prev.offsetLeft+center*paperWidth-lastWidth/2;
  }
  refreshView();if(notes.length)renderMarks();if(draft&&!editing)showQuick();
}
function zoomBy(amount){
  fit=false;zoomFactor=clamp(Math.round(zoomFactor*10+amount)/10,.35,3);resizePaper();
}
function showPanels(){
  const nav=!$('navigator').hidden, side=!$('notes').hidden;
  $('toggleNav').setAttribute('aria-pressed',nav);$('toggleNotes').setAttribute('aria-pressed',side);
  $('shade').hidden=!(nav&&innerWidth<=990||side&&innerWidth<=820);
}
function closeMobile(){
  if(innerWidth<=990)$('navigator').hidden=true;
  if(innerWidth<=820&&!editing)$('notes').hidden=true;
  showPanels();
}
function openNotes(){
  if(innerWidth<=990)$('navigator').hidden=true;
  $('notes').hidden=false;showPanels();
}
function setupView(){
  document.querySelectorAll('[data-icon]').forEach(e=>{
    e.insertAdjacentHTML('afterbegin',svg(e.dataset.icon));
    if(e.title)e.setAttribute('aria-label',e.title);
  });
  buildPages();closeMobile();
  $('toggleNav').onclick=()=>{if(innerWidth<=820&&!hideEditor())return;
    $('navigator').hidden=!$('navigator').hidden;if(innerWidth<=820)$('notes').hidden=true;showPanels()};
  $('closeNotes').onclick=$('toggleNotes').onclick=()=>{
    if(!$('notes').hidden){if(!hideEditor())return;$('notes').hidden=true;showPanels()}else openNotes();
  };
  $('shade').onclick=()=>{if(innerWidth>820||hideEditor())closeMobile()};
  $('outlineTab').onclick=$('thumbTab').onclick=e=>{
    const isOutline=e.currentTarget===$('outlineTab');
    $('outline').hidden=!isOutline;$('thumbs').hidden=isOutline;
    $('thumbTab').classList.toggle('on',!isOutline);$('outlineTab').classList.toggle('on',isOutline);
    $('navigator').classList.toggle('wide',isOutline);
  };
  $('next').onclick=()=>jump(current+1);$('prev').onclick=()=>jump(current-1);
  $('pageNum').onfocus=()=> $('pageNum').select();
  $('pageNum').onblur=e=>{const value=e.target.value.trim();if(/^\d+$/.test(value))jump(+value);e.target.value=current};
  $('pageNum').onkeydown=e=>{if(e.key==='Enter')e.target.blur();if(e.key==='Escape'){e.target.value=current;e.target.blur()}};
  $('zoomIn').onclick=()=>zoomBy(1);$('zoomOut').onclick=()=>zoomBy(-1);
  $('fit').onclick=()=>{fit=true;resizePaper()};
  $('zoom').onclick=()=>{fit=!fit;zoomFactor=1;resizePaper()};
  let pending=false;
  viewer.onscroll=()=>{if(!pending)requestAnimationFrame(()=>{pending=false;refreshView();if(draft&&!editing)showQuick()});pending=true};
  let narrow=innerWidth<=990,mobile=innerWidth<=820;
  window.addEventListener('resize',()=>{
    if(narrow!==(innerWidth<=990)){narrow=!narrow;$('navigator').hidden=narrow}
    if(mobile!==(innerWidth<=820)){mobile=!mobile;$('notes').hidden=mobile&&!editing}
    showPanels();
  });
  resizePaper();new ResizeObserver(resizePaper).observe(viewer);
  $('guide').onclick=$('help').onclick=()=>$('manual').showModal();
  $('gotIt').onclick=$('closeManual').onclick=()=>$('manual').close();
}
