// Only data shipped inside this HTML can be used for PDF resources.
const offlineData=JSON.parse(document.getElementById('binary').textContent);
class OfflineResources {
  async fetch({kind,filename}){
    if(!Object.hasOwn(offlineData,kind)||!Object.hasOwn(offlineData[kind],filename))
      throw Error('缺少离线 PDF 资源 '+filename);
    return Uint8Array.from(atob(offlineData[kind][filename]),c=>c.charCodeAt(0));
  }
}
const pdfOptions={useWorkerFetch:false,BinaryDataFactory:OfflineResources,
  isEvalSupported:false,useWasm:true,useSystemFonts:false,cMapPacked:true};
