"use strict";
const $ = id => document.getElementById(id);
const bridge = window.chrome.webview;
const send = (cmd, props = {}) => window.ipc.postMessage(JSON.stringify({cmd, ...props}));
const kinds = {
  image: ["Imagens", "image"], banner: ["Banners", "wallpaper"], video: ["Vídeos", "video"],
  audio: ["Áudios", "audio-lines"], document: ["Documentos", "file-text"],
  archive: ["Compactados", "archive"], subtitle: ["Legendas", "file-text"],
  technical: ["Recursos do site", "layers"], other: ["Outros", "file-box"]
};
const labels = {
  running:"Baixando", paused:"Pausado", queued:"Na fila", done:"Concluído",
  canceled:"Cancelado", error:"Falhou", disconnected:"Sem conexão"
};
const chosen = new Set();
let page = "explore", category = "", results = null, shown = [], jobs = [], settings = {};
let busy = false, toastTimer, previewIndex;
const el = (tag, cls = "", text = "") => {
  const node = document.createElement(tag);
  node.className = cls;
  if (text) node.textContent = text;
  return node;
};
function icon(name) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns, "svg");
  const use = document.createElementNS(ns, "use");
  use.setAttribute("href", "icons.svg#" + name);
  svg.setAttribute("aria-hidden", "true");
  svg.append(use);
  return svg;
}
document.querySelectorAll("[data-icon]").forEach(i => i.append(icon(i.dataset.icon)));

function button(name, title, callback) {
  const b = el("button", "iconBtn");
  b.title = title;
  b.setAttribute("aria-label", title);
  b.append(icon(name));
  b.onclick = callback;
  return b;
}

// Preferências visuais ficam no perfil local do painel do WebView2.
const darkSystem=matchMedia("(prefers-color-scheme: dark)");
const quietSystem=matchMedia("(prefers-reduced-motion: reduce)");
const wideScreen=matchMedia("(min-width: 680px)");
function preference(key,fallback) {
  try { return localStorage.getItem("maré."+key)||fallback; } catch { return fallback; }
}
function remember(key,value) {
  try { localStorage.setItem("maré."+key,value); } catch { /* runtime sem armazenamento persistente */ }
}
let tone=preference("theme","system"), less=preference("reduce","0")==="1";
if (!["dark","light","system"].includes(tone)) tone="system";
Waves.mount($("navLine"),"nav");
Waves.mount($("scanLine"),"scan");
Waves.mount($("previewLine"));
function updateLook() {
  const dark=tone==="system"?darkSystem.matches:tone==="dark";
  const reduced=less||quietSystem.matches;
  document.body.classList.toggle("dark",dark);
  document.body.classList.toggle("still",reduced);
  $("theme").replaceChildren(icon(dark?"sun":"moon"));
  describeButton($("theme"),dark?"Usar tema claro":"Usar tema escuro");
  document.querySelectorAll("[data-tone]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.tone===tone)));
  $("reduce").checked=reduced;
  $("reduce").disabled=quietSystem.matches;
  $("reduce").nextElementSibling.textContent=quietSystem.matches?"Movimento reduzido pelo Windows":"Reduzir movimento";
  send("theme",{tone:dark?"dark":"light"});
  Waves.refresh(reduced);
}
function setTheme(next) {
  tone=next;
  remember("theme",tone);
  updateLook();
}
function describeButton(b,text) {
  b.title=text;
  b.setAttribute("aria-label",text);
}
$("theme").onclick=()=>setTheme(document.body.classList.contains("dark")?"light":"dark");
document.querySelectorAll("[data-tone]").forEach(b=>b.onclick=()=>setTheme(b.dataset.tone));
$("reduce").onchange=()=>{
  less=$("reduce").checked;
  remember("reduce",less?"1":"0");
  updateLook();
};
darkSystem.addEventListener("change",updateLook);
quietSystem.addEventListener("change",updateLook);
updateLook();
new ResizeObserver(()=>$("navLine").water.measure()).observe(document.querySelector(".top nav"));

function notify(message, error = false, queue = false) {
  $("toast").hidden = false;
  $("goQueue").hidden = !queue;
  $("toast").classList.toggle("error", error);
  $("toast").querySelector("span").textContent = message;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $("toast").hidden = true, error ? 8500 : 4200);
}
$("toast").querySelector(".iconBtn").onclick = () => $("toast").hidden = true;
$("goQueue").onclick = () => { $("toast").hidden = true; changePage("downloads"); };
document.querySelectorAll(".close").forEach(b => b.onclick = () => b.closest("dialog").close());
function confirmAction(title, text, label, run) {
  $("confirmTitle").textContent = title;
  $("confirmText").textContent = text;
  $("proceed").textContent = label;
  $("proceed").onclick = () => { $("confirm").close(); run(); };
  $("confirm").showModal();
}

function configure(msg) {
  settings = msg;
  const outdated=msg.connected && msg.version && msg.firefoxVersion!==msg.version;
  const alternate=msg.extensionPath?.endsWith("Download-Everything-"+msg.version+".zip");
  $("versions").textContent="App "+msg.version+(msg.connected ? " · Extensão "+(msg.firefoxVersion||"sem versão informada") : "");
  $("connection").textContent = outdated ? "Atualizar extensão" : msg.connected ? "Firefox conectado" : "Conectar Firefox";
  $("lamp").classList.toggle("ok", msg.connected && !outdated);
  syncFollow();
  $("follow").setAttribute("aria-pressed", String(msg.following));
  $("follow").querySelector("span").textContent = msg.following ? "Acompanhando aba" : "Acompanhar aba";
  $("follow").title = msg.following ? "Parar de acompanhar a aba ativa" : "Atualizar a galeria ao trocar de aba no Firefox";
  $("connect").querySelector("span").textContent = outdated?"Atualizar extensão":"Usar aba do Firefox";
  $("connect").title=msg.connected?"Ler a aba autorizada ou usar Alt + Shift + D no Firefox":"Ver instruções de conexão";
  $("folderPath").textContent = msg.folder;
  $("zipPath").textContent = msg.extensionPath;
  $("toggle").textContent = msg.enabled ? "Desativar conexão" : "Ativar conexão";
  $("helpTitle").textContent = outdated ? "Atualizar a extensão" : msg.connected ? "Firefox conectado" : "Conectar o Firefox";
  $("reloadHint").hidden = !outdated || alternate;
  $("helpStatus").textContent = outdated ?
    "App "+msg.version+" · Extensão "+(msg.firefoxVersion||"sem versão informada")+". "+
    (alternate ? "O ZIP antigo está em uso. Em about:debugging, remova apenas a extensão temporária do Download Everything e carregue o novo ZIP abaixo." :
    "Em about:debugging, clique em Recarregar no Download Everything. Se aparecer Firefox conectado, vá ao passo 3.") :
    msg.connected ? "Você já pode analisar abas. Se reiniciar o Firefox, repita estes passos." :
    msg.enabled ? "O conector do Windows está pronto. Carregue a extensão para começar." :
      "Ative a integração nas preferências antes de carregar a extensão.";
  for (const b of document.querySelectorAll("#jobs [data-browser]")) b.disabled = !msg.connected;
  if (results) showMediaStatus();
}
$("preferences").onclick = () => $("settings").showModal();
$("integration").onclick = $("setup").onclick = () => {
  if (!settings.enabled) {
    if (!$("settings").open) $("settings").showModal();
    $("toggle").focus();
    return;
  }
  $("settings").close();
  $("help").showModal();
};
$("toggle").onclick = () => send("integration", {enabled: !settings.enabled});
$("follow").onclick = () => send("follow", {active: !settings.following});
for (const cmd of ["copyDebug", "copyZip", "copyLibrary", "choose", "folder", "zip"]) {
  $(cmd).onclick = () => {
    send(cmd);
    if (cmd.startsWith("copy")) {
      const target = $(cmd).querySelector("i");
      target.replaceChildren(icon("check"));
      setTimeout(() => target.replaceChildren(icon("copy")), 1600);
    }
  };
}

