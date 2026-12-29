// Read only explicitly delimited data blocks. Never navigate to or execute an
// imported HTML file. The author should select their own saved copy.
function dataBlock(text,id,type='application/json'){
  const start='<script id="'+id+'" type="'+type+'">';
  const offset=text.indexOf(start),end=text.indexOf('<'+'/script>',offset+start.length);
  if(offset===-1||end===-1||text.indexOf(start,offset+1)!==-1)throw Error('请选送审时留存的 HTML 审阅网页。');
  return text.slice(offset+start.length,end);
}
async function readOriginal(file){
  const html=await file.text();
  const {doc}=JSON.parse(dataBlock(html,'payload')),index=dataBlock(html,'index');
  if(typeof doc?.name!=='string'||!/\.pdf$/i.test(doc.name)||!Number.isInteger(doc.pages)||doc.pages<1||
    doc.sourceSha256!==null&&!/^[a-f0-9]{64}$/.test(doc.sourceSha256))throw Error('审阅网页中的稿件信息不完整。');
  const pdf=unbase64(dataBlock(html,'pdf','application/octet-stream'));
  if(await digest(pdf)!==doc.sha256||await digest(index)!==doc.layerSha256)
    throw Error('PDF 或文字索引与原审阅网页不一致。');
  const pages=JSON.parse(index);
  if(!Array.isArray(pages)||pages.length!==doc.pages)throw Error('页数与原审阅页不一致。');
  return {doc,pdf,pages};
}
function tokens(text){
  return text.normalize('NFKC').toLowerCase().replace(/\u00ad/g,'')
    .match(/\p{Script=Han}|(?:(?!\p{Script=Han})\p{L})+|\p{N}+(?:\.\p{N}+)?/gu)||[];
}
function buildIndex(files){
  const words=[],loc=[],byWord=new Map();
  for(const {filename,body} of files){
    const rows=body.split(/\r\n?|\n/);
    const hasPreamble=body.includes('\\begin{document}');
    let inBody=!hasPreamble;
    for(const [n,raw] of rows.entries()){
      let line=raw.replace(/(?<!\\)%.*/,'');
      if(!inBody&&line.includes('\\begin{document}')){
        line=line.split('\\begin{document}').at(-1);inBody=true;
      }
      if(!inBody)continue;
      const terms=tokens(line.replace(/\\(?:label|ref|cite|eqref|pageref|includegraphics)\*?(?:\[[^\]]*])?\{[^}]*\}/g,' ')
        .replace(/\\[a-zA-Z]+/g,' '));
      for(const term of terms){
        if(!byWord.has(term))byWord.set(term,[]);
        byWord.get(term).push(words.length);words.push(term);loc.push({filename,line:n+1});
      }
    }
    words.push(null);loc.push(null);
  }
  function matches(terms){
    return (byWord.get(terms[0])||[]).filter(pos=>terms.every((word,i)=>words[pos+i]===word));
  }
  return item=>{
    if(!files.length)return '未选择源文件，请对照 PDF 定位。';
    if(item.type==='area')return '按页码和框选位置核对图、表或公式。';
    let search=tokens(item.quote),hits=matches(search),joined=false;
    if(!hits.length&&/[-‐]/.test(item.quote)){
      search=tokens(item.quote.replace(/(?<=[a-z])[-‐]\s*(?=[a-z])/gi,''));
      hits=matches(search);joined=true;
    }
    if(!hits.length)return '未找到连续原文，请检查断词、公式或引用。';
    if(hits.length>1){
      const around=tokens(item.context);
      const offsets=around.map((_,i)=>i).filter(i=>search.every((v,j)=>around[i+j]===v));
      if(offsets.length===1){
        const offset=offsets[0];
        for(const n of [8,4,2,1]){
          const begin=Math.max(0,offset-n),end=Math.min(around.length,offset+search.length+n);
          const cand=hits.filter(k=>around.slice(begin,end).every((v,j)=>words[k+begin-offset+j]===v));
          if(cand.length===1){hits=cand;break}
        }
      }
    }
    const location=i=>{
      const {filename,line}=loc[i],last=loc[i+search.length-1].line;
      return filename+' · 第 '+line+(last!==line?'–'+last:'')+' 行';
    };
    if(hits.length>1)return '匹配 '+hits.length+' 处，请核对上下文。候选包括 '+hits.slice(0,2).map(location).join('，');
    return '候选位置　'+location(hits[0])+(joined?'（已合并疑似断词）':'');
  };
}
function markdown(doc,items,hints,sourceStatus,reviewHash){
  const out=['# 审阅意见待确认清单','','    '+doc.name.replace(/[\r\n]/g,' '),'',
    '共 '+items.length+' 条。'+sourceStatus,'所有批注均为待核对的审阅意见。作者逐条确认后再修改源稿。','',
    '- PDF SHA-256  '+doc.sha256,'- 文字索引 SHA-256  '+doc.layerSha256,
    '- 送审源码 SHA-256  '+(doc.sourceSha256||'未绑定'),'- 回传 JSON SHA-256  '+reviewHash,''];
  for(const [index,a] of items.entries()){
    out.push('## '+a.id+' · 第 '+a.page+' 页 · '+labels[a.type],'');
    for(const [label,value] of [['选中原文',a.quote],['印刷断行',a.visibleQuote!==a.quote?a.visibleQuote:''],
      ['建议改为',a.replacement],['批注',a.comment],['附近原文',a.context],['定位',hints[index]]]){
      // All user strings remain indented literal text, even Markdown links or HTML.
      if(value)out.push('    '+label+'  '+value.replace(/\r\n?|\n/g,'\n      '));
    }
    out.push('    选区 [左, 顶, 宽, 高]  '+JSON.stringify(a.rects),'');
    if(/\d/.test(a.quote+a.replacement))out.push('涉及数字，请核对数值、单位和相关表述。','');
    out.push('- [ ] 待作者确认','');
  }
  return out.join('\n');
}
function syncInputs(){
  $('originalName').textContent=originalFile?.name||'选择审阅网页';
  $('originalInfo').textContent=originalFile?'已选中 · 点击更换':'作者留存的 HTML 文件';
  $('reviewName').textContent=reviewFile?.name||'选择批注文件';
}
function resetReport(){
  checklistFile=null;$('entries').replaceChildren();
  $('reportContent').hidden=true;$('reportEmpty').hidden=false;
  $('downloadList').hidden=true;$('inspect').hidden=!collecting;
  message(collecting?'仅生成待确认清单，原始文件保持不变。':defaultText);
}
async function areaImage(pdf,item){
  const page=await pdf.getPage(item.page),canvas=await draw(page,1450);
  const [x,y,w,h]=item.rects[0],W=canvas.width,H=canvas.height;
  const crop=elem('canvas',''),pad=16;
  crop.width=Math.ceil(w*W)+2*pad;crop.height=Math.ceil(h*H)+2*pad;
  const ctx=crop.getContext('2d');
  ctx.fillStyle='white';ctx.fillRect(0,0,crop.width,crop.height);
  ctx.drawImage(canvas,pad-x*W,pad-y*H);ctx.strokeStyle='#168175';ctx.lineWidth=2;ctx.strokeRect(pad,pad,w*W,h*H);
  const img=elem('img','');img.alt='第 '+item.page+' 页框选区域';img.src=crop.toDataURL('image/jpeg',.9);
  canvas.width=canvas.height=crop.width=crop.height=1;page.cleanup();return img;
}
async function inspect(){
  resetReport();message('正在核对版本、原文与坐标…');
  const {doc,pdf,pages}=await readOriginal(originalFile);
  const raw=await reviewFile.arrayBuffer(),data=parseReview(new TextDecoder('utf-8',{fatal:true}).decode(raw));
  const items=validateReview(data,doc,pages).sort((a,b)=>a.page-b.page||a.rects[0][1]-b.rects[0][1]||a.id.localeCompare(b.id));
  const {files,hash}=await readSources();
  if(doc.sourceSha256&&hash&&doc.sourceSha256!==hash)throw Error('源文件版本不一致。请选送审时的同一组文件，或移除源码后只核对 PDF。');
  const sourceStatus=!hash?'未核对源文件。':doc.sourceSha256?'源文件版本一致。':'送审时未绑定源码，候选行号仅供参考。';
  const locate=buildIndex(files),hints=items.map(locate);
  const md=markdown(doc,items,hints,sourceStatus,await digest(raw));
  const fragment=document.createDocumentFragment();
  let areaDoc=null,crops=0;
  try{
    for(const [i,a] of items.entries()){
      const card=elem('article','');
      card.append(elem('strong',a.id+'　'+labels[a.type]+' · 第 '+a.page+' 页'));
      if(a.type==='area'&&crops++<24){
        try{areaDoc??=await openDocument(pdf);card.append(await areaImage(areaDoc,a))}
        catch{card.append(elem('p','请在送审网页中查看框选。'))}
      }
      if(a.quote)card.append(elem('p',a.quote,['replace','strike'].includes(a.type)?'old':''));
      if(a.replacement)card.append(elem('p',a.replacement,'new'));
      if(a.comment)card.append(elem('p',a.comment));
      card.append(elem('small',hints[i]));fragment.append(card);
    }
  }finally{await areaDoc?.destroy()}
  $('entries').replaceChildren(fragment);
  $('reportTitle').textContent=items.length+' 条审阅意见';
  $('reportSummary').textContent='PDF、文字索引及选区已核对。'+sourceStatus+(crops>24?'仅预览前 24 个框选。':'');
  $('reportEmpty').hidden=true;$('reportContent').hidden=false;$('report').scrollTop=0;
  checklistFile=new File([md],baseName(doc.name)+'_待确认.md',{type:'text/markdown;charset=utf-8'});
  $('downloadList').hidden=false;$('inspect').hidden=true;
  message('整理完成。请逐条确认后再修改源稿。','success');
}
