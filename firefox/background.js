"use strict";

const HOST = "br.download_everything.firefox";
const downloadKeys = new Map();
const active = new Set();
const byKey = new Map();
let port;
let timer;
let refreshing = false;
let currentScan;
let sourceTab;
let connected = false;
let following = false;
let followTimer;
let generation = 0;
const origins = ["http://*/*", "https://*/*"];

let watched = -1, dirtyTimer;
const responses = new Map();
function trackTab(id) {
  if (watched !== id && watched >= 0) browser.tabs.sendMessage(watched,{type:"unwatch"}).catch(()=>{});
  watched=id;
  responses.clear();
  clearTimeout(dirtyTimer);
  dirtyTimer=null;
}
function changed(id) {
  if (dirtyTimer || !following || watched!==id) return;
  dirtyTimer=setTimeout(()=>{
    dirtyTimer=null;
    if (following && watched===id) schedule();
  },950);
}
const mimeTypes = {
  "application/pdf":["document","pdf"], "application/zip":["archive","zip"],
  "application/x-7z-compressed":["archive","7z"], "application/epub+zip":["document","epub"],
  "application/wasm":["script","wasm"], "text/vtt":["subtitle","vtt"], "application/x-subrip":["subtitle","srt"],
  "text/css":["style","css"], "text/javascript":["script","js"], "application/javascript":["script","js"],
  "text/csv":["document","csv"], "application/vnd.ms-fontobject":["font","eot"],
  "application/font-woff":["font","woff"], "application/ttml+xml":["subtitle","ttml"]
};
function observe(r) {
  if (!following || !connected || r.incognito || r.tabId!==watched || r.method!=="GET" ||
    ![200,206].includes(r.statusCode) || r.url.length>8192 || responses.size>=900 || responses.has(r.url)) return;
  // Only retain file metadata. Neither full headers nor request bodies cross the native bridge.
  const header=name=>r.responseHeaders?.find(h=>h.name.toLowerCase()===name)?.value||"";
  const type=header("content-type").split(";")[0].trim().toLowerCase();
  const disposition=header("content-disposition");
  const stream=/(?:mpegurl|dash\+xml)/.test(type) || /\.(?:mpd|m3u8)(?:[?#]|$)/i.test(r.url);
  if (/^https?:\/\/(?:[^/]+\.)?googlevideo\.com\/|\/videoplayback\b|\.(?:m4s|ts|cmfv|cmfa|key)(?:[?#]|$)/i.test(r.url) ||
    /(?:mp2t|iso\.segment)/i.test(type)) return;
  let attachment=disposition.match(/filename\*\s*=\s*UTF-8''([^;]+)/i)?.[1];
  if (attachment) { try {attachment=decodeURIComponent(attachment);} catch {attachment="";} }
  else attachment=disposition.match(/filename\s*=\s*"?([^";]+)/i)?.[1]||"";
  let [kind,ext]=mimeTypes[type]||[];
  const [prefix,sub]=type.split("/");
  if (["audio","image","video","font"].includes(prefix)) {
    kind=prefix;
    ext=({"svg+xml":"svg",jpeg:"jpg",mpeg:prefix==="audio"?"mp3":"mpeg","x-icon":"ico","x-m4a":"m4a",quicktime:"mov","x-matroska":"mkv"})[sub] || sub;
    if (kind==="audio" && ext==="mp4") ext="m4a";
    if (!/^[a-z0-9]{1,8}$/.test(ext)) ext="";
  }
  if (!kind && !stream && !attachment && !/^attachment/i.test(disposition)) return;
  responses.set(r.url,{url:r.url,kind,ext,attachment:attachment.slice(0,200),stream});
  if (stream || kind==="video" || kind==="audio" || attachment || r.type==="xmlhttprequest") changed(r.tabId);
}
browser.webRequest.onResponseStarted.addListener(observe,{urls:origins},["responseHeaders"]);
function collect(frames) {
  const top=frames.find(frame=>frame.frameId===0)?.result;
  if (!top?.items) throw new Error("Sem acesso à página principal");
  const data={...top,players:[],items:[]}, urls=new Set(), streams=new Set();
  let budget=9800000;
  for (const {result:r,frameId} of frames.sort((a,b)=>a.frameId-b.frameId)) {
    if (!r?.items) continue;
    data.blocked=Math.max(data.blocked,r.blocked);
    data.hotmart||=r.hotmart;
    data.limited||=r.limited;
    data.protectedMedia||=r.protectedMedia;
    for (const p of r.players || []) {
      if (p.access==="partial" && frames.some(f=>f.frameId!==frameId &&
          p.sources.includes(f.result?.url) && f.result?.players?.some(q=>q.access==="full"))) continue;
      if (data.players.length>=32) {data.limited=true;break;}
      const sources=p.sources.slice();
      if (frameId && p.access==="full" && r.players.length===1 && !sources.includes(r.url)) sources.push(r.url);
      data.players.push({...p,id:frameId+"-"+p.id,frameId,sources});
    }
    for (const url of r.streams) if (streams.size<20) streams.add(url);
    for (const f of r.items) {
      const key=f.button ? "material:"+f.actionId : f.url;
      if (urls.has(key) || (frameId && f.kind==="page")) continue;
      budget-=JSON.stringify(f).length;
      if (data.items.length>=4000 || budget<0) { data.limited=true; break; }
      urls.add(key);
      f.frameId=frameId;
      if (f.playerId) f.playerId=frameId+"-"+f.playerId;
      f.family=frameId+"-"+f.family;
      data.items.push(f);
    }
  }
  data.streams=Array.from(streams);
  return data;
}

async function requestMaterial(tabId,entry) {
  // Never look for a replacement button by its position in the list. Both the
  // frame and the element are bound to the original, in-memory Firefox scan.
  try {
    const tab=await browser.tabs.get(tabId);
    if (tab.active && !tab.incognito && entry.material && entry.actionId &&
        await browser.tabs.sendMessage(tabId,{type:"material",actionId:entry.actionId},{frameId:entry.frameId})) return;
  } catch { /* The tab or its content script went away. */ }
  throw new Error("A aula ou o botão mudou. Abra Materiais na aba original do Firefox e pressione Alt + Shift + D novamente.");
}

function stopFollowing(remove = true) {
  const wasEnabled = following;
  following = false;
  trackTab(-1);
  generation++;
  clearTimeout(followTimer);
  if (connected && port) port.postMessage({type: "follow", active: false});
  if (wasEnabled && remove) browser.permissions.remove({origins}).catch(() => {});
}

function schedule() {
  if (!connected || !following) return;
  const token = ++generation;
  clearTimeout(followTimer);
  followTimer = setTimeout(async () => {
    const [tab] = await browser.tabs.query({active: true, lastFocusedWindow: true});
    if (token !== generation || !following || !connected || !tab || tab.incognito ||
        tab.status !== "complete" || !/^https?:\/\//.test(tab.url)) return;
    if (watched!==tab.id) trackTab(tab.id);
    await analyze(tab, true);
  }, 700);
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (msg.type==="changed" && sender.tab) {
    const ok=following && watched===sender.tab.id && sender.tab.active;
    if (ok) changed(watched);
    return Promise.resolve(ok);
  }
  if (msg.type !== "follow" || sender.url !== browser.runtime.getURL("acompanhar.html")) return;
  return browser.permissions.contains({origins}).then(ok => {
    if (!ok) throw new Error("Permissão ausente");
    following = true;
    send({type: "follow", active: true}, !connected);
    schedule();
    return true;
  });
});
browser.permissions.onRemoved.addListener(change => {
  if (following && change.origins?.length) stopFollowing(false);
});
browser.tabs.onActivated.addListener(({tabId})=>{
  if (following) {trackTab(tabId); schedule();}
});
browser.tabs.onUpdated.addListener((_id, change, tab) => {
  if (following && tab.active && (change.status==="loading" || change.url)) trackTab(tab.id);
  if (following && tab.active && (change.status === "complete" || change.url)) schedule();
});
browser.windows.onFocusChanged.addListener(id => {
  if (following && id !== browser.windows.WINDOW_ID_NONE) schedule();
});

function badge(text, title, color = "#ce3b08") {
  browser.action.setBadgeBackgroundColor({ color });
  browser.action.setBadgeText({ text });
  browser.action.setTitle({ title });
}

function connect() {
  if (port) return port;
  const link = browser.runtime.connectNative(HOST);
  port = link;
  link.onMessage.addListener(async msg => {
    if (port !== link) return;
    try {
      if (msg.cmd === "sync") {
        connected = true;
        link.postMessage({type:"follow",active:following,version:browser.runtime.getManifest().version});
        badge("", "Analisar esta página • Download Everything");
        for (const id of [...active]) await refresh(id);
        if (following) schedule();
        return;
      }
      if (msg.cmd === "follow") {
        if (msg.active) await browser.runtime.openOptionsPage();
        else stopFollowing();
        return;
      }
      if (msg.cmd === "off") {
        connected = false;
        stopFollowing();
        link.disconnect();
        port = null;
        return;
      }
      if (msg.cmd === "scanActive") {
        // The desktop button does not grant activeTab. Only use existing access.
        const [tab] = await browser.tabs.query({active:true,lastFocusedWindow:true});
        if (!tab || tab.incognito || !/^https?:\/\//i.test(tab.url || "")) {
          throw new Error("Na página do Firefox, pressione Alt + Shift + D para autorizar a leitura desta aba.");
        }
        await analyze(tab);
        return;
      }
      if (msg.cmd === "retryLesson") {
        const scan=currentScan;
        if (scan?.scanId!==msg.scanId || !scan?.lessonPanel || !lessonPage(scan.url))
          throw new Error("A análise mudou. Use Alt + Shift + D na aula.");
        const tab=await browser.tabs.get(sourceTab);
        if (!tab.active || tab.incognito || scan!==currentScan || !tab.url ||
            tab.url.split("#")[0]!==scan.url.split("#")[0])
          throw new Error("Volte à aba original da aula e pressione Alt + Shift + D.");
        await analyze(tab);
        return;
      }
      if (msg.cmd === "download") {
        const scan = currentScan;
        const tabId = sourceTab;
        if (!scan || scan.scanId !== msg.scanId || !Array.isArray(msg.indexes)) {
          throw new Error("Analise a aba novamente para baixar este arquivo.");
        }
        // Keep the browser's own session, filename handling and safety checks.
        for (const i of new Set(msg.indexes)) {
          const entry = scan.items[i];
          if (!Number.isInteger(i) || !entry) continue;
          if (entry.button) {
            await requestMaterial(tabId,entry);
            continue;
          }
          if (!/^https?:\/\//.test(entry.url)) continue;
          const options={url: entry.url,conflictAction:"uniquify",saveAs:false};
          const url=new URL(entry.url);
          if (entry.kind==="image" && /^(?:jpg|jpeg|png|gif|webp|avif)$/.test(entry.ext) && /^encrypted-tbn\d*\.gstatic\.com$/.test(url.hostname)) {
            const name=(entry.label || "Imagem").replace(/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]/gu,"_")
              .replace(/^[. ]+|[. ]+$/g,"").slice(0,96);
            options.filename="Foto - "+(name||"Imagem")+"."+entry.ext;
          }
          await browser.downloads.download(options);
        }
        return;
      }
      const id = byKey.get(msg.id);
      if (id === undefined) throw new Error("O download não está mais disponível nesta sessão do Firefox.");
      if (msg.cmd === "pause") await browser.downloads.pause(id);
      else if (msg.cmd === "resume") await browser.downloads.resume(id);
      else if (msg.cmd === "cancel") await browser.downloads.cancel(id);
      else if (msg.cmd === "show") await browser.downloads.show(id);
      await refresh(id);
    } catch (e) {
      if (link === port) link.postMessage({type: "error", message: String(e.message).slice(0, 320)});
    }
  });
  link.onDisconnect.addListener(() => {
    if (link !== port) return;
    port = null;
    const wasConnected = connected;
    connected = false;
    stopFollowing();
    currentScan = null;
    sourceTab = undefined;
    if (!wasConnected && link.error) {
      badge("!", "Abra o Download Everything no Windows e tente novamente.", "#ba4633");
    }
    if (wasConnected) setTimeout(connect, 500);
  });
  return link;
}

function send(message, wake = false) {
  const link = connect();
  if (wake && !connected) {
    link.postMessage({type: "wake"});
  }
  link.postMessage(message);
}

// The first gallery can be used while the lesson mounts its delayed panel.
// Only append newly visible attachment rows to the exact scan that requested
// them. Never replay the whole page or invalidate earlier browser indices.
async function finishLesson(tabId,scan,task) {
  const state=await task;
  if (currentScan!==scan || sourceTab!==tabId || !port) return;
  const offset=scan.items.length;
  let rows=[];
  if (["ready","opened","waiting","unchanged"].includes(state.state)) {
    const [frame]=await browser.scripting.executeScript({
      target:{tabId}, args:[scan.url], func:url=>{
        if (document.hidden || location.href.split("#")[0]!==url.split("#")[0]) return null;
        return globalThis.__deMaterials?.additional() || [];
      }
    }).catch(()=>[]);
    if (!Array.isArray(frame?.result)) state.state="changed";
    else rows=frame.result;
  }
  if (currentScan!==scan || sourceTab!==tabId || !port) return;
  const seen=new Set(scan.items.filter(f=>f.material).map(f=>f.button ? f.actionId : f.url));
  for (const file of rows) {
    const key=file.button ? file.actionId : file.url;
    if (!key || seen.has(key) || file.url.length>8192 || scan.items.length>=4000) continue;
    seen.add(key);
    scan.items.push({...file,frameId:0,material:true,family:"0-"+(100000+scan.items.length),
      source:"Material da aula",label:file.name});
  }
  scan.lessonPanel=state;
  const n=scan.items.length;
  send({type:"lateMaterials",url:scan.url,scanId:scan.scanId,offset,lessonPanel:state,items:scan.items.slice(offset)});
  badge(n>999?"999+":String(n),"Analisar esta página • Download Everything");
}

async function analyze(tab, automatic = false) {
  if (tab.incognito) return;
  const token = ++generation;
  badge("…", "Analisando a página");
  try {
    const target={tabId:tab.id,allFrames:following};
    let lessonPanel, panelTask;
    const page=tab.url || (await browser.tabs.get(tab.id)).url;
    if (lessonPage(page)) {
      if (!automatic) send({type:"startingLesson"},true);
      await browser.scripting.executeScript({target:{tabId:tab.id},files:["materials.js"]}).catch(()=>{});
      if (token!==generation) return;
      panelTask=browser.scripting.executeScript({
        target:{tabId:tab.id},func:openLessonPanel,args:[page,automatic]
      }).catch(()=>[]).then(([panel])=>{
        lessonPanel=panel?.result || {state:"failed",expected:0};
        return lessonPanel;
      });
    }
    if (following && watched===tab.id) {
      await browser.scripting.executeScript({target,files:["watch.js"]});
      if (responses.size) await browser.scripting.executeScript({
        target:{tabId:tab.id},func:entries=>{ globalThis.__deResponseTypes=entries; },args:[Array.from(responses.values())]
      });
    }
    const frames=await browser.scripting.executeScript({target,files:["materials.js","scan.js"]});
    if (token !== generation || (automatic && (!following || !connected || watched!==tab.id))) return;
    const content=collect(frames);
    if (lessonPage(content.url)) {
      content.lessonPanel=lessonPanel || {state:panelTask?"searching":"failed",expected:0};
      if (automatic && lessonPanel?.state==="preserved" && currentScan?.url===content.url &&
          currentScan.lessonPanel && currentScan.items.some(i=>i.material)===content.items.some(i=>i.material))
        content.lessonPanel=currentScan.lessonPanel;
    }
    if (!automatic || sourceTab!==tab.id || currentScan?.url!==content.url || currentScan?.title!==content.title ||
        JSON.stringify(currentScan.lessonPanel)!==JSON.stringify(content.lessonPanel) ||
        currentScan.blocked!==content.blocked || currentScan.hotmart!==content.hotmart ||
        JSON.stringify(currentScan.players)!==JSON.stringify(content.players) ||
        currentScan.protectedMedia!==content.protectedMedia || JSON.stringify(currentScan.streams)!==JSON.stringify(content.streams) ||
        JSON.stringify(currentScan.items)!==JSON.stringify(content.items)) {
      currentScan = {...content, scanId: crypto.randomUUID(), type: "scan", automatic};
      sourceTab=tab.id;
      send(currentScan, !automatic);
    }
    const n = currentScan.items.length;
    badge(n > 999 ? "999+" : String(n), "Analisar esta página • Download Everything");
    if (panelTask && content.lessonPanel && (content.lessonPanel.state==="searching" ||
        (["ready","opened"].includes(content.lessonPanel.state) &&
         content.items.filter(f=>f.material).length<Math.max(1,content.lessonPanel.expected)))) {
      await finishLesson(tab.id,currentScan,panelTask);
    }
  } catch {
    if (automatic) {
      badge("", "Analisar esta página • Download Everything");
      return;
    }
    send({type: "error", message: "O Firefox não permite analisar esta aba. Abra uma página comum e tente de novo."}, true);
    badge("!", "Não foi possível acessar esta aba", "#ba4633");
  }
}

function track(item, isNew = false) {
  if (!item || item.incognito) return;
  const id = item.id;
  if (!downloadKeys.has(id)) {
    const key = "ff-" + crypto.randomUUID();
    downloadKeys.set(id, key);
    byKey.set(key, id);
    for (const [old, k] of downloadKeys) {
      if (downloadKeys.size <= 250) break;
      if (!active.has(old)) { downloadKeys.delete(old); byKey.delete(k); }
    }
  }
  const live = item.state === "in_progress" || item.paused;
  if (live) active.add(id);
  else active.delete(id);
  const state = item.paused ? "paused" : item.state === "complete" ? "done" :
    item.state === "in_progress" ? "running" : item.error === "USER_CANCELED" ? "canceled" : "error";
  if (connected || isNew || (!live && port)) send({
    type: "transfer", id: downloadKeys.get(id), name: (item.filename || "").split(/[\\/]/).pop() || "Download",
    state, done: state === "done" ? Math.max(0, item.fileSize || 0, item.totalBytes || 0, item.bytesReceived || 0) : item.bytesReceived,
    total: item.totalBytes, resumable: !!item.canResume,
    error: item.error || "", first: isNew
  }, isNew);
  if (active.size && !timer) timer = setInterval(poll, 650);
  if (!active.size && timer) { clearInterval(timer); timer = null; }
}

async function refresh(id) {
  const [item] = await browser.downloads.search({id});
  if (item && downloadKeys.has(id)) track(item);
  else active.delete(id);
}

async function poll() {
  if (refreshing || !connected) return;
  refreshing = true;
  try { await Promise.all(Array.from(active, refresh)); }
  finally { refreshing = false; }
}

async function startup() {
  connect();
  const list = await browser.downloads.search({state: "in_progress"});
  for (const item of list) if (!downloadKeys.has(item.id)) track(item);
}

browser.action.onClicked.addListener(tab => analyze(tab));
browser.downloads.onCreated.addListener(item => track(item, true));
browser.downloads.onChanged.addListener(({id}) => {
  if (downloadKeys.has(id)) refresh(id);
});
browser.downloads.onErased.addListener(id => {
  if (downloadKeys.has(id) && connected) send({type: "erase", id: downloadKeys.get(id)});
  active.delete(id);
  byKey.delete(downloadKeys.get(id));
  downloadKeys.delete(id);
});
browser.runtime.onStartup.addListener(startup);
browser.runtime.onInstalled.addListener(startup);
