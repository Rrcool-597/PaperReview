// Align PDF.js text runs to the original glyph advances. getTextContent supplies
// Unicode and the run's bounding box, operators give the internal boundaries.
// Use the latter only when the Unicode AND both ends of the run agree.
const rounded=n=>Math.round(n*1e6)/1e6;
const cjk=/[\u2e80-\u9fff\uf900-\ufaff\uff01-\uff60\u{20000}-\u{323af}]/u;
const normalizeGlyphs=s=>s.replace(/[\ufb00-\ufb06\u{1D400}-\u{1D7FF}]/gu,c=>c.normalize('NFKC'));

async function glyphPositions(lib,page,viewport){
  const {OPS:op,Util}=lib, list=await page.getOperatorList();
  const mul=(a,b)=>Util.transform(a,b);
  const stack=[],points=[],identity=[1,0,0,1,0,0];
  let s={ctm:viewport.transform,m:identity,size:0,x:0,y:0,origin:0,lead:0,rise:0,word:0,letter:0,scale:1};
  function move(dx,dy){s.origin+=dx;s.x=s.origin;s.y+=dy}
  function show(chars){
    if(!s.font||s.font.vertical||s.size<=0||!Array.isArray(chars))return;
    const [a,b,c,d,x,y]=mul(s.ctm,s.m),baseline=s.y+s.rise;
    const horizontal=a>0&&s.scale>0&&Math.abs(b)<a*.02;
    for(const ch of chars){
      if(typeof ch==='number'){s.x-=s.scale*ch*s.size/1000;continue}
      if(!ch)continue;
      const width=ch.width*s.size*(s.font.fontMatrix?.[0]||.001)*s.scale;
      const left=x+a*s.x+c*baseline,top=y+b*s.x+d*baseline;
      const t=normalizeGlyphs(ch.unicode||'').replace(/\s/g,'');
      if(horizontal&&width>0&&t&&Number.isFinite(left+top+width)){
        const glyph=[...t];
        glyph.forEach((letter,i)=>points.push({letter,x:left+a*width*i/glyph.length,
          right:left+a*width*(i+1)/glyph.length,y:top}));
      }
      s.x+=width+s.scale*(s.letter+(ch.isSpace?s.word:0));
    }
  }
  for(let i=0;i<list.fnArray.length;i++){
    const args=list.argsArray[i]||[],[u,v]=args;
    switch(list.fnArray[i]){
      case op.save: stack.push({...s});break;
      case op.restore: case op.paintFormXObjectEnd: s=stack.pop()||s;break;
      case op.paintFormXObjectBegin: stack.push({...s});if(u)s.ctm=mul(s.ctm,u);break;
      case op.transform: s.ctm=mul(s.ctm,args);break;
      case op.beginText: s.m=identity;s.x=s.y=s.origin=0;break;
      case op.setFont: s.font=page.commonObjs.has(u)?page.commonObjs.get(u):null;s.size=v;break;
      case op.setTextMatrix: s.m=u?.length===6?u:args;s.x=s.y=s.origin=0;break;
      case op.setLeadingMoveText: s.lead=v;move(u,v);break;
      case op.moveText: move(u,v);break;
      case op.setLeading: s.lead=-u;break;
      case op.nextLine: move(0,s.lead);break;
      case op.setHScale: s.scale=u/100;break;
      case op.setWordSpacing: s.word=u;break;
      case op.setCharSpacing: s.letter=u;break;
      case op.setTextRise: s.rise=u;break;
      case op.showText: case op.showSpacedText: show(u);break;
      case op.nextLineShowText: move(0,s.lead);show(u);break;
      case op.nextLineSetSpacingShowText: s.word=u;s.letter=v;move(0,s.lead);show(args[2]);break;
    }
  }
  const buckets=new Map();
  points.forEach((p,i)=>{
    const k=Math.floor(p.y);
    if(!buckets.has(k))buckets.set(k,[]);
    buckets.get(k).push(i);
  });
  return (text,left,right,y)=>{
    const letters=[...text.replace(/\s/g,'')];
    for(let row=Math.floor(y)-1;row<=Math.floor(y)+1;row++){
      for(const i of buckets.get(row)||[]){
        const first=points[i],last=points[i+letters.length-1];
        if(!last||Math.abs(first.x-left)>.7||Math.abs(last.right-right)>1.2)continue;
        if(letters.every((c,j)=>c===points[i+j].letter&&Math.abs(points[i+j].y-y)<.75
          &&(!j||points[i+j].x>points[i+j-1].x)))return points.slice(i,i+letters.length);
      }
    }
    return null;
  };
}

const measure=document.createElement('canvas').getContext('2d');
function advances(text,left,right,font,matched){
  const result=[],chars=[...text];
  let p=0;
  if(matched){
    for(const letter of chars){
      const x=/\s/.test(letter)?(matched[p-1]?.right??left):matched[p++].x;
      for(let j=0;j<letter.length;j++)result.push(x);
    }
  }else{
    // Fallback for nonstandard fonts and operators. Constrain the estimate
    // to the exact endpoints PDF.js returned for this run.
    measure.font='64px '+(font||'serif');
    const widths=chars.map(c=>measure.measureText(c).width||1);
    const scale=(right-left)/widths.reduce((a,b)=>a+b,0);
    let x=left;
    chars.forEach((letter,i)=>{
      for(let j=0;j<letter.length;j++)result.push(x);
      x+=widths[i]*scale;
    });
  }
  return result;
}