function count(n) { return n === 1 ? "1 arquivo" : n + " arquivos"; }
let entering=true, filtersMenu=null, sideKey, sideIndex;
function syncFollow() {
  const home=entering||!results||busy;
  const holder=$(home?"homeFollow":"galleryFollow");
  if ($("follow").parentElement!==holder) holder.append($("follow"));
  $("follow").hidden=!settings.connected || page==="downloads" || busy || (home && !!results && !settings.following);
}
function loading(active) {
  busy=active;
  const home=entering || busy || !results;
  $("busy").hidden=!active;
  $("welcome").hidden=!home;
  $("gallery").hidden=home;
  $("url").readOnly=active;
  $("clearUrl").hidden=active || !$("url").value;
  $("analyze").replaceChildren(busy?"Cancelar":"Analisar",icon(busy?"x":"arrow-right"));
  $("connect").hidden=active;
  $("back").hidden=active || !results;
  syncFollow();
  Waves.update($("scanLine"),active);
}
function changePage(next,kind=category) {
  hideMenu();
  page=next;
  category=kind;
  $("explore").hidden=page!=="explore";
  $("downloads").hidden=page!=="downloads";
  document.querySelectorAll(".top [data-page]").forEach(b=>{
    if (b.dataset.page===page) b.setAttribute("aria-current","page");
    else b.removeAttribute("aria-current");
  });
  syncFollow();
  $("navLine").water.measure();
  if (page==="explore" && results && !entering) render(true);
  if (page==="downloads") renderJobs();
  if (page!=="explore") $("toast").hidden=true;
}
function finishReader() {
  if (results?.readerActive) send("finishReader",{selectionId:results.selectionId});
}
$("finishReader").onclick=finishReader;
$("useFirefox").onclick=()=>$("connect").click();
function openHome() {
  finishReader();
  if (!busy && !entering) $("url").value="";
  entering=true;
  loading(busy);
  changePage("explore");
  if (!busy) $("url").focus();
}
function returnToGallery() {
  if (!results || busy) return;
  entering=false;
  loading(false);
  changePage("explore");
}
$("home").onclick=$("newLink").onclick=openHome;
$("back").onclick=returnToGallery;
$("connect").onclick=()=>{
  if (!settings.connected || settings.version!==settings.firefoxVersion) {
    $("integration").click();
    return;
  }
  notify("Verificando a aba ativa do Firefox…");
  send("scanActive");
};
function hideMenu(focus=false) {
  if (!filtersMenu) return;
  const {panel,button}=filtersMenu;
  panel.hidden=true;
  button.setAttribute("aria-expanded","false");
  if (focus) button.focus({preventScroll:true});
  filtersMenu=null;
}
for (const id of ["filters","jobFilters"]) {
  const panel=$(id), button=$(id+"Button");
  button.onclick=()=>{
    const wasOpen=!panel.hidden;
    hideMenu();
    if (!wasOpen) {
      panel.hidden=false;
      button.setAttribute("aria-expanded","true");
      filtersMenu={panel,button};
    }
  };
}
for (const name of ["pointerdown","focusin"]) document.addEventListener(name,e=>{
  if (filtersMenu && !filtersMenu.button.parentElement.contains(e.target)) hideMenu();
});

// A lupa e o resultado mantêm a geometria enquanto o campo se revela.
const searchInputs={file:$("filter"),job:$("findJob")};
function searchField(area,open,focus=false) {
  const box=$(area+"Search"),input=searchInputs[area],toggle=$(area+"Open");
  box.parentElement.classList.toggle("searching",open);
  box.inert=!open;
  box.setAttribute("aria-hidden",String(!open));
  input.disabled=!open;
  toggle.setAttribute("aria-expanded",String(open));
  describeButton(toggle,open?"Fechar busca":input.getAttribute("aria-label"));
  if (focus && open) { input.focus();input.select(); }
  else if (focus) toggle.focus({preventScroll:true});
}
function closeSearch(area) {
  const input=searchInputs[area],changed=!!input.value;
  input.value="";
  searchField(area,false,true);
  if (changed) area==="file"?render():renderJobs();
}
for (const area of Object.keys(searchInputs)) {
  $(area+"Open").onclick=()=>searchInputs[area].disabled?searchField(area,true,true):closeSearch(area);
  $(area+"Close").onclick=()=>closeSearch(area);
}
function chip(area,text) {
  const node=$(area+"Chip");
  if (node.hidden===!text && node.querySelector("span").textContent===text) return;
  node.hidden=!text;
  node.querySelector("span").textContent=text;
  node.title=text+" · Limpar filtros";
  const action=$(area==="file"?"filtersButton":"jobFiltersButton");
  action.classList.toggle("active",!!text);
  describeButton(action,text?"Filtro ativo · "+text:area==="file"?"Filtrar arquivos e ajustar exibição":"Filtrar downloads e gerenciar histórico");
}
function resetFilters(clearQuery=false) {
  category="";
  $("format").value=$("scope").value="";
  if (clearQuery) { $("filter").value="";searchField("file",false); }
  render();
}
for (const [type,[title,glyph]] of Object.entries(kinds)) {
  const b=el("button");
  b.dataset.kind=type;
  b.setAttribute("aria-pressed","false");
  const n=el("span","count");
  n.id="count-"+type;
  b.append(icon(glyph),title,n);
  b.onclick=()=>{
    category=category===type?"":type;
    render();
    hideMenu(true);
  };
  $("categories").append(b);
}
document.querySelectorAll(".top [data-page]").forEach(b=>{
  b.onclick=()=>{
    if (b.dataset.page==="explore" && page==="explore" && results && !busy) {
      if (entering) returnToGallery();
      else resetFilters(true);
    } else changePage(b.dataset.page);
  };
});
$("return").onclick=()=>{
  if (!jobs.length) return changePage("explore");
  $("findJob").value=$("jobFilter").value="";
  searchField("job",false);
  renderJobs();
};
$("jobChip").onclick=()=>{ $("jobFilter").value="";renderJobs(); };
$("address").onsubmit=e=>{
  e.preventDefault();
  if (busy) return send("stop");
  if (!$("url").value.trim()) { $("url").focus();notify("Cole o link que deseja analisar.");return; }
  $("toast").hidden=true;
  send("analyze",{url:$("url").value.trim()});
};
$("url").oninput=()=>$("clearUrl").hidden=!$("url").value;
$("url").onfocus=()=>$("url").select();
$("clearUrl").onclick=()=>{ $("url").value="";$("url").oninput();$("url").focus(); };
$("discard").onclick=()=>{ send("clearGallery");setResults(null);$("url").focus(); };
$("reset").onclick=()=>resetFilters(true);
$("fileChip").onclick=$("clearFilters").onclick=()=>resetFilters();
$("filter").oninput=()=>{ if ($("filter").value) searchField("file",true); render(); };
$("format").onchange=$("scope").onchange=()=>render();

