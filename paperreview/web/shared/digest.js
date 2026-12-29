// Hash the original bytes. UTF-8 is used only for the serialized text index.
async function digest(data){
  if(!globalThis.crypto?.subtle)throw Error('请将文件保存到电脑后，用新版 Chrome 或 Edge 直接打开。');
  const bytes=typeof data==='string'?new TextEncoder().encode(data):data;
  const hash=await crypto.subtle.digest('SHA-256',bytes);
  return Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');
}
