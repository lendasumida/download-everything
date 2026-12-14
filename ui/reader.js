// Runs only in the disposable reader. No app or response metadata is
// exposed to document scripts. The native deadline closes this WebView.
(() => {
  const previous=globalThis.__deRead;
  if (previous) {
    if (previous.url!==location.href) return "changed";
    if (!previous.dirty) return "idle";
    previous.dirty=false;
    return "changedDOM";
  }
  const state={dirty:false,url:location.href};
  const dirty=()=>{state.dirty=true;};
  const selector="a[href],video,audio,img,picture,source,iframe,object,embed,track,[download],[data-download-url],[data-file-url],[data-attachment-url],input[type=password]";
  const observer=new MutationObserver(changes=>{
    if (state.dirty) return;
    for (const change of changes) {
      if (change.type==="attributes" && change.target.matches(selector) ||
        [...change.addedNodes].some(n=>n.nodeType===1 && (n.matches(selector) || n.querySelector(selector)))) {
        dirty();
        return;
      }
    }
  });
  observer.observe(document,{subtree:true,childList:true,attributes:true,
    attributeFilter:["src","srcset","data-src","data-srcset","href","download","poster","data-download-url","data-file-url","data-attachment-url"]});
  document.addEventListener("loadedmetadata",dirty,true);
  document.addEventListener("load",e=>{if(e.target?.localName==="img")dirty();},true);
  globalThis.__deRead=state;
  return "first";
})();
