// Isolated world. Observe only the current document. Keep one boolean per
// element for an encryption indication. Do not read event payloads or keys.
(() => {
  "use strict";
  const scope=globalThis.__deDocument;
  if (!scope || scope.url!==location.href) return;
  if (globalThis.__deObserver?.scope===scope) return;
  globalThis.__deObserver?.stop();
  const lesson=/(^|\.)hotmart\.com(?:\.br)?$/.test(location.hostname) /* local lesson fixture */;
  const downloadLink='a[href],area[href],a[download],a[type],[data-download-url],[data-file-url],[data-attachment-url],[data-download],[data-filename],[data-file],[data-href],[data-media-url],[data-file-src],[data-pdf-url],[data-audio-src]';
  let selector = "img,picture,source,video,audio,track,iframe," +downloadLink+
    (lesson ? ',button,a,[role="button"],[role="tabpanel"],hot-button,hot-link' : "");
  let timer;
  browser.runtime.sendMessage({type:"watchMode"}).then(mode=>{
    if (mode==="playback") selector="source,video,audio,track,iframe,a[download],[data-download-url],[role=tabpanel]";
  }).catch(stop);
  const changed=()=>{
    if (timer || document.hidden) return;
    timer=setTimeout(()=>{
      timer=null;
      browser.runtime.sendMessage({type:"changed",documentKey:scope.id,url:location.href})
        .then(ok=>{if (!ok) stop();}).catch(stop);
    },200);
  };
  function media(e) {
    const target=e.target;
    if (e.type==="encrypted") scope.encrypted.add(target);
    if (e.type==="emptied" && !target.mediaKeys) scope.encrypted.delete(target);
    changed();
  }
  const events=["loadedmetadata","playing","pause","ended","emptied","encrypted"];
  const {declared,suffix,byExt}=globalThis.__deFiles;
  function isFileLink(href) {
    if (!href) return false;
    try {
      const u=new URL(href,location.href);
      if (!/^https?:$/.test(u.protocol)) return false;
      const ext=suffix(u.pathname);
      return byExt.has(ext) && byExt.get(ext)!=="page" || ext==="m3u8" || ext==="mpd" ||
        ["filename","file","download","name","attachment","fileName"].some(k=>byExt.has(suffix(u.searchParams.get(k))));
    } catch {return false;}
  }
  function relevant(n,oldHref) {
    if (!n.matches(selector)) return false;
    if (n.localName!=="a" && n.localName!=="area") return true;
    return n.hasAttribute("download") || n.hasAttribute("data-filename") || n.hasAttribute("data-download-url") ||
      declared(n.getAttribute("type")) || isFileLink(n.href) || isFileLink(oldHref) ||
      lesson && /download|baixar|descargar/i.test(n.textContent?.slice(0,100)||"");
  }
  function subtree(n) {
    if (n.nodeType!==1) return false;
    if (relevant(n)) return true;
    for (const child of n.querySelectorAll(selector)) if (relevant(child)) return true;
    return lesson && /\b(?:download|baixar|descargar)\b/i.test(n.textContent.slice(0,1800));
  }
  const observer=new MutationObserver(records=>{
    for (const r of records) {
      if (r.type==="attributes"?relevant(r.target,r.attributeName==="href"?r.oldValue:null):
          Array.from(r.addedNodes).some(subtree) || Array.from(r.removedNodes).some(subtree)) {
        changed();
        break;
      }
    }
  });
  function onLessonClick(e) {
    if (e.target?.closest?.('[role="tab"],[role="tabpanel"]')) changed();
  }
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
    for (const event of events) document.removeEventListener(event,media,true);
    document.removeEventListener("click",onLessonClick,true);
    window.removeEventListener("pagehide",stop);
    browser.runtime.onMessage.removeListener(receive);
    if (globalThis.__deObserver?.stop===stop) delete globalThis.__deObserver;
  }
  function receive(msg) { if (msg.type==="unwatch") stop(); }
  observer.observe(document,{subtree:true,childList:true,attributes:true,attributeOldValue:true,
    attributeFilter:["src","srcset","data-src","data-original","poster","data-iurl","data-full","aria-selected","data-srcset","href","download","data-download-url","data-file-url","data-attachment-url","data-download","data-filename","data-file","data-href","data-media-url","data-file-src","data-pdf-url","data-audio-src"]});
  for (const event of events) document.addEventListener(event,media,true);
  if (lesson) document.addEventListener("click",onLessonClick,true);
  window.addEventListener("pagehide",stop,{once:true});
  browser.runtime.onMessage.addListener(receive);
  globalThis.__deObserver={scope,stop};
  // scan.js read currentSrc, paused, readyState and mediaKeys just before
  // installation. Refresh once if playback started in the intervening gap.
  if (Array.from(document.querySelectorAll("video,audio")).some(el=>!el.paused || el.mediaKeys)) changed();
})();
