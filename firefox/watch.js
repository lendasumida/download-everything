(() => {
  if (globalThis.__deObserver) return;
  const lesson=/(^|\.)hotmart\.com(?:\.br)?$/.test(location.hostname) /* local lesson fixture */;
  const selector = "img,picture,source,video,audio,track,iframe,a[download],[data-download-url]" +
    (lesson ? ',button,a,[role="button"],[role="tabpanel"],hot-button,hot-link' : "");
  let timer;
  const changed = () => {
    if (timer || document.hidden) return;
    timer = setTimeout(() => {
      timer = null;
      browser.runtime.sendMessage({type:"changed"}).then(ok => { if (!ok) stop(); }).catch(stop);
    }, 850);
  };
  const observer = new MutationObserver(records => {
    for (const r of records) {
      if (r.type === "attributes" ? r.target.matches(selector) :
        Array.from(r.addedNodes).some(n => n.nodeType === 1 && (n.matches(selector) || n.querySelector(selector) ||
          (lesson && /\b(?:download|baixar|descargar)\b/i.test(n.textContent.slice(0,1800)))))) {
        changed();
        break;
      }
    }
  });
  function stop() {
    observer.disconnect();
    clearTimeout(timer);
    document.removeEventListener("loadedmetadata",changed,true);
    document.removeEventListener("encrypted",changed,true);
    document.removeEventListener("playing",changed,true);
    document.removeEventListener("click",changed,true);
    browser.runtime.onMessage.removeListener(receive);
    delete globalThis.__deObserver;
  }
  function receive(msg) { if (msg.type === "unwatch") stop(); }
  observer.observe(document, {subtree:true,childList:true,attributes:true,
    attributeFilter:["src","srcset","data-src","data-original","poster","data-iurl","data-full","aria-selected","data-srcset"]});
  document.addEventListener("loadedmetadata",changed,true);
  document.addEventListener("encrypted",changed,true);
  document.addEventListener("playing",changed,true);
  if (lesson) document.addEventListener("click",changed,true);
  browser.runtime.onMessage.addListener(receive);
  globalThis.__deObserver=observer;
})();