const checkedPages=()=>[...$("sitePages").querySelectorAll(":checked")].map(i=>i.value);
function updateChoices() {
  const total=checkedPages().length;
  for (const input of $("sitePages").querySelectorAll("input")) input.disabled=!input.checked && total>=5;
  $("siteCount").textContent=total+" de 5";
  $("startSite").disabled=!total || !$("siteMin").validity.valid;
  $("startSite").textContent=total ? "Buscar em "+total+(total===1?" página":" páginas") : "Buscar nas páginas";
}
$("sitePages").onchange=$("siteMin").oninput=updateChoices;
$("expandPage").onclick=()=>{
  if (!results || results.expired) return;
  const {selectionId,sitePreview:preview}=results;
  if ($("expandPage").getAttribute("aria-busy")==="true") {
    send("stopExpand",{selectionId});
    return;
  }
  if (!preview?.pages.length) {
    if (results.canExpand) send("expand",{selectionId});
    return;
  }
  $("siteDomain").textContent=new URL(results.url).host;
  $("currentPage").hidden=!results.canExpand;
  $("sitePages").replaceChildren(...preview.pages.map(page=>{
    const url=new URL(page), label=el("label","check"), box=el("input");
    box.type="checkbox";
    box.value=page;
    label.title=page;
    label.append(box,el("span","",url.pathname+url.search));
    return label;
  }));
  $("siteExcluded").textContent=[preview.external && "Outros sites ("+preview.external+")",
    preview.restricted && "Links restritos ou ações ("+preview.restricted+")",
    preview.truncated && "Limite de links atingido"].filter(Boolean).join(" · ");
  $("siteExcluded").hidden=!$("siteExcluded").textContent;
  updateChoices();
  $("siteSearch").showModal();
};
$("currentPage").onclick=()=>{
  $("siteSearch").close();
  $("siteNotice").hidden=true;
  send("expand",{selectionId:results.selectionId});
};
$("startSite").onclick=()=>{
  const kind=$("siteKind").value,selectedUrls=checkedPages();
  if (!selectedUrls.length || selectedUrls.length>5 || !$("siteMin").reportValidity()) return;
  $("siteSearch").close();
  send("expand",{selectionId:results.selectionId,scope:{pageLimit:5,depth:1,selectedUrls,
    kinds:kind?[kind]:[],minBytes:1024*Number($("siteMin").value),includeUnknown:$("unknownSize").checked}});
};
$("hideSite").onclick=()=>{$("siteNotice").hidden=true;};
$("showExtra").onclick=()=>{
  $("siteNotice").hidden=true;
  $("filter").value=$("format").value="";
  searchField("file",false);
  $("scope").value="expanded";
  changePage("explore","");
};
function siteProgress(msg) {
  if (!results || results.selectionId!==msg.selectionId || !results.siteSearch) return;
  const p=msg.progress;
  results.siteSearch.added+=msg.items.length;
  if (msg.items.length) {
    results.items.push(...msg.items);
    describeResults();
    if (page==="explore") render(true);
  }
  const n=results.siteSearch.added;
  $("siteReport").textContent=[(msg.done?"Busca encerrada":"Buscando")+" · "+p.visited+"/"+p.total+
    " páginas · "+(n===1?"1 arquivo novo":n+" arquivos novos"),
    p.redirects && "redirecionamentos ignorados ("+p.redirects+")",
    p.restricted && "acesso restrito ("+p.restricted+")",
    p.failed && "falhas de leitura ("+p.failed+")",p.limited && "limite de leitura atingido"].filter(Boolean).join(" · ");
  $("showExtra").hidden=!n;
  if (msg.done) {
    delete results.siteSearch;
    expansion(false);
  }
}
function expansion(active,site=false) {
  if (site && active) {
    results.siteSearch={added:0};
    $("siteReport").textContent="Buscando nas páginas escolhidas…";
    $("siteNotice").hidden=false;
    $("showExtra").hidden=true;
  } else if (!active && results?.siteSearch) {
    $("siteReport").textContent="Busca cancelada. Os arquivos já encontrados foram mantidos.";
    delete results.siteSearch;
  }
  const button=$("expandPage");
  button.hidden=!(results?.canExpand || results?.sitePreview?.pages.length) ||
    results.expired || results.protectedMedia || results.hotmart;
  button.setAttribute("aria-busy",String(active));
  button.title=active ? "Cancelar busca ampliada" :
    "Procurar arquivos públicos nesta página ou em páginas vinculadas. A busca pausa o acompanhamento da aba.";
  button.replaceChildren(icon(active?"loader-circle":"scan-search"),el("span","",active?"Cancelar busca":"Buscar mais"));
  button.setAttribute("aria-label",active?"Cancelar busca":"Buscar mais");
}
const sections = {
  material:["Materiais da aula","file-text"],actions:["Gerados no site","file-text"],
  video:["Vídeos","video"], audio:["Áudios","audio-lines"], image:["Imagens","image"],
  banner:["Banners e fundos","wallpaper"], document:["Documentos","file-text"], archive:["Compactados","archive"],
  subtitle:["Legendas","file-text"], other:["Outros arquivos","file-box"],
  thumb:["Miniaturas e avatares","images"], icon:["Ícones e logotipos","image"],
  font:["Fontes","file"], style:["Folhas de estilo","layers"], script:["Scripts","file"],
  data:["Dados","file-box"], page:["Página HTML","globe"]
};
const secondary = ["thumb","icon","font","style","script","data","page"];
const state = new Map(), selectedSize = new Map(), groups = new Map();
let families = [], byIndex = new Map();
function bucket(section) {
  if (section==="thumb" || section==="icon") return "image";
  return secondary.includes(section) ? "technical" : section;
}
function identity(file) {
  // Two lesson buttons can share every visible field. A legacy button with
  // no opaque ID is intentionally not matched across distinct snapshots.
  if (file.button) return file.actionId ? "material:"+file.actionId : file;
  return file.url + "|" + (file.format || "");
}
function pixels(f) {
  if (f.width || f.height) return (f.width || f.height*1.6)*(f.height || f.width*.75);
  return f.original ? Number.MAX_SAFE_INTEGER : 0;
}
function unresolved() {
  const ready=new Set(results.items.filter(f=>f.kind==="video").map(f=>f.playerId));
  return (results.players||[]).filter(p=>!ready.has(p.id));
}
function regroup() {
  const map = new Map();
  byIndex = new Map();
  results?.items.forEach((f,i) => {
    const player=f.kind==="video" && f.playerId;
    const key = f.kind + ":" + (player ? "bound-"+player : (f.family || "single-"+i));
    if (!map.has(key)) map.set(key,{indexes:[],key});
    const group = map.get(key);
    group.indexes.push(i);
    byIndex.set(i,group);
  });
  families = [...map.values()];
  const list = results?.items;
  for (const g of families) {
    g.indexes.sort((a,b) => pixels(list[b])-pixels(list[a]) || (list[b].bitrate||0)-(list[a].bitrate||0) ||
      Number(list[b].original)-Number(list[a].original) || a-b);
    const items = g.indexes.map(i=>list[i]), best=items[0];
    g.focus = items.some(f=>f.focus);
    g.size = best.width || best.height ? pixels(best) : 0;
    g.label = items.find(f=>f.label)?.label;
    g.origin = items.find(f=>f.origin && f.origin!==results.url)?.origin;
    g.section = best.kind;
    if (best.kind==="image") {
      const tiny = best.width && best.height && Math.max(best.width,best.height)<=120;
      g.section = items.some(f=>f.section==="icon") ? "icon" : items.some(f=>f.banner) ? "banner" :
        best.section==="thumb" || tiny ? "thumb" : "image";
    }
    if (!sections[g.section]) g.section="other";
  }
  for (const key of Object.keys(kinds)) {
    $("count-"+key).textContent = results ? families.filter(g=>bucket(g.section)===key).length+(key==="video"?unresolved().length:0) : "";
  }
}
$("hotmartHelp").onclick=()=>$("hotmartOptions").showModal();

let retryTimer;
function lessonBusy(active) {
  clearTimeout(retryTimer);
  const retry=$("retryLesson");
  retry.setAttribute("aria-busy",String(active));
  retry.disabled=active || !settings.connected;
  retry.textContent=active ? "Procurando…" : "Tentar novamente";
  if (active) retryTimer=setTimeout(()=>lessonBusy(false),11000);
}
$("retryLesson").onclick=()=>{
  const selectionId=results?.selectionId;
  const retry=()=>{
    if (!results?.lessonPanel || results.selectionId!==selectionId) return;
    lessonBusy(true);
    send("retryLesson",{selectionId});
  };
  if (chosen.size) confirmAction("Atualizar os materiais?",
    "A nova leitura da aula vai limpar a seleção atual. Os downloads em andamento continuam normalmente.","Atualizar",retry);
  else retry();
};
function showLessonStatus() {
  const {browser,lessonPanel,items}=results;
  const expected=lessonPanel?.expected||0;
  const amount=items.filter(f=>f.material).length;
  const state=lessonPanel?.state;
  const complete=amount>0 && amount>=expected;
  const ignore=!browser || !lessonPanel || !settings.connected || complete || ["preserved","empty"].includes(state);
  $("lessonStatus").hidden=ignore;
  $("retryLesson").hidden=state==="searching";
  if (ignore) return;
  const hints={
    searching:"Procurando os anexos da aula… Você já pode usar a galeria.",
    missing:"Não encontrei a seção Materiais nesta aula.",
    hiddenLabel:"A seção Materiais está oculta. Deixe a aula visível no Firefox.",
    hidden:"A aba da aula está oculta. Deixe o Firefox visível.",
    unconfirmed:"Encontrei o texto Materiais, mas não consegui identificar a aba da aula.",
    navigation:"Materiais aponta para outra página. Abra a seção no Firefox para conferir.",
    disabled:"O controle de Materiais está indisponível na aula.",
    ambiguous:"Encontrei mais de uma seção Materiais. Abra a seção da aula no Firefox.",
    changed:"A página mudou durante a leitura. Volte à aula no Firefox.",
    unchanged:"Encontrei Materiais, mas a seção não abriu. Tente de novo ou abra a seção no Firefox.",
    waiting:"A seção Materiais abriu. A lista de "+(expected?count(expected):"arquivos")+" ainda não apareceu.",
    ready:"A lista está visível, mas os botões de download não foram reconhecidos.",
    opened:"A seção Materiais abriu, mas os botões de download não foram reconhecidos."
  };
  $("lessonMessage").textContent=amount>0 ? "Encontrei "+amount+" de "+count(expected)+" em Materiais." :
    hints[state] || "O Firefox não conseguiu verificar a seção Materiais desta aula.";
}
$("diagnosticButton").onclick=()=>send("diagnostic",{selectionId:results.selectionId});
$("copyDiagnostic").onclick=()=>{
  send("copyDiagnostic",{selectionId:results.selectionId,player:$("diagnostic").selectedPlayer});
  $("diagnostic").close();
};
$("observePlayback").onclick=()=>send("observePlayback",{
  active:!["watching","permission"].includes(results.playback),selectionId:results.selectionId
});
function playbackControl() {
  const button=$("observePlayback"),state=results.playback;
  button.hidden=!!results.context || !!results.expired || !results.browser || !settings.connected || settings.following || settings.version!==settings.firefoxVersion;
  const active=state==="watching" || state==="permission";
  const title=active?"Parar detecção":"Detectar ao reproduzir";
  button.setAttribute("aria-pressed",String(active));
  button.setAttribute("aria-label",title);
  button.title=active?title:"Observar só esta aba por 20 segundos";
  button.replaceChildren(icon(active?"square":"video"),el("span","",title));
  return ({
    watching:"Observando esta aba por até 20 segundos. Dê play no Firefox se o vídeo estiver pausado.",
    permission:"Confirme no Firefox o acesso ao site do player.",
    changed:"A aba ou a aula mudou. Use Alt + Shift + D para analisar a página atual.",
    denied:"O acesso ao player não foi autorizado. Os arquivos já encontrados continuam disponíveis.",
    finished:"Leitura da reprodução concluída."
  })[state];
}
function showMediaStatus() {
  const playbackMessage=playbackControl();
  $("finishReader").hidden=!results.readerActive;
  $("useFirefox").hidden=!results.login || results.browser;
  showLessonStatus();
  const {browser,hotmart,protectedMedia,blocked,items,searching,videoMessage}=results;
  const unavailable=hotmart && !items.some(i=>i.kind==="video") && !(browser && results.players?.length);
  const detailed=results.players?.length;
  $("diagnosticButton").hidden=!(detailed || results.limited || blocked || results.hotmart || videoMessage);
  const showHelp=hotmart && !detailed && (protectedMedia || (unavailable && !searching));
  let message=searching ? "Buscando qualidades de vídeo e áudio…" : videoMessage;
  if (hotmart && protectedMedia && !detailed) {
    message="Hotmart · O player sinalizou proteção por DRM. A aula protegida não está disponível como arquivo para baixar aqui.";
  } else if (unavailable && !searching && !message) {
    if (!browser) message="Hotmart · O link manual não usa sua sessão do Firefox. Analise a aba da aula pela extensão.";
    else if (!settings.connected) message="Hotmart · O Firefox está desconectado. Reconecte a extensão para atualizar esta análise.";
    else if (settings.version && settings.firefoxVersion!==settings.version) message="Hotmart · Para abrir Materiais automaticamente, carregue a extensão "+settings.version+" pelo menu Atualizar extensão.";
    else if (!settings.following) message="Hotmart · Análise pontual sem vídeo direto. Para atualizar durante a reprodução, use Acompanhar aba.";
    else if (blocked) message="Hotmart · Acompanhando a aba. O player usa um endereço temporário e nenhum arquivo de vídeo foi identificado.";
    else message="Hotmart · Acompanhando a aba. Nenhum vídeo direto encontrado até agora. Se a aula estiver pausada, inicie a reprodução.";
  }
  if (detailed && browser && !searching && !videoMessage) message="";
  if (playbackMessage && (!protectedMedia || detailed) && (!searching || results.playback==="permission")) message=playbackMessage;
  if (results.login && !browser) message="Esta página pede login. Abra a página no Firefox e pressione Alt + Shift + D.";
  $("mediaStatus").hidden=!message;
  $("mediaStatus").classList.toggle("protected",!!protectedMedia);
  $("mediaStatusText").textContent=message || "";
  $("mediaStatusIcon").replaceChildren(icon(protectedMedia?"shield-check":searching?"scan-search":"info"));
  $("hotmartHelp").hidden=!showHelp;
}

