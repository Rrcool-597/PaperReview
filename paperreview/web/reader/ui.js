// The UI displays suggestions only. It neither accepts changes nor writes to the manuscript.
const tools={
  select:['选择','MousePointer2','#4659d1','#edf0ff','拖动选中文字，双击选词'],
  replace:['修订','PenLine','#3952c5','#ecf0ff','选中需要替换的文字'],
  highlight:['高亮','Highlighter','#9b6a00','#fff4c8','拖动选中要高亮的文字'],
  strike:['删除线','Strikethrough','#bb4149','#ffedef','选中建议删除的文字'],
  area:['框选','SquareDashed','#097c74','#ddf6f3','在图表或公式上拖出矩形'],
  comment:['批注','MessageSquareText','#7750b8','#f1ecff','选择一段原文，添加批注']
};
const kinds=Object.keys(tools).slice(1);
function color(el,type){
  el.style.setProperty('--note',tools[type][2]);el.style.setProperty('--wash',tools[type][3]);return el;
}
const selected=a=>a.id===active;
function renderMarks(){
  const buckets=new Map();
  for(const a of notes){
    if(!buckets.has(a.page))buckets.set(a.page,[]);
    buckets.get(a.page).push(a);
  }
  for(const [i,s] of sheets.entries()){
    const group=s.querySelector('.marks'),items=buckets.get(i+1)||[], slots=[[],[]];
    const frag=document.createDocumentFragment();
    const step=22/s.offsetHeight;
    for(const a of items){
      const selectedClass=selected(a)?' chosen':'';
      for(const rect of a.rects){
        const m=color(box(elem('span','mark '+a.type+selectedClass),rect),a.type);m.dataset.id=a.id;frag.append(m);
      }
      const [x,y,w,h]=a.rects[0],side=x+w/2>.5?1:0;
      let anchor=clamp(y+h/2,.02,.98);
      while(slots[side].some(p=>Math.abs(p-anchor)<step-.00001)&&anchor<.98)anchor+=step;
      slots[side].push(anchor);
      const pin=color(elem('button','pin'+selectedClass,a.id),a.type);
      pin.dataset.id=a.id;pin.style.top=(100*Math.min(.98,anchor))+'%';pin.style.left=side?'95.9%':'4.1%';
      pin.title=[tools[a.type][0],a.replacement||a.comment||a.quote].join(' · ').slice(0,140);
      pin.onclick=e=>{e.stopPropagation();if(hideEditor())focusNote(a,false)};
      frag.append(pin);
    }
    group.replaceChildren(frag);
    const thumb=thumbsUI[i];thumb.querySelector('em')?.remove();
    if(items.length)thumb.append(elem('em','',items.length));
  }
}
function badge(type){
  const span=color(elem('span','badge',tools[type][0]),type);span.insertAdjacentHTML('afterbegin',svg(tools[type][1]));return span;
}
function renderList(){
  const list=$('cards'),filter=$('filter').value;
  $('count').textContent=notes.length;$('count').classList.toggle('nonzero',!!notes.length);
  $('filterName').textContent=filter==='all'?'全部':tools[filter][0];
  list.replaceChildren();
  const display=notes.filter(a=>filter==='all'||filter===a.type)
    .sort((a,b)=>a.page-b.page||a.rects[0][1]-b.rects[0][1]||a.rects[0][0]-b.rects[0][0]);
  for(const a of display){
    const card=color(elem('article','card'+(selected(a)?' active':'')),a.type);card.tabIndex=0;card.dataset.id=a.id;
    const row=elem('div','row'), edit=makeIcon('Pencil','编辑 '+a.id),remove=makeIcon('Trash2','删除 '+a.id);
    row.append(badge(a.type),elem('span','meta',a.id+' · 第 '+a.page+' 页'),edit,remove);card.append(row);
    if(a.type==='replace'||a.type==='strike'){
      const p=elem('p');p.append(elem('del','',a.quote));
      if(a.type==='replace')p.append('  ',elem('ins','',a.replacement));card.append(p);
    }else if(a.quote)card.append(elem('blockquote','',a.quote));
    if(a.visibleQuote?.includes('\n')){
      const detail=elem('details','verbatim');detail.append(elem('summary','','核对原始断行'),elem('blockquote','',a.visibleQuote));
      detail.onclick=e=>e.stopPropagation();card.append(detail);
    }
    if(a.comment)card.append(elem('p','',a.comment));
    if(a.type==='area'&&!a.comment)card.append(elem('p','meta','查看框选区域'));
    edit.onclick=e=>{e.stopPropagation();if(!hideEditor())return;
      focusNote(a,false);jump(a.page,a.rects[0]);showEditor(a,a.type)};
    remove.onclick=e=>{e.stopPropagation();if(!hideEditor())return;
      change(notes.filter(b=>b.id!==a.id),'');tell('已删除 '+a.id+'，可以撤销')};
    card.onclick=()=>{if(hideEditor())focusNote(a,true)};
    card.onkeydown=e=>{if(e.target===card&&(e.key==='Enter'||e.key===' ')){e.preventDefault();card.click()}};
    list.append(card);
  }
  $('empty').hidden=!!notes.length||!!editing;
  $('noMatch').hidden=!notes.length||!!display.length||!!editing;
  $('undo').disabled=!historyPast.length||!!editing;$('redo').disabled=!historyFuture.length||!!editing;
}
function focusNote(a,go){
  clearDraft();active=a.id;
  if(!go)openNotes();else closeMobile();
  if($('filter').value!==a.type)$('filter').value='all';
  renderList();renderMarks();
  const c=$('cards').querySelector('.active');
  if(!go)c?.scrollIntoView({block:'nearest'});
  if(go)jump(a.page,a.rects[0]);
}
function redraw(){renderMarks();renderList();persist()}
function change(values,focus){
  if(!canStore(values))return false;
  historyPast.push(notes);if(historyPast.length>80)historyPast.shift();
  historyFuture=[];notes=values;active=focus;redraw();
  if(focus)$('cards').querySelector('.active')?.scrollIntoView({block:'nearest'});
  return true;
}
function historyStep(redo){
  const from=redo?historyFuture:historyPast,to=redo?historyPast:historyFuture;
  if(editing||!from.length)return;
  clearDraft();to.push(notes);notes=from.pop();active='';redraw();tell(redo?'已重做':'已撤销');
}
function commit(a){
  const timestamp=new Date().toISOString();
  const fresh=!a.id;
  if(fresh&&(nextId>999999||notes.length>=3000)){tell('本轮批注已达上限，请先导出');return false}
  const entry={...a,updatedAt:timestamp};
  if(fresh){entry.createdAt=timestamp;entry.id='R'+String(nextId++).padStart(3,'0')}
  if(!validString(entry.comment)||!validString(entry.replacement)||entry.comment.length>20000||entry.replacement.length>20000){
    if(fresh)nextId--;
    tell('批注或替换文字过长，或含有不完整的字符。请分段保存。');
    return false;
  }
  const next=fresh?[...notes,entry]:notes.map(b=>b.id===a.id?entry:b);
  if(!canStore(next)){if(fresh)nextId--;return false}
  $('filter').value='all';hideEditor(true);clearDraft();setTool('select');
  change(next,entry.id);
  if(innerWidth>820){openNotes();$('cards').querySelector('.active')?.scrollIntoView({block:'nearest'})}
  else{closeMobile();tell('已保存 '+entry.id)}
  return true;
}
function showEditor(item,type,typed){
  const data={quote:'',comment:'',replacement:'',context:'',...item,type};
  if(type==='strike'||type==='highlight'){if(!item.id){commit(data);return}}
  editing=data;openNotes();$('quick').hidden=true;
  $('editTitle').replaceChildren(badge(type));$('editPage').textContent='第 '+data.page+' 页';
  $('quote').textContent=data.quote;$('quote').hidden=!data.quote;
  $('replacementGroup').hidden=type!=='replace';$('replacement').required=type==='replace';
  $('replacement').value=typed??data.replacement;
  $('comment').value=data.comment;$('comment').required=type==='comment';
  $('comment').placeholder=type==='comment'?'输入批注意见':'填写批注（可选）';
  $('editor').hidden=false;renderList();$('list').scrollTop=0;
  (type==='replace'?$('replacement'):$('comment')).focus({preventScroll:true});
}
function hideEditor(force=false){
  if(!editing)return true;
  if(!force&&($('replacement').value!==editing.replacement||$('comment').value!==editing.comment)&&!confirm('放弃还未保存的编辑？'))return false;
  editing=null;$('editor').hidden=true;clearDraft();renderList();setTool('select');return true;
}
function setupUI(){
  $('editor').onsubmit=e=>{
    e.preventDefault();
    const replacement=$('replacement').value, comment=$('comment').value;
    if(editing.type==='replace'&&!replacement.trim())return tell('请输入替换文字，或使用删除线');
    if(editing.type==='comment'&&!comment.trim())return tell('请输入批注意见');
    commit({...editing,replacement,comment});
  };
  $('cancel').onclick=$('cancelAlt').onclick=()=>{if(hideEditor())closeMobile()};
  $('undo').onclick=()=>historyStep(false);$('redo').onclick=()=>historyStep(true);
  $('filter').onchange=renderList;
  for(const [type,[name,icon,,,hint]] of Object.entries(tools)){
    const b=elem('button','tool');b.title=hint;b.setAttribute('aria-label',name);b.dataset.tool=type;
    b.innerHTML=svg(icon);b.append(elem('span','',name));
    b.onclick=()=>{if(!hideEditor())return;
      if(draft&&type!=='area'&&type!=='select'){showEditor(draft,type);return}
      clearDraft();setTool(type===tool?'select':type);closeMobile()
    };
    $('tools').append(b);
    if(type!=='select'){
      $('filter').add(new Option(name,type));
      if(type!=='area'){
        const q=b.cloneNode(true);q.removeAttribute('data-tool');q.setAttribute('data-action',type);
        q.onclick=()=>{if(draft)showEditor(draft,type)};$('quick').append(q);
      }
    }
  }
  const copy=makeIcon('Copy','复制选中文字');
  copy.onclick=async()=>{try{await navigator.clipboard.writeText(draft.quote);tell('原文已复制')}catch{tell('请按 Ctrl / ⌘ + C 复制')}};
  $('quick').append(elem('i','divider'),copy);setTool('select');
}
