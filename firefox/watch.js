// Isolated world. Observe only the current document. Keep one boolean per
// element for an encryption indication. Do not read event payloads or keys.
(() => {
  "use strict";
  const scope=globalThis.__deDocument;
  if (!scope || scope.url!==location.href) return;
  if (globalThis.__deObserver?.scope===scope) return;
  globalThis.__deObserver?.stop();
  const lesson=/(^|\.)hotmart\.com(?:\.br)?$/.test(location.hostname) /* local lesson fixture */;
  let selector = "img,picture,source,video,audio,track,iframe,a[download],[data-download-url]" +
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
  const observer=new MutationObserver(records=>{
    for (const r of records) {
      if (r.type==="attributes" ? r.target.matches(selector) :
          [...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1 && (n.matches(selector) || n.querySelector(selector) ||
            (lesson && /\b(?:download|baixar|descargar)\b/i.test(n.textContent.slice(0,1800)))))) {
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
  observer.observe(document,{subtree:true,childList:true,attributes:true,
    attributeFilter:["src","srcset","data-src","data-original","poster","data-iurl","data-full","aria-selected","data-srcset"]});
  for (const event of events) document.addEventListener(event,media,true);
  if (lesson) document.addEventListener("click",onLessonClick,true);
  window.addEventListener("pagehide",stop,{once:true});
  browser.runtime.onMessage.addListener(receive);
  globalThis.__deObserver={scope,stop};
  // scan.js read currentSrc, paused, readyState and mediaKeys just before
  // installation. Refresh once if playback started in the intervening gap.
  if (Array.from(document.querySelectorAll("video,audio")).some(el=>!el.paused || el.mediaKeys)) changed();
})();