function describeResults() {
  regroup();
  const filter = $("format").value;
  $("format").replaceChildren(new Option("Todos os formatos",""));
  if (!results) return;
  const {url,title,browser,limited,blocked,items,searching,videoMessage} = results;
  const domain = new URL(url).host;
  $("host").textContent = title?.trim() || domain;
  $("host").title = [title,domain].filter(Boolean).join(" · ");
  const pending=unresolved().length;
  const detected=pending+families.filter(g=>g.section==="video").length;
  const summary=pending ? (detected===1?"1 vídeo detectado":detected+" vídeos detectados")+" · "+
    count(families.length)+(families.length===1?" disponível":" disponíveis") : count(families.length);
  const notes = [summary,items.length>families.length ? items.length+" versões" : "",
    results.context==="link"?"Link do Firefox":results.context==="selection"?"Seleção do Firefox":browser ? "Aba do Firefox" : "Link manual"];
  if (results.lessonPanel?.state==="opened" && items.some(i=>i.material)) notes.push("Materiais abertos pela extensão");
  if (limited) notes.push("Limite de análise atingido");
  if (blocked && !pending && !results.hotmart && !searching && !videoMessage && !items.some(i=>i.kind==="video")) notes.push("Mídia sem link direto");
  $("summary").dataset.source=title?.trim() && title.trim()!==domain ? domain:"";
  $("summary").dataset.notes=notes.filter(Boolean).join("  ·  ");
  $("summary").title = [domain,$("summary").dataset.notes].join(" · ");
  $("scope").querySelector('[value=material]').hidden=!items.some(i=>i.material);
  $("scope").querySelector('[value=expanded]').hidden=!items.some(i=>i.expanded);
  if ($("scope").selectedOptions[0]?.hidden) $("scope").value="";
  showMediaStatus();
  for (const ext of [...new Set(items.map(i=>i.ext).filter(Boolean))].sort()) {
    $("format").append(new Option(ext.toUpperCase(),ext));
    if (filter===ext) $("format").value=ext;
  }
}
function setResults(msg) {
  if (msg?.previousSelection) {
    if (msg.previousSelection!==results?.selectionId || msg.revision<=(results.revision||0)) return;
    msg.playback=results.playback;
  }
  lessonBusy(false);
  const same=msg?.automatic && msg.continuing!==false && !results?.expired && msg.url===results?.url;
  if (!same || msg.selectionId!==results?.selectionId || !msg.sitePreview?.pages.length) $("siteSearch").close();
  $("siteNotice").hidden=true;
  const keepQueue=msg?.automatic && page==="downloads";
  const picked=same ? new Set([...chosen].map(i=>identity(results.items[i]))) : new Set();
  const preferred=new Set(same ? [...selectedSize.values()].map(i=>identity(results.items[i])) : []);
  if (msg?.selectionId!==results?.selectionId) $("diagnostic").close();
  if (!msg?.automatic) for (const d of document.querySelectorAll("dialog[open]")) d.close();
  else $("viewer").close();
  chosen.clear();
  selectedSize.clear();
  if (!same) {
    sideKey=undefined;
    searchField("file",false);
    state.clear();
    Waves.release($("results"));
    groups.clear();
    shown=[];
    $("filter").value=$("format").value=$("scope").value="";
    $("results").replaceChildren();
  }
  sideIndex=undefined;
  results=msg;
  $("results").inert=false;
  entering=!msg;
  if (!same) category="";
  expansion(false);
  if (!msg?.automatic || document.activeElement!==$("url")) $("url").value=msg?.url||"";
  $("toast").hidden=true;
  describeResults();
  if (same && (picked.size || preferred.size)) msg.items.forEach((file,i)=>{
    const id=identity(file);
    if (picked.has(id)) chosen.add(i);
    if (preferred.has(id)) selectedSize.set(byIndex.get(i).key,i);
  });
  loading(false);
  if (keepQueue) return;
  if (same && page==="explore") render(true);
  else changePage("explore");
}
function addFormats(msg) {
  if (!results || results.expired || results.selectionId!==msg.selectionId) return;
  if (msg.replaceWith) {
    setResults({...results,automatic:true,continuing:true,selectionId:msg.replaceWith,previousSelection:null,
      items:msg.items,players:msg.players,searching:msg.searching,protectedMedia:msg.protectedMedia,
      canExpand:false,sitePreview:null,videoMessage:msg.message});
    return;
  }
  results.searching=msg.searching;
  if (msg.players) results.players=msg.players;
  results.videoMessage=msg.message;
  results.items.push(...msg.items);
  describeResults();
  if (msg.items.length || msg.players?.length || !shown.length) render(true);
}
function addExtra(msg) {
  if (!results || msg.selectionId!==results.selectionId) return;
  expansion(false);
  results.items=msg.items;
  describeResults();
  if (msg.added || msg.updated) {
    $("filter").value=$("format").value="";
    searchField("file",false);
    $("scope").value="expanded";
    changePage("explore","");
    notify("Busca ampliada concluída. Use Todos os itens para voltar à galeria completa.");
  } else {
    notify("A busca não encontrou outros arquivos públicos nesta página.");
  }
}
function dimensions(f) {
  if (f.quality) return f.quality;
  if (f.width && f.height) return f.width+" × "+f.height;
  if (f.width) return f.width+" px";
  if (f.height) return f.height+"p";
  return f.original ? "Original" : "";
}
function fileInfo(f) {
  if (f.foundOn) {
    const page=new URL(f.foundOn);
    return [f.ext?.toUpperCase(),dimensions(f),f.sizeLabel,page.host+page.pathname+page.search].filter(Boolean).join(" · ");
  }
  if (f.material) return [f.ext?.toUpperCase(),f.sizeLabel,f.button?"Botão da aula no Firefox":"Material da aula"].filter(Boolean).join(" · ");
  return [f.ext?.toUpperCase(),dimensions(f),f.banner?"Banner":f.source].filter(Boolean).join(" · ");
}
function verifyPhoto(file,media,target) {
  if (!results || !target.isConnected || media.parentNode!==target) return;
  const width=media.naturalWidth,height=media.naturalHeight;
  if (!width || !height || (file.width===width && file.height===height)) return;
  const index=results.items.indexOf(file);
  if (index===-1) return;
  if (file.width && file.height) file.declaredSize=dimensions(file);
  file.width=width;
  file.height=height;
  file.original=false;
  const info=fileInfo(file);
  const detail=file.declaredSize ? info+" · Site informou "+file.declaredSize : info;
  const caption=$("results").querySelector('.card[data-index="'+index+'"] .caption p');
  if (caption) {
    caption.textContent=info;
    caption.title=detail;
  }
  if ($("viewer").open && previewIndex===index) $("details").textContent=detail;
  if (index===sideIndex) $("sideInfo").textContent=detail;
  const g=byIndex.get(index);
  if (g?.indexes.length>1) {
    regroup();
    render(true);
    if ($("viewer").open && previewIndex===index) $("viewerOptions").replaceChildren(options(index,true));
  }
}
function preview(file,target,full=false) {
  target.classList.remove("hasImg");
  const kind=file.kind;
  const canPlay=full && !file.format && !file.button && ["audio","video"].includes(kind);
  const src=kind==="image" || canPlay ? file.url : file.poster;
  function fallback() {
    target.classList.remove("hasImg");
    target.replaceChildren(icon(kinds[kind]?.[1] || sections[kind]?.[1] || "file"));
    if (full) target.append(el("p","",file.button ?
      "Ao baixar, o Firefox usa o botão da aula. Mantenha a aba Materiais aberta." :
      "Prévia indisponível para este arquivo."));
  }
  if (!src || file.foundOn && !full) { fallback(); return; }
  const media=el(canPlay ? kind : "img");
  if (canPlay) {
    media.controls=true;
    media.preload="metadata";
    media.controlsList="nodownload";
    if (file.poster) media.poster=file.poster;
  } else {
    media.alt="";
    media.loading=full?"eager":"lazy";
    media.referrerPolicy="no-referrer";
    media.decoding="async";
    target.classList.add("hasImg");
    if (kind==="image" && (file.expanded || full) && file.ext!=="svg") {
      media.onload=()=>verifyPhoto(file,media,target);
    }
  }
  media.onerror=()=>{if (media.parentNode===target) fallback();};
  target.replaceChildren(media);
  media.src=src;
}
function visibleVersions(g) {
  const ext=$("format").value, scope=$("scope").value;
  return g.indexes.filter(i=>{
    const file=results.items[i];
    if (ext && file.ext!==ext) return false;
    if (scope==="expanded") return file.expanded;
    if (scope==="material") return file.material;
    if (scope==="technical") return secondary.includes(g.section);
    if (scope==="content") return !secondary.includes(g.section);
    return true;
  });
}
function activeIndex(g) {
  const choices=visibleVersions(g);
  return choices.includes(selectedSize.get(g.key)) ? selectedSize.get(g.key) :
    choices.find(index=>chosen.has(index)) ?? choices[0];
}
function lookup(index) {
  if ($("viewer").open) $("viewer").close();
  send("origin",{selectionId:results.selectionId,index});
}
function addVersions(msg) {
  if (!results || msg.selectionId!==results.selectionId) return;
  results.items=msg.items;
  describeResults();
  const group=byIndex.get(msg.index);
  if (!group) return;
  selectedSize.delete(group.key);
  const best=activeIndex(group)??group.indexes[0];
  if (group.indexes.some(i=>chosen.has(i))) {
    for (const i of group.indexes) chosen.delete(i);
    chosen.add(best);
  }
  if (results.items[best].kind==="image") sideKey=group.key;
  render(true);
  view(best);
  const note=msg.added===0?"Nenhuma outra versão confirmada na página de origem.":
    msg.added===1?"Mais uma versão disponível.":msg.added+" novas versões disponíveis.";
  $("details").textContent=note+"  "+$("details").textContent;
}
function options(index,full=false) {
  const g=byIndex.get(index), versions=visibleVersions(g);
  if (versions.length<2) return "";
  const field=el("label","variants");
  const select=el("select");
  const desc=versions.length+" versões";
  select.title=desc+" · Da maior para a menor";
  select.setAttribute("aria-label","Escolher versão de "+(g.label||results.items[index].name));
  const labels=new Set();
  for (const i of versions) {
    const file=results.items[i];
    let label=[dimensions(file),file.ext?.toUpperCase()].filter(Boolean).join(" · ");
    if (!label || labels.has(label) || !dimensions(file)) label=[label,file.name].filter(Boolean).join(" · ");
    labels.add(label);
    select.append(new Option(label,i,false,i===index));
  }
  select.onchange=()=>{
    const next=Number(select.value);
    chooseVersion(index,next);
    if (full) view(next);
    else document.querySelector('.card[data-index="'+next+'"] select')?.focus({preventScroll:true});
  };
  const badge=el("span","",String(versions.length));
  badge.title=desc;
  badge.prepend(icon("layers"));
  field.append(badge,select);
  return field;
}
function chooseVersion(index,next) {
  const group=byIndex.get(index);
  if (!group?.indexes.includes(next)) return;
  selectedSize.set(group.key,next);
  if (chosen.delete(index)) chosen.add(next);
  const node=$("results").querySelector('.card[data-index="'+index+'"]');
  if (node) node.replaceWith(card(next));
  for (const indexes of [shown,...Array.from(groups.values(),g=>g.indexes)]) {
    const pos=indexes.indexOf(index);
    if (pos!==-1) indexes[pos]=next;
  }
  updateSelection();
  syncInspector();
}
function selectPicture(index) {
  if (!wideScreen.matches || results.items[index].kind!=="image") return view(index);
  if (settings.following) send("follow",{active:false});
  const key=byIndex.get(index).key;
  const wasShown=sideIndex!==undefined;
  if (key===sideKey && wasShown) return view(index);
  sideKey=key;
  syncInspector();
  if (wasShown) Waves.splash($("previewLine"),undefined,.62);
}
function syncInspector() {
  let index;
  if (wideScreen.matches && results) {
    for (const [key,group] of groups) {
      // Player and export notices have no selectable files. They must not
      // suppress the preview for the first real image in the list.
      if (!group.open || !group.indexes.length) continue;
      if (sideKey===undefined) {
        const first=group.indexes[0];
        if ((key==="image" || key==="banner") && !results.items[first].foundOn) index=first;
        break;
      }
      const found=group.indexes.find(i=>byIndex.get(i)?.key===sideKey && results.items[i].kind==="image");
      if (found!==undefined) { index=found;break; }
    }
  }
  const visible=index!==undefined;
  $("workspace").classList.toggle("with-preview",visible);
  $("inspector").inert=!visible;
  $("inspector").setAttribute("aria-hidden",String(!visible));
  const changed=index!==sideIndex;
  sideIndex=index;
  $("results").querySelectorAll(".current").forEach(c=>c.classList.remove("current"));
  if (!visible) {
    $("sidePhoto").replaceChildren();
    $("versionsList").replaceChildren();
    return;
  }
  const item=results.items[index],group=byIndex.get(index);
  $("results").querySelector('.card[data-index="'+index+'"]')?.classList.add("current");
  if (changed || $("sidePhoto").dataset.family!==group.key) {
    $("sidePhoto").dataset.family=group.key;
    preview(item,$("sidePhoto"),true);
    $("inspector").scrollTop=0;
  }
  const title=item.label||group.label||item.name;
  $("sideName").textContent=title;
  $("sideName").title=title;
  $("sideInfo").textContent=fileInfo(item);
  $("sideInfo").title=item.name;
  $("sideOrigin").hidden=!group.origin;
  if (group.origin) $("sideOrigin").title="Comparar com a foto em "+new URL(group.origin).hostname;
  const sizes=$("versionsList"),versions=visibleVersions(group);
  const focused=sizes.contains(document.activeElement);
  const scroll=sizes.scrollTop;
  sizes.hidden=versions.length<2;
  $("sideInfo").hidden=!sizes.hidden;
  sizes.replaceChildren(el("legend","","Tamanho"));
  const labels=new Set();
  for (const i of versions) {
    const f=results.items[i],label=el("label","version"),radio=el("input");
    radio.type="radio"; radio.name="sideSize"; radio.value=i; radio.checked=i===index;
    let name=dimensions(f)||f.name;
    const ext=(f.ext||"").toUpperCase();
    const id=name+" "+ext;
    if (labels.has(id)) name+=" · "+f.name;
    labels.add(id);
    radio.onchange=()=>{
      if (!radio.checked) return;
      if (settings.following) send("follow",{active:false});
      chooseVersion(index,i);
      Waves.splash($("previewLine"),undefined,.62);
    };
    label.title=f.name;
    label.append(radio,el("span","versionName",name),el("span","weight",[ext,f.sizeLabel].filter(Boolean).join(" · ")));
    sizes.append(label);
  }
  if (focused) {
    sizes.scrollTop=scroll;
    sizes.querySelector(":checked")?.focus();
  }
}
$("hideInspector").onclick=()=>{
  const origin=$("results").querySelector(".current .photo");
  sideKey=null;
  syncInspector();
  origin?.focus({preventScroll:true});
};
$("sideOrigin").onclick=()=>lookup(sideIndex);
$("sidePhoto").onclick=()=>view(sideIndex);
$("sideDownload").onclick=()=>download([sideIndex]);
wideScreen.addEventListener("change",()=>syncInspector());

