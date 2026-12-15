// Keep references inside their own isolated document. Revealing a control
// never clicks, submits, reads form fields, or reproduces a request.
(() => {
  "use strict";
  if (globalThis.__deSiteActions) return;
  const records=new Map(),ids=new WeakMap();
  function title(el) {
    if (!el?.isConnected || (el.localName!=="button" && el.getAttribute("role")!=="button" &&
        !(el.localName==="input" && ["button","submit"].includes(el.type)))) return;
    if (el.closest("[inert],[hidden],[aria-hidden=true],[aria-disabled=true],[disabled],[contenteditable=true]") ||
        el.matches(":disabled,a[href],[data-file-url],[data-download-url],[data-attachment-url]")) return;
    const label=(el.getAttribute("aria-label") || el.getAttribute("title") ||
      (el.localName==="input"?el.getAttribute("value"):el.textContent)||"").replace(/\s+/g," ").trim();
    if (!label || label.length>90 || !/^(?:export(?:ar)?|gerar|generate|baixar|download|descargar)\b/i.test(label) ||
        !/\b(?:csv|pdf|xlsx?|docx?|pptx?|zip|mp3|mp4|json|png|jpe?g|relatório|planilha|report|spreadsheet)\b/i.test(label)) return;
    if (!el.getClientRects().length || getComputedStyle(el).visibility==="hidden") return;
    return label;
  }
  function observe(el) {
    if (records.size>=24) return;
    const label=title(el);
    if (!label) return;
    if (!ids.has(el)) ids.set(el,crypto.randomUUID());
    const id=ids.get(el);
    records.set(id,{el,label,page:location.href});
    return {id,title:label};
  }
  browser.runtime.onMessage.addListener((msg,sender)=>{
    if (sender.id!==browser.runtime.id || sender.tab) return;
    if (msg.type==="forgetScan" && msg.documentKey===globalThis.__deDocument?.id) {
      records.clear();
      globalThis.__deMaterials?.begin();
      delete globalThis.__deResponseTypes;
      return;
    }
    if (msg.type!=="showControl") return;
    const item=records.get(msg.id);
    if (!item || item.page!==location.href || title(item.el)!==item.label ||
        globalThis.__deDocument?.id!==msg.documentKey) return Promise.resolve(false);
    item.el.scrollIntoView({block:"center",inline:"nearest"});
    item.el.focus({preventScroll:true});
    return Promise.resolve(true);
  });
  globalThis.__deSiteActions={observe,begin:()=>records.clear()};
})();
