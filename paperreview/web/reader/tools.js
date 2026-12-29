// PDF positions are independent of device pixel ratio and zoom. One text selection
// stays within one column of one page, in the reading order of the indexed page.
function setTool(type){
  tool=type;viewer.classList.toggle('area',tool==='area');
  viewer.classList.toggle('annotate',tool!=='select');
  for(const btn of $('tools').children){
    const on=btn.dataset.tool===tool;btn.classList.toggle('active',on);btn.setAttribute('aria-pressed',on);
  }
}
function clearDraft(){
  if(draft)sheets[draft.page-1].querySelector('.drawing').replaceChildren();
  draft=null;$('quick').hidden=true;
  if(document.activeElement===$('ime'))$('ime').blur();
}
function paintDraft(value,area=false){
  clearDraft();draft=value;
  if(!value)return;
  const root=sheets[value.page-1].querySelector('.drawing');
  for(const r of value.rects)root.append(box(elem('i','draft'+(area?' area':'')),r));
}
function showQuick(){
  if(!draft||editing||drag)return;
  const r=sheets[draft.page-1].getBoundingClientRect(), [x,y,w]=draft.rects[0];
  const q=$('quick'),mx=r.left+(x+w/2)*r.width,ty=r.top+y*r.height;
  const v=viewer.getBoundingClientRect();
  if(ty>innerHeight||ty<v.top-5){q.hidden=true;return}
  q.hidden=false;
  q.style.left=clamp(mx-q.offsetWidth/2,5,innerWidth-q.offsetWidth-5)+'px';
  q.style.top=(ty>v.top+q.offsetHeight+10?ty-q.offsetHeight-9:ty+28)+'px';
}
const lineRight=l=>l.x.at(-1);
function nearest(lines,x,y,col){
  let best=Infinity,index=-1;
  lines.forEach((l,i)=>{
    if(col!==undefined&&l.c!==col)return;
    const dx=Math.max(l.x[0]-x,x-lineRight(l),0),dy=Math.abs(l.y+l.h/2-y);
    const d=dy+(col===undefined?dx*.65:Math.min(dx*.6,.007));
    if(d<best){best=d;index=i}
  });
  return col===undefined&&best>.025?-1:index;
}
function offset(row,x){
  let best=0;
  for(let i=1;i<row.x.length;i++){
    if(Math.abs(row.x[i]-x)<Math.abs(row.x[best]-x))best=i;
  }
  return best;
}
function chooseText(start,x,y,word=false){
  const {page,index}=start, lines=pages[page-1].lines,first=lines[index];
  let a=index,b=nearest(lines,x,y,first.c);if(b<0)return null;
  let from=offset(first,start.x),to=offset(lines[b],x);
  if(word){
    b=a;
    const edge=first.x.findIndex(v=>v>x);
    const pos=clamp(edge<0?first.t.length-1:edge-1,0,first.t.length-1);
    const matches=[...first.t.matchAll(/[\p{L}\p{N}]+(?:[-.'’][\p{L}\p{N}]+)*/gu)];
    const m=matches.find(m=>pos>=m.index&&pos<m.index+m[0].length);
    if(!m)return null;from=m.index;to=from+m[0].length;
    if(/\p{Script=Han}/u.test(m[0])&&Intl.Segmenter){
      const hit=new Intl.Segmenter('zh',{granularity:'word'}).segment(first.t).containing(pos);
      from=hit.index;to=from+hit.segment.length;
    }
    const prev=lines[index-1],next=lines[index+1];
    if(from===0&&prev?.join&&prev.t.endsWith('-')&&prev.c===first.c){
      const tail=prev.t.match(/[a-z0-9]+-$/i);
      if(tail){a--;from=tail.index}
    }
    if(to===first.t.length-1&&first.join&&first.t.endsWith('-')&&next?.c===first.c){
      const head=next.t.match(/^[a-z0-9]+/i);
      if(head){b++;to=head[0].length}
    }
  }
  if(a>b||(a===b&&from>to)){[a,b]=[b,a];[from,to]=[to,from]}
  const segments=[];
  for(let j=a;j<=b;j++){
    const l=lines[j];if(l.c!==first.c)continue;
    let f=j===a?from:0,t=j===b?to:l.t.length;
    while(f<t&&/\s/.test(l.t[f]))f++;
    while(t>f&&/\s/.test(l.t[t-1]))t--;
    if(t>f)segments.push([j,f,t]);
  }
  if(!segments.length)return null;
  return fromSegments(page,segments,pages);
}
function chooseArea(start,x,y){
  const {page}=start, left=Math.min(x,start.x),top=Math.min(y,start.y),w=Math.abs(x-start.x),h=Math.abs(y-start.y);
  if(w<.003||h<.0025)return null;
  const rect=[left,top,w,h];
  return {page,rects:[rect],quote:'',context:areaContext(pages[page-1].lines,rect)};
}
function pointer(e,s){
  const r=s.getBoundingClientRect();
  return [clamp((e.clientX-r.left)/r.width,0,1),clamp((e.clientY-r.top)/r.height,0,1)];
}
function onDown(e){
  const sheet=e.target.closest('.page');
  if(!sheet||!sheet.classList.contains('ready')||e.target.closest('button')||e.button!==0||!e.isPrimary)return;
  if(!hideEditor())return;
  clearDraft();
  const page=+sheet.dataset.page, [x,y]=pointer(e,sheet);
  const index=nearest(pages[page-1].lines,x,y);
  drag={page,sheet,index,x,y,clientX:e.clientX,clientY:e.clientY,id:e.pointerId,moved:false};
  sheet.setPointerCapture(e.pointerId);
  if(e.pointerType==='mouse')e.preventDefault();
}
function onMove(e,last=false){
  if(!drag||e.pointerId!==drag.id)return;
  if(Math.hypot(e.clientX-drag.clientX,e.clientY-drag.clientY)<3&&!drag.moved)return;
  drag.moved=true;const [x,y]=pointer(e,drag.sheet);
  if(tool==='area')paintDraft(chooseArea(drag,x,y),true);
  else if(drag.index>=0)paintDraft(chooseText(drag,x,y));
}
function onUp(e){
  if(!drag||e.pointerId!==drag.id)return;
  onMove(e,true);const start=drag;drag=null;
  if(!start.moved){
    const hit=notes.slice().reverse().find(a=>a.page===start.page&&a.rects.some(([x,y,w,h])=>start.x>=x&&start.x<=x+w&&start.y>=y&&start.y<=y+h));
    if(hit&&tool==='select'){focusNote(hit,false);return}
    if(active){active='';renderMarks();renderList()}
    if(tool!=='select'&&tool!=='area'&&start.index>=0)paintDraft(chooseText(start,start.x,start.y,true));
    else return;
  }
  finishSelection();
}
function finishSelection(){
  if(!draft){tell(tool==='area'?'请拖出一个矩形':'没有选到文字，图表和公式可使用「框选」');return}
  if(draft.quote.length>20000||draft.rects.length>1000){tell('选区过长，请分段标记');clearDraft();return}
  if(tool==='select'){
    $('ime').value='';$('ime').focus({preventScroll:true});showQuick();
  }else showEditor(draft,tool);
}
function setupTools(){
  viewer.addEventListener('pointerdown',onDown);
  viewer.addEventListener('pointermove',onMove);
  viewer.addEventListener('pointerup',onUp);
  viewer.onpointercancel=()=>{if(drag){drag=null;clearDraft()}};
  viewer.ondblclick=e=>{
    const s=e.target.closest('.page');
    if(!s||editing||e.target.closest('button')||tool!=='select')return;
    const page=+s.dataset.page,[x,y]=pointer(e,s),index=nearest(pages[page-1].lines,x,y);
    if(index>=0){paintDraft(chooseText({x,y,page,index},x,y,true));finishSelection()}
  };
  document.addEventListener('copy',e=>{
    if(draft&&!editing&&draft.quote&&e.clipboardData){
      e.clipboardData.setData('text/plain',draft.quote);e.preventDefault();
    }
  });
  const typeToReplace=e=>{
    if(!e.isComposing&&draft&&!editing&&$('ime').value){
      const s=$('ime').value;$('ime').value='';showEditor(draft,'replace',s)
    }
  };
  $('ime').oninput=typeToReplace;
  $('ime').oncompositionend=()=>queueMicrotask(()=>typeToReplace({}));
  window.addEventListener('keydown',e=>{
    if($('manual').open||e.isComposing)return;
    if(e.key==='Escape'){
      if(hideEditor()){clearDraft();setTool('select');closeMobile()}return;
    }
    if(e.target.matches('textarea,input:not(#ime),select')){
      if((e.ctrlKey||e.metaKey)&&e.key==='Enter'&&editing)$('editor').requestSubmit();
      return;
    }
    if(e.ctrlKey||e.metaKey){
      if(e.key.toLowerCase()==='z'){e.preventDefault();historyStep(e.shiftKey)}
      if(e.key.toLowerCase()==='s'){e.preventDefault();$('export').click()}
      return;
    }
    if(draft&&!editing){
      if(e.key==='Backspace'||e.key==='Delete'){e.preventDefault();showEditor(draft,'strike')}
      if(e.key==='Enter'){e.preventDefault();showEditor(draft,'replace')}
    }else if(!editing){
      if(e.key==='ArrowLeft'||e.key==='ArrowRight'){e.preventDefault();jump(current+(e.key==='ArrowRight'?1:-1))}
      if(e.key==='PageUp'||e.key==='PageDown'){e.preventDefault();viewer.scrollBy(0,viewer.clientHeight*.88*(e.key==='PageDown'?1:-1))}
    }
  });
}