function view(index) {
  finishReader();
  if (settings.following) send("follow",{active:false});
  previewIndex=index;
  const item=results.items[index];
  $("fileTitle").textContent=item.label||item.name;
  $("fileTitle").title=item.name;
  $("details").textContent=fileInfo(item)+(item.declaredSize ? " · Site informou "+item.declaredSize : "");
  $("viewerOptions").replaceChildren(options(index,true));
  const origin=byIndex.get(index).origin;
  $("origin").hidden=!origin;
  if (origin) {
    $("origin").title="Buscar tamanhos em "+new URL(origin).hostname;
    $("origin").onclick=()=>lookup(index);
  }
  preview(item,$("preview"),true);
  if (!$("viewer").open) $("viewer").showModal();
}
$("viewer").onclose=()=>$("preview").replaceChildren();
$("single").onclick=()=>{$("viewer").close();download([previewIndex]);};
function mark(box,indexes) {
  const n=indexes.filter(i=>chosen.has(i)).length;
  box.checked=n>0 && n===indexes.length;
  box.indeterminate=n>0 && n<indexes.length;
  box.disabled=!indexes.length;
  return n;
}
function updateSelection() {
  if (chosen.size && settings.following) send("follow",{active:false});
  mark($("all"),shown);
  $("allText").textContent="Selecionar todos";
  $("all").setAttribute("aria-label","Selecionar "+count(shown.length)+" do filtro atual");
  $("batch").hidden=!chosen.size;
  $("save").disabled=!chosen.size || !!results?.expired;
  if (results?.expired) $("all").disabled=true;
  $("pickedCount").textContent=chosen.size?chosen.size+(chosen.size===1?" selecionado":" selecionados"):"";
  $("gallery").classList.toggle("selecting",!!chosen.size);
  for (const group of groups.values()) {
    mark(group.check,group.indexes);
    group.counter.textContent=group.indexes.length+group.observed;
  }
  document.querySelectorAll("#results .select input").forEach(input=>{
    input.checked=chosen.has(Number(input.dataset.index));
    input.closest(".card").classList.toggle("checked",input.checked);
  });
}
function selectVisible(active,indexes=shown) {
  for (const i of indexes) {
    if (active) {
      for (const v of byIndex.get(i).indexes) chosen.delete(v);
      chosen.add(i);
    } else chosen.delete(i);
  }
  updateSelection();
}
function card(index) {
  const file=results.items[index], g=byIndex.get(index);
  const node=el("article","card");
  node.dataset.index=index;
  const name=file.label || g.label || file.name;
  const open=el("button","photo file-"+file.kind);
  open.title="Ver detalhes de "+name;
  open.setAttribute("aria-label",open.title);
  open.onclick=()=>selectPicture(index);
  preview(file,open);
  if (file.ext) node.dataset.ext=file.ext.toUpperCase();
  const checkLabel=el("label","select"), check=el("input");
  check.type="checkbox";
  check.dataset.index=index;
  check.setAttribute("aria-label","Selecionar "+name);
  check.checked=chosen.has(index);
  node.classList.toggle("checked",check.checked);
  check.onchange=()=>selectVisible(check.checked,[index]);
  checkLabel.append(check);
  const footer=el("div","cardFoot"), caption=el("div","caption");
  const title=el("strong","",name);
  title.title=name===file.name ? name : name+"\n"+file.name;
  const multi=visibleVersions(g).length>1;
  const info=el("p","",multi ? [file.source,file.format && file.kind==="video" ? "Com áudio" : ""].filter(Boolean).join(" · ") : fileInfo(file));
  info.title=fileInfo(file);
  caption.append(title,info);
  title.onclick=()=>selectPicture(index);
  footer.append(caption,button("arrow-down-to-line","Baixar "+file.name,()=>download([index])));
  if (file.material) {
    info.replaceChildren(el("span","format",(file.ext||"").toUpperCase()),el("span","weight",file.sizeLabel||""));
  }
  node.append(open,checkLabel,footer,options(index));
  if (g.origin) {
    const lookupBtn=el("button","linkBtn lookup","Buscar tamanhos");
    lookupBtn.prepend(icon("scan-search"));
    lookupBtn.title="Comparar com a foto em "+new URL(g.origin).hostname;
    lookupBtn.onclick=()=>lookup(index);
    node.append(lookupBtn);
  }
  return node;
}
function foldLabel() {
  const any=[...groups.values()].some(g=>g.open);
  $("fold").hidden=groups.size<2;
  describeButton($("fold"),any?"Recolher grupos":"Expandir grupos");
  $("fold").replaceChildren(icon(any?"chevrons-up":"chevrons-down"));
  $("fold").onclick=()=>{for (const g of groups.values()) g.toggle(!any,false,true);foldLabel();syncInspector();};
}
function playerStatus(p) {
  if (p.protection==="indicated" || p.outcome==="protectedSignal") return "O player sinalizou proteção. Use as opções da plataforma.";
  if (p.protection==="uncertain") return "Não foi possível confirmar a origem do vídeo.";
  if (p.access==="denied" || p.outcome==="accessDenied") return "Acesso recusado pelo site. Verifique as opções no player.";
  const outcome=({
    timedOut:"O tempo de consulta acabou. Atualize a análise para tentar de novo.",
    toolUnavailable:"Componente de vídeo ausente. Confira a instalação.",
    unsupported:"Formato ou transmissão ao vivo sem suporte para download.",
    unknown:"Não foi possível confirmar uma qualidade disponível para este vídeo."
  })[p.outcome];
  if (outcome) return outcome;
  if (p.access==="partial") return "Acesso parcial ao player. Ainda não foi possível verificar a reprodução.";
  if (results.searching) return "Procurando as qualidades disponíveis…";
  return (p.playing?"Em reprodução · ":"")+(p.temporary?"Endereço temporário, sem arquivo direto.":"Nenhum arquivo de vídeo disponível até agora.");
}
function playerRow(p) {
  const row=el("div","playerRow");
  const info=el("div","playerInfo");
  info.append(el("strong","",p.title || (results.hotmart?"Vídeo da aula":"Vídeo incorporado")),el("p","",playerStatus(p)));
  row.append(icon(p.protection==="indicated"?"shield-check":"video"),info);
  if (results.hotmart) {
    const help=el("button","linkBtn","Opções da Hotmart");
    help.onclick=$("hotmartHelp").onclick;
    row.append(help);
  } else {
    row.append(button("info","Diagnóstico deste vídeo",()=>send("diagnostic",{selectionId:results.selectionId,player:p.id})));
  }
  return row;
}
function siteAction({title,index}) {
  const row=el("div","playerRow siteAction"),info=el("div","playerInfo");
  info.append(el("strong","",title),el("p","","O site gera o arquivo. Confirme a exportação no Firefox."));
  const open=el("button","linkBtn","Abrir no site");
  open.onclick=()=>send("showAction",{selectionId:results.selectionId,revision:results.revision||0,index});
  row.append(icon("file-text"),info,open);
  return row;
}
function groupNode(key,indexes,autoOpen,keep,players) {
  const [title]=sections[key];
  const node=el("section","group"), head=el("div","groupHead"), toggle=el("button","disclosure");
  node.dataset.group=key;
  const check=el("input"), counter=el("span","groupCount");
  check.type="checkbox";
  check.setAttribute("aria-label","Selecionar grupo "+title);
  check.onchange=()=>selectVisible(check.checked,indexes);
  toggle.append(icon("chevron-right"),el("span","",title),counter);
  head.append(toggle,check);
  const body=el("div","groupBody"), inner=el("div","groupInner"), cards=el("div","cards");
  body.id="group-"+key;
  toggle.setAttribute("aria-controls",body.id);
  if (!["image","thumb","icon","banner"].includes(key)) node.classList.add("list");
  if (key==="material") {
    if (indexes.length>1) {
      const save=el("button","primary small downloadGroup","Baixar "+count(indexes.length));
      save.prepend(icon("download"));
      save.setAttribute("aria-label","Baixar "+count(indexes.length)+" de Materiais da aula");
      save.onclick=()=>download(indexes);
      head.append(save);
    }
  } else if (indexes.length===1) node.classList.add("singleGroup");
  const more=el("button","linkBtn more");
  check.hidden=!indexes.length;
  inner.append(...players.map(key==="actions"?siteAction:playerRow),cards,more);
  body.append(inner);
  const divider=Waves.create("rule");
  node.append(head,body,divider);
  const stateKey=(category||"all")+":"+key+":"+$("scope").value+($("filter").value||$("format").value?":filtered":"");
  const before=keep||0;
  const g={indexes,check,counter,open:false,painted:0,observed:players.length};
  groups.set(key,g);
  const paint=(n)=>{
    const batch=document.createDocumentFragment();
    while (g.painted<Math.min(n,indexes.length)) batch.append(card(indexes[g.painted++]));
    cards.append(batch);
    more.hidden=g.painted>=indexes.length;
    more.textContent="Mostrar mais ("+(indexes.length-g.painted)+")";
  };
  more.onclick=()=>paint(g.painted+48);
  g.toggle=(open,initial=false,batch=false)=>{
    if (open && !g.painted) paint(Math.max(before,12));
    g.open=open;
    if (!initial) state.set(stateKey,open);
    body.inert=!open;
    toggle.setAttribute("aria-expanded",String(open));
    node.classList.toggle("expanded",open);
    if (!initial && !batch) {foldLabel();syncInspector();}
  };
  toggle.onclick=e=>{
    if (!g.open) Waves.splash(divider,e.clientX,.72);
    g.toggle(!g.open);
  };
  g.toggle(state.get(stateKey)??autoOpen,true);
  return node;
}
const searchable=value=>value.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLocaleLowerCase();
function render(keep=false) {
  if (!results) return;
  const query=searchable($("filter").value.trim()), ext=$("format").value;
  const buckets=new Map(Object.keys(sections).map(k=>[k,[]]));
  const scroll=keep ? $("results").scrollTop : 0;
  const prior=keep ? new Map([...groups].map(([key,g])=>[key,g.painted])) : new Map();
  groups.clear();
  shown=[];
  for (const g of families) {
    if (category && bucket(g.section)!==category) continue;
    if (query && !visibleVersions(g).some(i=>{
      const f=results.items[i];
      const host=f.url?.startsWith("http") ? new URL(f.url).hostname : new URL(results.url).hostname;
      return searchable([f.name,f.label,f.source,f.ext,dimensions(f),host,f.foundOn].join(" ")).includes(query);
    })) continue;
    const i=activeIndex(g);
    if (i!==undefined) buckets.get(results.items[i].material ? "material" : g.section).push(i);
  }
  const batch=document.createDocumentFragment();
  const visiblePlayers=(!category || category==="video") && !ext && ["","content"].includes($("scope").value) ?
    unresolved().filter(p=>!query || searchable([p.title,results.title,"vídeo",playerStatus(p)].join(" ")).includes(query)) : [];
  const actions=!category && !ext && ["","content"].includes($("scope").value)?
    (results.actions||[]).map((a,index)=>({...a,index})).filter(a=>!query || searchable(a.title).includes(query)):[];
  const primary=actions.length || visiblePlayers.length || [...buckets.keys()].some(k=>!secondary.includes(k)&&buckets.get(k).length);
  for (const [key,indexes] of buckets) {
    const players=key==="video"?visiblePlayers:key==="actions"?actions:[];
    if (!indexes.length && !players.length) continue;
    indexes.sort((a,b)=>Number(byIndex.get(b).focus)-Number(byIndex.get(a).focus) || byIndex.get(b).size-byIndex.get(a).size);
    shown.push(...indexes);
    const autoOpen=!!(query||ext||category||$("scope").value||!secondary.includes(key)||!primary && !groups.size);
    batch.append(groupNode(key,indexes,autoOpen,prior.get(key),players));
  }
  $("emptyFilter").hidden=!!groups.size || !!results.searching;
  $("results").hidden=!groups.size;
  $("reset").hidden=!results.items.length;
  const missingVideo=category==="video" && !results.items.some(i=>i.kind==="video") && (results.hotmart || results.protectedMedia);
  $("emptyFilter").querySelector("h2").textContent=missingVideo ?
    (results.protectedMedia ? "Vídeo protegido" : "Nenhum vídeo disponível para baixar") : "Nenhum arquivo encontrado";
  $("noResults").textContent=missingVideo ?
    (results.protectedMedia ? "O vídeo fica no player da plataforma. Os anexos disponíveis continuam na galeria." :
      "Esta análise não encontrou um arquivo de vídeo. Isso, por si só, não confirma proteção por DRM.") :
    results.items.length ? "Experimente outro filtro ou nome." : "Abra a página no Firefox e use a extensão depois de carregar o conteúdo.";
  $("reset").textContent=missingVideo?"Ver todos os arquivos":"Limpar filtros";
  Waves.release($("results"));
  $("results").replaceChildren(batch);
  $("results").scrollTop=scroll;
  const scope=$("scope");
  chip("file",[category?kinds[category][0]:"",scope.value?scope.selectedOptions[0].textContent:"",ext.toUpperCase()].filter(Boolean).join(" · "));
  document.querySelectorAll("[data-kind]").forEach(b=>b.setAttribute("aria-pressed",String(b.dataset.kind===category)));
  const {source,notes}=$("summary").dataset;
  $("summary").textContent=[source,shown.length===families.length && visiblePlayers.length===unresolved().length?notes:visiblePlayers.length && !shown.length ? (visiblePlayers.length===1?"1 vídeo detectado":visiblePlayers.length+" vídeos detectados") : shown.length+" de "+count(families.length)].filter(Boolean).join("  ·  ");
  foldLabel();
  updateSelection();
  syncInspector();
}
$("all").onchange=()=>selectVisible($("all").checked);
$("unselect").onclick=()=>{chosen.clear();updateSelection();};
function setLayout(mode) {
  $("results").classList.toggle("list",mode==="list");
  for (const id of ["grid","list"]) {
    $(id).classList.toggle("active",mode===id);
    $(id).setAttribute("aria-pressed",String(mode===id));
  }
  remember("layout",mode);
}
for (const mode of ["grid","list"]) $(mode).onclick=()=>setLayout(mode);
setLayout(preference("layout","grid")==="list"?"list":"grid");
function download(indexes) {
  const selectionId=results.selectionId;
  const revision=results.revision||0;
  const run=()=>send("download",{selectionId,revision,indexes});
  if (indexes.length>1) {
    const visible=new Set(shown);
    const hidden=indexes.filter(index=>!visible.has(index)).length;
    const native=indexes.filter(i=>!results.browser||results.items[i].local||results.items[i].format||results.items[i].url.startsWith("data:")).length;
    const resources=indexes.filter(i=>bucket(byIndex.get(i).section)==="technical").length;
    const materials=indexes.some(i=>results.items[i].button);
    const info=[native?count(native)+" na pasta do app, por tipo.":"", indexes.length>native?count(indexes.length-native)+" na pasta do Firefox.":"",
      materials?"Os botões de download da aula serão acionados no Firefox. Mantenha Materiais aberto.":"",
      resources?"O lote inclui "+count(resources)+" de recursos do site.":"",
      hidden?"A seleção inclui "+count(hidden)+" fora do filtro atual.":""].filter(Boolean).join(" ");
    confirmAction("Baixar "+count(indexes.length)+"?",info,"Baixar",run);
  } else run();
}
$("save").onclick=()=>download([...chosen]);

