// The extension may only open the local Materials panel of the current lesson.
function lessonPage(value) {
  try {
    const url=new URL(value);
    return (url.protocol==="https:" && !url.username && !url.password &&
      (url.hostname==="club.hotmart.com" ||
       (/(^|\.)hotmart\.com(?:\.br)?$/i.test(url.hostname) && /\/club\/[^/]+\/products\/[^/]+\/content\/[^/]+/i.test(url.pathname))))
      /* local lesson URL */;
  } catch { return false; }
}

// Serialized by Firefox. Return only a state and a count, never a DOM excerpt.
async function openLessonPanel(page, automatic) {
  const requested=new URL(page);
  const identity=requested.origin+requested.pathname;
  const samePage=()=>window===window.top && location.origin+location.pathname===identity;
  const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
  const result=(state,expected=0)=>({state,expected});
  if (!samePage()) return result("changed");
  if (document.hidden) return result("hidden");
  if (automatic && globalThis.__deLesson===identity) return result("preserved");

  const clean=s=>(s||"").normalize("NFKD").replace(/[\u0300-\u036f\u200b-\u200f\ufeff]/g,"")
    .replace(/\s+/g," ").trim().toLowerCase();
  const title=/^(?:materiais|materiales|materials)(?: (?:da aula|de apoio|complementares|de la clase))?(?:\s*[([·:–-]?\s*(\d{1,3})\s*[\])]?)?$/;
  const description=/^(?:descricao|description|descripcion)(?: da aula| de la clase)?$/;
  const tabs='[role="tab"],hot-tab,hot-tab-item';
  const controls=tabs+',button,[role="button"],a';
  const unsafe='form,[download],[data-download-url],[data-file-url],[aria-disabled=true],[disabled],[hidden],[inert],[aria-hidden=true],[contenteditable=true]';
  const visible=el=>el.isConnected && el.getClientRects().length>0 &&
    el.checkVisibility({visibilityProperty:true,opacityProperty:true});
  const parent=el=>el.parentElement || el.getRootNode().host;
  // Hotmart Club uses Radix Tabs. Its generated prefix changes per render.
  // Match the paired trigger and local tab panel, never an arbitrary button
  // whose label happens to contain the word "Materiais".
  function lessonTrigger() {
    const scope=document.getElementById("lesson-tabs");
    if (!scope) return null;
    const button=scope.querySelector('[role="tablist"] button[type="button"][role="tab"][id$="-trigger-materials"][aria-controls$="-content-materials"]');
    if (!button || !visible(button)) return null;
    const panel=document.getElementById(button.getAttribute("aria-controls"));
    if (!panel || !scope.contains(panel) || !panel.matches('[role="tabpanel"]') ||
        panel.getAttribute("aria-labelledby")!==button.id ||
        (!button.hasAttribute("data-radix-collection-item") && button.dataset.slot!=="tabs-trigger")) return null;
    if (button.closest(unsafe) || button.matches(':disabled,[data-disabled]') || button.closest("a[href]"))
      return {reason:"disabled"};
    const match=clean(button.textContent).match(title) || clean(button.getAttribute("aria-label")).match(title);
    if (!match) return null;
    if (match[1]!==undefined && !Number(match[1])) return {reason:"empty"};
    return {button,panel,advertised:Number(match[1]||0)};
  }
  const near=(a,b)=>{
    if (a===b || a.contains(b) || b.contains(a)) return false;
    const ax=a.getBoundingClientRect(), bx=b.getBoundingClientRect();
    if (Math.abs((ax.top+ax.bottom-bx.top-bx.bottom)/2)<28 &&
        Math.abs(ax.left-bx.left)<480) return true;
    for (let p=parent(a),n=0;p && p!==document.body && n<4;n++,p=parent(p))
      if (p.contains(b) && (p.matches('[role=tablist],nav,ul,hot-tabs') || p.childElementCount<10)) return true;
    return false;
  };
  function findTab() {
    const radix=lessonTrigger();
    if (radix) return radix;
    const roots=[document], labels=[], others=[];
    let visited=0, reason="missing";
    for (const root of roots) {
      const walker=document.createTreeWalker(root,NodeFilter.SHOW_ELEMENT);
      let el;
      while ((el=walker.nextNode()) && ++visited<=85000) {
        if (el.shadowRoot && roots.length<150) roots.push(el.shadowRoot);
        if (!(el instanceof HTMLElement) || el.matches("script,style,template,noscript,body,html,head") ||
            el.childElementCount>14 || el.childNodes.length>32) continue;
        // Read labels and badges together, even when their DOM text is split
        // into spans. Avoid taking a full text snapshot of a large player.
        const aria=clean(el.getAttribute("aria-label") || el.getAttribute("title"));
        const contents=el.textContent;
        if (!aria && !/(?:mater|descr)/i.test(contents)) continue;
        const words=contents.length<180 ? clean(contents) : "";
        const direct=Array.from(el.childNodes).filter(n=>n.nodeType===3 && n.nodeValue.length<110).map(n=>n.nodeValue).join(" ");
        const text=[words,aria,clean(direct)];
        const hit=text.map(v=>v.match(title)).find(Boolean);
        if (hit && labels.length<80) {
          if (visible(el)) labels.push({el,hit});
          else if (reason==="missing") reason="hiddenLabel";
        }
        if (others.length<30 && text.some(v=>description.test(v)) && visible(el)) others.push(el);
      }
      if (visited>85000) break;
    }

    const candidates=new Map();
    for (const {el,hit} of labels) {
      let button=el.closest(controls) || el;
      if (button!==el && others.some(other=>button.contains(other))) button=el;
      if (!visible(button) || button.closest(unsafe) || el.closest(unsafe) || button.matches(":disabled")) {
        reason="disabled"; continue;
      }
      // Don't promote text inside unrelated links, download controls or forms.
      const link=button.closest("a[href]");
      const href=link?.getAttribute("href").trim();
      if (link && (link.hasAttribute("target") || (href && !/^#[\w-]*$/.test(href)))) {
        reason="navigation"; continue;
      }
      if (!button.matches(controls) && button.querySelector(controls+',input,[download]')) continue;
      const semantic=button.matches(tabs);
      const neighbor=others.some(other=>near(button,other));
      if (!semantic && !neighbor) { reason="unconfirmed"; continue; }
      const raw=clean(button.innerText || button.textContent);
      const aria=clean(button.getAttribute("aria-label") || button.getAttribute("title"));
      const name=raw.match(title) || aria.match(title);
      if (!name && (button!==el || raw.length>64)) continue;
      if (/\b(?:baixar|download|descargar|excluir|delete)\b/.test(raw+" "+aria)) continue;
      const count=name?.[1] ?? hit[1];
      if (count!==undefined && Number(count)===0) { reason="empty"; continue; }
      const advertised=Number(count || 0);
      const pointer=getComputedStyle(button).cursor==="pointer";
      const score=Number(semantic)*8+Number(neighbor)*6+Number(button.matches(controls))*4+
        Number(pointer)*2+Number(advertised>0)*2+Number(!!name);
      const old=candidates.get(button);
      if (!old || old.score<score) candidates.set(button,{button,advertised,score});
    }
    const ranked=[...candidates.values()].sort((a,b)=>b.score-a.score);
    const best=ranked[0];
    if (!best) return {reason};
    if (ranked.some(other=>other.score===best.score && !best.button.contains(other.button) &&
        !other.button.contains(best.button))) return {reason:"ambiguous"};
    return best;
  }

  // With slow lesson navigation the tab strip may only appear after the page
  // is interactive. Stop if the user changes tab or starts interacting with it.
  let interrupted=false;
  const interrupt=event=>{ if (event.isTrusted) interrupted=true; };
  document.addEventListener("pointerdown",interrupt,true);
  document.addEventListener("keydown",interrupt,true);
  try {
    let match=findTab();
    for (const ms of [160,320,550,720]) {
      if (match.button || !["missing","hiddenLabel","unconfirmed"].includes(match.reason)) break;
      await wait(ms);
      if (!samePage() || document.hidden || interrupted) return result("changed");
      match=findTab();
    }
    if (!match.button) return result(match.reason);
    const {button,advertised,panel}=match;
    const minimum=Math.max(1,advertised);
    const ready=()=>globalThis.__deMaterials?.visibleCount(minimum,panel?.isConnected?panel:document)>=minimum;
    if (!samePage() || document.hidden || interrupted || !visible(button)) return result("changed");
    globalThis.__deLesson=identity;
    const selected=()=>button.matches('[aria-selected=true],[aria-current=true],[data-state=active]');
    const already=selected();
    if (ready()) return result("ready",advertised);
    if (!already && panel) {
      // Radix listens to keydown and mousedown, not a standalone click.
      // Activate the identified trigger directly without moving the page's focus.
      button.dispatchEvent(new KeyboardEvent("keydown",{
        key:"Enter",code:"Enter",bubbles:true,cancelable:true,composed:true
      }));
    } else if (!already) {
      // A local anchor is only a tab switch. Never navigate, including to "#".
      const link=button.closest("a[href]");
      const block=event=>event.preventDefault();
      if (link) link.addEventListener("click",block,{once:true});
      try { button.click(); }
      finally { if (link) link.removeEventListener("click",block); }
    }
    for (const ms of [110,150,200,300,400,600,800,1000]) {
      await wait(ms);
      if (!samePage() || document.hidden || interrupted) return result("changed");
      if (ready()) return result(already?"ready":"opened",advertised);
    }
    return result(selected()?"waiting":"unchanged",advertised);
  } finally {
    document.removeEventListener("pointerdown",interrupt,true);
    document.removeEventListener("keydown",interrupt,true);
  }
}