function readingOrder(rows){
  const ordered=rows.sort((a,b)=>(a.y+a.h/2)-(b.y+b.h/2)||a.x[0]-b.x[0]);
  const prose=ordered.filter(l=>l.x.at(-1)-l.x[0]>=.085&&(l.t.match(/[\p{L}\p{N}]/gu)||[]).length>=3);
  let best=-Infinity,gutter;
  for(let i=30;i<=70;i++){
    const x=i/100,left=prose.filter(l=>l.x.at(-1)<=x),right=prose.filter(l=>l.x[0]>=x);
    const pairs=Math.min(left.length,right.length),across=prose.length-left.length-right.length;
    if(!pairs||across>pairs*2)continue;
    const overlap=Math.min(left.at(-1).y,right.at(-1).y)-Math.max(left[0].y,right[0].y);
    if(overlap<-.006||pairs===1&&!left.some(a=>right.some(b=>Math.abs(a.y-b.y)<.006)))continue;
    const score=pairs-across+overlap*.1-Math.abs(x-.5)*.0001;
    if(score>best){best=score;gutter=x}
  }
  if(!gutter)return ordered;
  const result=[],cols=[[],[]];
  function flush(){result.push(...cols[0],...cols[1]);cols[0]=[];cols[1]=[]}
  for(const l of ordered){
    l.c=l.x.at(-1)<=gutter?1:l.x[0]>=gutter?2:0;
    if(l.c)cols[l.c-1].push(l);
    else{flush();result.push(l)}
  }
  flush();
  return result;
}
function markJoins(lines,vocab){
  for(let i=1;i<lines.length;i++){
    const a=lines[i-1],b=lines[i];
    if(a.c!==b.c)continue;
    const last=[...a.t.slice(-2)].at(-1),first=[...b.t.slice(0,2)][0];
    if(cjk.test(last)||cjk.test(first)){
      a.join='hard';continue;
    }
    const left=a.t.match(/([a-z0-9]+)-$/i)?.[1],right=b.t.match(/^[a-z0-9]+/i)?.[0];
    if(left&&right)a.join=vocab.includes((left+right).toLowerCase())&&
      !vocab.includes((left+'-'+right).toLowerCase())?'soft':'hard';
  }
}

async function extractPage(lib,page,vocab){
  const viewport=page.getViewport({scale:1}),{width,height}=viewport;
  const content=await page.getTextContent();
  let match;
  try{match=await glyphPositions(lib,page,viewport)}catch{match=()=>null}
  let current=null,measured=0,total=0;
  const rows=[];
  function finish(){
    if(!current)return;
    const {t,x,base,h,right}=current;
    current=null;
    const xs=x.concat(right).map(v=>rounded(v/width)),y=rounded((base-h*.8)/height),rh=rounded(h/height);
    if(!t.trim()||y<0||rh<=0||y+rh>1.000001||xs[0]<0||xs.at(-1)>1||
      xs.some((v,i)=>!Number.isFinite(v)||i&&v<xs[i-1]))return;
    rows.push({t,x:xs,y,h:rh,c:0});
  }
  for(const item of content.items){
    if(!item.str?.trim()||item.width<=0){if(item.hasEOL)finish();continue}
    const [a,b,c,d,left,base]=lib.Util.transform(viewport.transform,item.transform);
    const h=Math.hypot(c,d),right=left+item.width*(page.userUnit||1);
    if(!(h>0&&a>0)||Math.abs(b)>.035*a||item.dir!=='ltr'){finish();continue}
    const value=normalizeGlyphs(item.str).replace(/\s+/g,' ');
    const glyphs=match(value,left,right,base);
    total+=value.length;if(glyphs)measured+=value.length;
    const xs=advances(value,left,right,content.styles[item.fontName]?.fontFamily,glyphs);
    let lo=0,hi=value.length;
    while(lo<hi&&value[lo]===' ')lo++;
    while(hi>lo&&value[hi-1]===' ')hi--;
    let t=value.slice(lo,hi);
    const pos=xs.slice(lo,hi),end=xs[hi]??right;
    const gap=pos[0]-current?.right;
    if(current&&(Math.abs(current.base-base)>.46*Math.max(h,current.h)||
      gap>.95*Math.max(h,current.h)||pos[0]<=current.x.at(-1)))finish();
    if(!current)current={t:'',x:[],h,base,right:end};
    else{
      const threshold=cjk.test(current.t.at(-1))||cjk.test(t[0]) ? .2 : .108;
      if(gap>threshold*Math.min(h,current.h)){
        current.t+=' ';current.x.push(current.right);
      }
      if(h<.85*current.h&&/^[\d+\u2212-]+$/.test(t)){
        const rise=(current.base-base)/current.h;
        const digits=rise>.24?'⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻':rise<-.1?'₀₁₂₃₄₅₆₇₈₉₊₋₋':'';
        if(digits)t=t.replace(/./g,c=>digits['0123456789+−-'.indexOf(c)]);
      }
      if(h>current.h){current.h=h;current.base=base}
    }
    current.t+=t;current.x.push(...pos);current.right=end;
    if(item.hasEOL)finish();
  }
  finish();
  const lines=readingOrder(rows);
  markJoins(lines,vocab);
  return {data:{width,height,lines},measured,total};
}
