// Imported text is data. Never parse a review as markup or code.
const key='paperreview/v1:'+doc.sha256+':'+doc.sourceSha256+':'+doc.layerSha256+':'+doc.name;
let baseline='[]',localAvailable=true;
const serialize=()=>JSON.stringify(notes);
function envelope(){
  return {schema:'paperreview/v1',document:doc,nextId,exportedAt:new Date().toISOString(),annotations:notes};
}
function canStore(items){
  if(new Blob([JSON.stringify({...envelope(),annotations:items})]).size>fileLimit){tell('批注超过 16 MiB，请先分批导出');return false}
  return true;
}
const check=data=>validateReview(data,doc,pages);
function isDirty(){return serialize()!==baseline}
function persist(){
  const dirty=isDirty();
  if(localAvailable){
    try{localStorage.setItem(key,JSON.stringify({...envelope(),dirty}))}
    catch{localAvailable=false}
  }
  const status=$('status');
  const msg=dirty?(localAvailable?'已暂存 · 待导出':'未暂存 · 请导出'):notes.length?'批注已保存':'本地文档';
  status.classList.toggle('pending',dirty);
  status.innerHTML=svg(dirty?'Save':notes.length?'CircleCheck':'HardDrive');
  status.append(document.createTextNode(msg));
  status.title=dirty?'离开前请点击导出批注':'仅在本机处理，未上传文档';
  $('export').classList.toggle('dirty',dirty);
}
function setupFiles(){
  try{
    const saved=localStorage.getItem(key);
    if(saved){
      const data=JSON.parse(saved);notes=check(data);nextId=data.nextId;baseline=data.dirty?null:serialize();
      if(notes.length)tell('已恢复本机的 '+notes.length+' 条记录');
    }
  }catch{localAvailable=false;tell('本机暂存不可用，请及时导出批注')}
  $('import').onclick=()=>{if(editing)return tell('请先保存或取消正在编辑的批注');$('file').click()};
  $('file').onchange=async e=>{
    const file=e.target.files[0];e.target.value='';if(!file||editing)return;
    try{
      if(file.size>fileLimit)throw Error('文件超过 16 MiB');
      const raw=new TextDecoder('utf-8',{fatal:true}).decode(await file.arrayBuffer());
      const data=parseReview(raw),values=check(data);
      if(editing)return tell('请先完成正在编辑的批注');
      if((notes.length||isDirty())&&JSON.stringify(values)!==serialize()
        &&!confirm('导入的 '+values.length+' 条批注将替换本页现有的 '+notes.length+' 条记录。若要保留，请取消并先导出。继续导入？'))return;
      clearDraft();setTool('select');nextId=data.nextId;notes=values;baseline=serialize();
      historyPast=[];historyFuture=[];active='';$('filter').value='all';openNotes();redraw();$('list').scrollTop=0;
      tell('已导入 '+notes.length+' 条批注');
    }catch(err){tell(err instanceof SyntaxError?'无法读取 JSON，请选择导出的批注文件':err.message)}
  };
  $('export').onclick=()=>{
    if(editing)return tell('请先保存或取消正在编辑的批注');
    const file=envelope(),blob=new Blob([JSON.stringify(file)],{type:'application/json'});
    const link=elem('a');link.href=URL.createObjectURL(blob);
    link.download=doc.name.slice(0,-4)+'_批注_'+file.exportedAt.slice(0,19).replace(/\D/g,'')+'.json';
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),60000);
    baseline=serialize();persist();tell('已请求下载 '+notes.length+' 条批注，请保留下载的 JSON 文件');
  };
  window.addEventListener('beforeunload',e=>{if(editing||isDirty()){e.preventDefault();e.returnValue=true}});
}
setupView();setupUI();setupTools();setupFiles();redraw();startReader();