const live = job => ["running","queued","paused"].includes(job.state);
function bytes(value) {
  let n = Math.max(0, Number(value) || 0), i = 0;
  while (n >= 1024 && i < 4) { n /= 1024; i++; }
  return n.toLocaleString("pt-BR", {maximumFractionDigits: i ? 1 : 0}) + " " + ["B","KB","MB","GB","TB"][i];
}
const jobExpanded={active:true,other:true,done:true};
const jobGroups=new Map(), jobRows=new Map();
for (const [key,label] of [["active","Em andamento"],["other","Interrompidos"],["done","Concluídos"]]) {
  const node=el("section","group jobGroup");
  node.dataset.status=key;
  const head=el("div","groupHead"),toggle=el("button","disclosure");
  const body=el("div","groupBody"),inner=el("div","groupInner"),counter=el("span","groupCount");
  const rule=Waves.create("rule");
  body.id="jobs-"+key;
  toggle.setAttribute("aria-controls",body.id);
  toggle.append(icon("chevron-right"),el("span","",label),counter);
  const setOpen=open=>{
    jobExpanded[key]=open;
    body.inert=!open;
    node.classList.toggle("expanded",open);
    toggle.setAttribute("aria-expanded",String(open));
  };
  setOpen(jobExpanded[key]);
  toggle.onclick=e=>{
    if (!jobExpanded[key]) Waves.splash(rule,e.clientX,.72);
    setOpen(!jobExpanded[key]);
  };
  head.append(toggle);
  body.append(inner);
  node.append(head,body,rule);
  $("jobs").append(node);
  jobGroups.set(key,{node,inner,counter,setOpen});
}
function updateRow(row,job) {
  const browser=job.source==="firefox";
  const active=live(job);
  const rebuilding=row.dataset.state!==job.state || row.dataset.resumable!==String(job.resumable);
  if (rebuilding) {
    const focused=row.contains(document.activeElement);
    // Reuse the same progress line across pause and resume so it can settle in place.
    const track=active && row.querySelector(".progressSpace");
    if (!track) Waves.release(row);
    row.dataset.state=job.state;
    row.dataset.resumable=job.resumable;
    const image=el("div","jobIcon");
    image.append(icon(kinds[job.kind]?.[1]||"file"));
    const text=el("div","jobText"),top=el("div","jobTop");
    top.append(el("strong"),el("span","state"));
    text.append(top,el("p"));
    if (track) text.append(track);
    else if (active) {
      const space=el("div","progressSpace");
      space.append(el("progress"),Waves.create("progress"));
      text.append(space);
    }
    const actions=el("div","controls");
    function control(glyph,label,cmd) {
      const b=button(glyph,label,()=>send(cmd,{id:job.id}));
      b.dataset.cmd=cmd;
      if (["pause","resume"].includes(cmd)) {
        b.className="outline";
        b.append(el("span","",label));
      }
      if (browser) { b.dataset.browser=""; b.disabled=!settings.connected; }
      actions.append(b);
    }
    if (active) {
      if (job.state==="paused") control("play","Retomar","resume");
      else control("pause","Pausar","pause");
      control("x","Cancelar","cancel");
    } else if (job.state==="done" && job.reveal) control("folder-open","Mostrar na pasta","show");
    else if ((!browser || job.resumable) && ["error","canceled"].includes(job.state)) control("rotate-ccw","Tentar novamente","resume");
    row.replaceChildren(image,text,actions);
    if (focused) (actions.querySelector("button")||$("jobs")).focus({preventScroll:true});
  }
  const title=row.querySelector("strong");
  if (title.textContent!==job.name) title.textContent=title.title=job.name;
  const metadata=[browser?"Firefox":"Windows"];
  if (job.done || job.total>0) metadata.push(bytes(job.done)+(active && job.total>0?" de "+bytes(job.total):""));
  if (job.speed>0) metadata.push(bytes(job.speed)+"/s");
  if (job.error) metadata.push(job.error);
  else if (!active) metadata.push(new Date(job.started).toLocaleString("pt-BR",{day:"2-digit",month:"2-digit",hour:"2-digit",minute:"2-digit"}));
  const info=row.querySelector("p"),description=metadata.join("  ·  ");
  if (info.textContent!==description) info.textContent=info.title=description;
  const percent=job.total>0?Math.min(1,Math.max(0,job.done/job.total)):null;
  const status=labels[job.state]||"Indisponível";
  const label=active&&percent!=null?Math.floor(percent*100)+"%":status;
  const stateNode=row.querySelector(".state");
  if (stateNode.textContent!==label) stateNode.textContent=label;
  stateNode.title=status;
  if (active) {
    const bar=row.querySelector("progress");
    bar.setAttribute("aria-label",job.name+" · "+status);
    if (percent!=null) bar.value=percent;
    else bar.removeAttribute("value");
    Waves.update(row.querySelector(".progress"),job.state==="running",percent);
  }
}
function renderJobs() {
  const filter=$("jobFilter").value,query=searchable($("findJob").value.trim());
  const byState={active:[],other:[],done:[]};
  const visible=new Set();
  let n=0,complete=0;
  for (const job of jobs) {
    const key=live(job)?"active":job.state==="done"?"done":"other";
    if (key==="active") n++;
    if (key==="done") complete++;
    if ((filter && key!==filter) || (query && !searchable(job.name).includes(query))) continue;
    byState[key].push(job);
    visible.add(job.id);
  }
  if ($("runningCount").textContent!==String(n)) {
    $("runningCount").hidden=!n;
    $("runningCount").textContent=n;
    $("navLine").water.measure();
  }
  $("clearJobs").disabled=jobs.every(live);
  const summary=n+" em andamento  ·  "+complete+(complete===1?" concluído":" concluídos");
  if ($("stats").textContent!==summary) $("stats").textContent=summary;
  chip("job",filter?$("jobFilter").selectedOptions[0].textContent:"");
  $("noJobs").hidden=!!visible.size;
  $("jobs").hidden=!visible.size;
  if (!visible.size) {
    $("noJobs").querySelector("h2").textContent=jobs.length?"Nenhum resultado":"Sem downloads por aqui";
    $("noJobs").querySelector("p").hidden=!!jobs.length;
    $("return").textContent=jobs.length?"Limpar filtros":"Explorar arquivos";
  }
  for (const [id,row] of jobRows) if (!visible.has(id)) {
    Waves.release(row);
    row.remove();
    jobRows.delete(id);
  }
  for (const [key,{node,inner,counter,setOpen}] of jobGroups) {
    const list=byState[key];
    node.hidden=!list.length;
    if (!list.length) continue;
    if (counter.textContent!==String(list.length)) counter.textContent=list.length;
    if (node.classList.contains("expanded")!==jobExpanded[key]) setOpen(jobExpanded[key]);
    list.forEach((job,i)=>{
      let row=jobRows.get(job.id);
      const created=!row;
      if (created) {
        row=el("article","job");
        row.dataset.id=job.id;
        jobRows.set(job.id,row);
      }
      if (created || live(job) || row.dataset.state!==job.state || row.dataset.resumable!==String(job.resumable)) updateRow(row,job);
      if (inner.children[i]!==row) inner.insertBefore(row,inner.children[i]||null);
    });
  }
}
$("jobFilter").onchange=()=>{renderJobs();hideMenu(true);};
$("findJob").oninput=renderJobs;
function accepted(data) {
  if (!results || results.selectionId!==data.selectionId) return;
  const indexes=data.indexes;
  for (const i of indexes) chosen.delete(i);
  updateSelection();
  $("jobFilter").value=$("findJob").value="";
  searchField("job",false);
  jobExpanded.active=true;
  const box=document.querySelector('[data-page="downloads"]').getBoundingClientRect();
  Waves.splash($("navLine"),box.left+box.width/2,.92);
  const text=data.lesson?"Pedido enviado à aula. Se o download não iniciar, use o botão em Materiais.":
    data.browser?"Pedido de "+count(indexes.length)+" enviado ao Firefox.":count(indexes.length)+" na fila";
  notify(text,false,true);
}

