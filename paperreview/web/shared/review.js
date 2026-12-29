// The reader and the desktop authoring page use the same integrity checks.
const labels={replace:'修订',strike:'删除',highlight:'高亮',comment:'批注',area:'框选'};
const fileLimit=16*1024*1024;
const validString=s=>typeof s==='string'&&!/[\ud800-\udfff]/u.test(s);
const cutText=(s,n)=>s.slice(0,n).replace(/[\ud800-\udbff]$/,'');
function areaContext(lines,[x,y,w,h]){
  const nearby=lines.filter(l=>l.y>y-.018&&l.y<y+h+.04&&l.x.at(-1)>x&&l.x[0]<x+w);
  return cutText(nearby.map(l=>l.t).join(' '),1200);
}
// Reject duplicate fields, including equivalent escaped spellings.
function parseReview(raw){
  const result=JSON.parse(raw);
  const stack=[];
  for(const m of raw.matchAll(/"(?:[^"\\]|\\.)*"\s*:?|[{}]/g)){
    const token=m[0];
    if(token==='{')stack.push(new Set());
    else if(token==='}')stack.pop();
    else if(token.endsWith(':')){
      const key=JSON.parse(token.slice(0,-1)),keys=stack.at(-1);
      if(keys.has(key))throw Error('批注文件含重复字段');
      keys.add(key);
    }
  }
  return result;
}
function textOf(rows,start=0,end=rows.at(-1)?.t.length){
  return rows.reduce((s,l,i)=>{
    if(i){
      const j=rows[i-1].join;
      if(j==='soft'&&s.endsWith('-'))s=s.slice(0,-1);
      else if(j!=='hard')s+=' ';
    }
    return s+l.t.slice(i===0?start:0,i===rows.length-1?end:undefined);
  },'').trim();
}
// Keep the verbatim line breaks and the joined, searchable quote. Both can
// be reconstructed from the versioned local text layer without trusting JSON.
function fromSegments(page,segments,pages){
  const lines=pages[page-1].lines,rects=[],parts=[];
  let prev=-1;
  for(const segment of segments){
    if(!Array.isArray(segment)||segment.length!==3||!segment.every(Number.isInteger))throw Error('选区索引无效');
    const [j,f,t]=segment,l=lines[j];
    if(!l||j<=prev||f<0||t<=f||t>l.t.length)throw Error('文字位置与论文不符');
    if(prev>=0&&l.c!==lines[prev].c)throw Error('文字选区跨栏');
    if(!validString(l.t.slice(f,t)))throw Error('选区截断了一个字符');
    const w=l.x[t]-l.x[f];if(w<=0)throw Error('选区宽度无效');
    rects.push([l.x[f],l.y,w,l.h]);
    parts.push({t:l.t.slice(f,t),join:l.join});prev=j;
  }
  const first=segments[0][0];
  const nearby=lines.slice(Math.max(0,first-1),prev+2).filter(l=>l.c===lines[first].c);
  return {page,segments,rects,context:cutText(textOf(nearby),20000),visibleQuote:parts.map(p=>p.t).join('\n'),quote:textOf(parts)};
}
function validateReview(data,doc,pages){
  const expect=(test,msg='文件格式有误，未更改现有批注')=>{if(!test)throw Error(msg)};
  const d=data?.document;
  expect(data?.schema==='paperreview/v1','请导入本审阅网页导出的 JSON 文件');
  expect(d&&Object.keys(doc).every(k=>d[k]===doc[k]),'稿件版本不匹配，未导入批注');
  const items=data.annotations;
  const dateOk=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\dT/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString()===s;
  expect(dateOk(data.exportedAt)&&Array.isArray(items)&&items.length<=3000);
  expect(Number.isInteger(data.nextId)&&data.nextId>0&&data.nextId<=1000000);
  const ids=new Set();
  return items.map(a=>{
    expect(a&&typeof a.id==='string'&&/^R(?:[0-9]{3}|[1-9][0-9]{3,5})$/.test(a.id)&&a.id!=='R000'&&+a.id.slice(1)<data.nextId&&!ids.has(a.id));
    ids.add(a.id);
    expect(Object.hasOwn(labels,a.type)&&typeof a.type==='string'&&Number.isInteger(a.page)&&a.page>=1&&a.page<=pages.length);
    expect(dateOk(a.createdAt)&&dateOk(a.updatedAt));
    for(const key of ['quote','comment','replacement','context'])expect(validString(a[key])&&a[key].length<=20000);
    expect(a.type==='area'||a.quote.trim());expect(a.type!=='comment'||a.comment.trim());expect(a.type!=='replace'||a.replacement.trim());
    expect(Array.isArray(a.rects)&&a.rects.length>=1&&a.rects.length<=1000);
    for(const r of a.rects){
      expect(Array.isArray(r)&&r.length===4&&r.every(n=>Number.isFinite(n)&&n>=0&&n<=1.000001));
      const [x,y,w,h]=r;expect(w>0&&h>0&&x+w<=1.000001&&y+h<=1.000001);
    }
    const {id,type,page,rects,quote,context,replacement,comment,createdAt,updatedAt}=a;
    const entry={id,type,page,rects,quote,context,replacement,comment,createdAt,updatedAt};
    expect(type==='replace'||!replacement,'此类标记不能携带替换文字');
    if(type==='area'){
      expect(rects.length===1&&!quote&&a.segments===undefined&&a.visibleQuote===undefined);
      expect(areaContext(pages[page-1].lines,rects[0])===context,'框选位置与附近原文不符');
    }else{
      expect(type!=='area'&&Array.isArray(a.segments)&&a.segments.length===rects.length);
      const ref=fromSegments(page,a.segments,pages);
      expect(context===ref.context&&quote===ref.quote&&a.visibleQuote===ref.visibleQuote&&
        rects.every((r,i)=>r.every((v,j)=>Math.abs(ref.rects[i][j]-v)<1e-6)),
        '选区、原文或坐标与当前稿件不一致，未导入');
      entry.segments=a.segments;entry.visibleQuote=a.visibleQuote;
    }
    return entry;
  });
}
