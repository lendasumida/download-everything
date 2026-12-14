"use strict";

// A context-menu action grants access to the selected document only. Bind
// to the clicked element or the actual DOM selection, never all page links.
async function analyzeContext(info,tab) {
  if (!tab || tab.incognito || info.editable || !/^https?:\/\//.test(info.pageUrl||tab.url)) return;
  stopPlayback();
  stopFollowing();
  const token=++generation, frameId=info.frameId||0;
  const target={tabId:tab.id,frameIds:[frameId]};
  const context=info.menuItemId==="de-link"?"link":"selection";
  try {
    const [prepared]=await browser.scripting.executeScript({target,args:[context,info.targetElementId??null,info.linkUrl||""],
      func:(type,id,url)=>{
        const anchors=[];
        if (type==="link") {
          const target=id==null?null:browser.menus.getTargetElement(id);
          const el=target?.closest("a[href],area[href]");
          if (el && el.href===url) anchors.push(el);
        } else {
          const selection=getSelection();
          if (!selection || selection.isCollapsed || document.activeElement?.matches("input,textarea,[contenteditable=true]")) return false;
          for (const el of document.querySelectorAll("a[href],area[href]")) {
            if (selection.containsNode(el,true)) anchors.push(el);
            if (anchors.length>=4000) break;
          }
        }
        if (!anchors.length) return false;
        globalThis.__deScope={type,anchors,url:location.href};
        return true;
      }});
    if (token!==generation) return;
    if (!prepared?.result) throw new Error();
    const [frame]=await browser.scripting.executeScript({target,files:["file-types.js","limits.js","scan.js"]});
    if (token!==generation) return;
    const data=frame?.result;
    if (data?.context!==context || !data.items.length && !data.streams.length) throw new Error();
    for (const f of data.items) f.frameId=frameId;
    sourceTab=tab.id;
    currentScan={...data,scanId:crypto.randomUUID(),type:"scan",automatic:false,revision:0};
    send(currentScan,true);
    badge(String(data.items.length),"Analisar esta página • Download Everything");
  } catch {
    if (token===generation) send({type:"error",message:"Não encontrei um arquivo nesse link ou seleção. Tente a página com Alt + Shift + D."},true);
  }
}
for (const [id,title,type] of [["de-link","Analisar este link","link"],["de-selection","Analisar seleção","selection"]]) {
  browser.menus.create({id,title,contexts:[type],documentUrlPatterns:origins});
}
browser.menus.onClicked.addListener((info,tab)=>{
  if (["de-link","de-selection"].includes(info.menuItemId)) analyzeContext(info,tab);
});
