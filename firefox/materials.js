// Firefox isolated world only. A lesson attachment can have a site button instead
// of a URL. Keep the actual element here, never forward a selector or session data.
(() => {
  "use strict";
  const allowed = location.protocol === "https:" && /(^|\.)hotmart\.com(?:\.br)?$/i.test(location.hostname)
    /* local lesson fixture */;
  if (!allowed || globalThis.__deMaterials?.additional) return;

  const clickable = 'button,a,[role="button"],[role="link"],input[type="button"],hot-button,hot-link';
  const verb = /^(?:download|baixar|fazer download|descarregar|descargar)(?: (?:do |o |el )?(?:arquivo|anexo|material|file|archivo))?$/i;
  const ext = /\.(?:pdf|mp3|m4a|aac|wav|flac|ogg|opus|weba|zip|7z|rar|epub|docx?|pptx?|xlsx?|csv|txt|odt|ods|odp|rtf|srt|vtt)(?=$|[^a-z0-9])/gi;
  const size = /\b\d{1,7}(?:[.,]\d{1,3})?\s*(?:[KMGT]i?)?B\b/i;
  const clean = value => (value || "").replace(/\s+/g, " ").trim();
  const parent = node => node.parentElement || node.getRootNode().host;
  const actions = new Map(), ids = new WeakMap();
  const found = new Set(), rows = new Set();

  function control(el) {
    if (!(el instanceof HTMLElement)) return;
    // Some design systems use a span and a separate icon, with a listener on the row.
    const label = el.getAttribute("aria-label") || el.getAttribute("title");
    const text = el.childElementCount <= 4 && el.childNodes.length <= 12 &&
      (el.firstChild || label) &&
      Array.from(el.childNodes).some(n => n.nodeType === 3 && verb.test(clean(n.nodeValue)));
    if (!text && !verb.test(clean(label)) && !(el.type === "button" && verb.test(clean(el.value)))) return;
    const button = el.closest(clickable) || el;
    if (!button.matches(clickable) && getComputedStyle(button).cursor !== "pointer") return;
    if (button.closest('form,[inert],[hidden],[aria-hidden="true"],[aria-disabled="true"],[disabled],[contenteditable="true"]') ||
        button.matches(":disabled") || !button.isConnected || !button.getClientRects().length ||
        !button.checkVisibility({visibilityProperty:true,opacityProperty:true}) ||
        getComputedStyle(button).pointerEvents === "none") return;
    const visible = clean(button.innerText || button.value);
    if (visible && !verb.test(visible) && !verb.test(clean(label))) return;
    return button;
  }

  // Require one unambiguous filename in a small enclosing row. Read individual
  // text nodes, since an inline filename and its type may have no separating space.
  function describe(button) {
    for (let row=button, depth=0; row && row!==document.body && depth<8; row=parent(row), depth++) {
      if (row.childElementCount>24 || row.textContent.length>1800) break;
      const names=new Set();
      const consider=value=>{
        const s=clean(value);
        if (!s || s.length>450) return;
        const matches=[...s.matchAll(ext)];
        if (matches.length>1) { names.add(""); return; }
        if (matches.length===1) {
          const m=matches[0];
          const name=s.slice(0,m.index+m[0].length).replace(/^(?:Download|Baixar|Descargar)\s+/i,"");
          if (name.length>m[0].length && name.length<=220) names.add(name);
        }
      };
      const walker=document.createTreeWalker(row,NodeFilter.SHOW_TEXT);
      let text;
      while ((text=walker.nextNode())) {
        if (text.parentElement?.closest('script,style,svg,[hidden],[aria-hidden="true"]')) continue;
        consider(text.nodeValue);
      }
      if (!names.size) {
        for (const n of [row,...row.querySelectorAll("[title],[data-filename],[download]")]) {
          consider(n.getAttribute("data-filename") || n.getAttribute("download") || n.title);
        }
      }
      if (names.size>1 || names.has("")) return;
      if (!names.size) continue;
      const [name]=names;
      const sizeLabel=clean((row.innerText || row.textContent).match(size)?.[0]);
      return {row,name,sizeLabel};
    }
  }

  function link(button) {
    const raw=button.getAttribute("href") || button.getAttribute("data-download-url") ||
      button.getAttribute("data-file-url") || button.getAttribute("data-attachment-url");
    if (!raw || raw.trim().startsWith("#")) return "";
    try {
      const u=new URL(raw,document.baseURI);
      if (!/^https?:$/.test(u.protocol) || u.username || u.password || u.href===location.href) return "";
      return u.href;
    } catch { return ""; }
  }

  function observe(el) {
    const button=control(el);
    if (!button || found.has(button) || found.size>=250) return;
    const record=describe(button);
    if (!record || rows.has(record.row)) return;
    const {row,...file}=record;
    rows.add(row);
    found.add(button);
    const url=link(button);
    if (url) return {...file,url};
    const signature=JSON.stringify([location.href,file.name,file.sizeLabel]);
    if (ids.get(button)?.signature!==signature) ids.set(button,{signature,id:crypto.randomUUID()});
    const actionId=ids.get(button).id;
    actions.set(actionId,{el,button,file,page:location.href});
    return {...file,button:true,actionId,url:""};
  }
  // Use the scanner's exact row rules while waiting for a lazy panel. Counting
  // must not register any actions or invalidate the preceding scan.
  function visibleRows(limit, collect=false, scope=document) {
    const seen=new Set(), roots=[scope];
    const result=[];
    let visited=0;
    for (const root of roots) {
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT);
      let el;
      while ((el=walker.nextNode()) && ++visited<=85000) {
        if (el.shadowRoot && roots.length<150) roots.push(el.shadowRoot);
        if (collect) {
          const file=observe(el);
          if (file) result.push(file);
          if (result.length>=limit) return result;
          continue;
        }
        const button=control(el);
        if (!button) continue;
        const record=describe(button);
        if (record) seen.add(record.row);
        if (seen.size>=limit) return seen.size;
      }
      if (visited>85000) break;
    }
    return collect ? result : seen.size;
  }
  globalThis.__deMaterials={
    begin() { found.clear(); rows.clear(); actions.clear(); },
    observe,
    visibleCount(limit,scope) { return visibleRows(limit,false,scope); },
    additional() { return visibleRows(250,true); }
  };

  browser.runtime.onMessage.addListener((msg,sender)=>{
    if (msg.type!=="material" || sender.id!==browser.runtime.id || sender.tab) return;
    const prior=actions.get(msg.actionId);
    if (!prior || prior.page!==location.href || document.hidden || !prior.el.isConnected ||
        control(prior.el)!==prior.button || link(prior.button)) return Promise.resolve(false);
    const current=describe(prior.button);
    if (!current || current.name!==prior.file.name || current.sizeLabel!==prior.file.sizeLabel) return Promise.resolve(false);
    // Only the exact visible control selected by the user, on the original lesson.
    prior.button.click();
    return Promise.resolve(true);
  });
})();