$("clearJobs").onclick = () => confirmAction("Limpar histórico do app?",
  "Os arquivos salvos, os downloads em andamento e o histórico do Firefox serão mantidos.", "Limpar", () => send("clear"));

bridge.addEventListener("message", ({data}) => {
  switch (data.type) {
    case "settings": configure(data); break;
    case "loading": loading(data.active); break;
    case "gallery": setResults(data); break;
    case "readerEnd":
      if (results?.selectionId===data.selectionId) {
        results.readerActive=false;
        $("finishReader").hidden=true;
      }
      break;
    case "diagnostic":
      if (results?.selectionId===data.selectionId) {
        $("diagnostic").selectedPlayer=data.player;
        $("diagnosticTitle").textContent=data.player?"Diagnóstico do vídeo":"Diagnóstico da análise";
        $("diagnosticReport").textContent=data.report;
        $("diagnostic").showModal();
      }
      break;
    case "playbackStatus":
      if (results?.selectionId===data.selectionId) {
        results.playback=data.state;
        if (data.state==="changed") {
          results.expired=true;
          $("siteSearch").close();
          expansion(false);
          results.searching=false;
          $("results").inert=true;
          $("viewer").close();
          updateSelection();
        }
        showMediaStatus();
      }
      break;
    case "lateMaterials":
      if (results?.selectionId===data.selectionId) {
        results.lessonPanel=data.lessonPanel;
        results.items=data.items;
        lessonBusy(false);
        describeResults();
        if (page==="explore") render(true);
      }
      break;
    case "expanding": if (results?.selectionId===data.selectionId) expansion(data.active,data.site); break;
    case "siteProgress": siteProgress(data); break;
    case "extra": addExtra(data); break;
    case "formats": addFormats(data); break;
    case "versions": addVersions(data); break;
    case "note": case "error":
      if (data.type==="error") lessonBusy(false);
      notify(data.message, data.type === "error"); break;
    case "queue": jobs = data.jobs; renderJobs(); break;
    case "open": changePage(data.page); break;
    case "accepted": accepted(data); break;
  }
});
document.addEventListener("keydown",event=>{
  if (document.querySelector("dialog[open]")) return;
  if (event.key==="Escape" && filtersMenu) {hideMenu(true);return;}
  const area=page==="downloads"?"job":"file";
  if (event.ctrlKey && event.key.toLowerCase()==="l") {
    event.preventDefault(); openHome();
  } else if (event.ctrlKey && event.key.toLowerCase()==="f") {
    event.preventDefault();hideMenu();
    if (page==="explore" && (entering || busy)) $("url").focus();
    else searchField(area,true,true);
  } else if (event.key==="Escape") {
    if (busy) send("stop");
    else if (page==="explore" && entering && results) returnToGallery();
    else if (!searchInputs[area].disabled) closeSearch(area);
    else if (!$(area+"Chip").hidden) $(area+"Chip").click();
    else if (!$("toast").hidden) $("toast").hidden=true;
    else if (page==="explore" && chosen.size) $("unselect").click();
    else if (page==="explore" && sideIndex!==undefined) $("hideInspector").click();
  }
});
changePage("explore");
send("ready");
