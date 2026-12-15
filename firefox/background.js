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
const followGrants=new Set();
let followTimer, followBusy=false, followAgain=false;
let generation = 0;
const origins = ["http://*/*", "https://*/*"];

let watched = -1, dirtyTimer;
const {Inventory,rank}=globalThis.__deLimits;
const responses=new Inventory(900);
function trackTab(id) {
  if (following) generation++;
  if (watched !== id && watched >= 0) browser.tabs.sendMessage(watched,{type:"unwatch"}).catch(()=>{});
  watched=id;
  responses.clear();
  documents.clear();
  clearTimeout(dirtyTimer);
  dirtyTimer=null;
}
function changed(id) {
  if (dirtyTimer || !watching() || watched!==id) return;
  dirtyTimer=setTimeout(()=>{
    dirtyTimer=null;
    if (following && watched===id) schedule();
    else if (playback?.state==="watching" && playback.tab===id) refreshPlayback(playback);
  },following?500:250);
}
const {classifyResponse,html}=globalThis.__deFiles;
function observe(r) {
  if (r.tabId!==watched || !connected || !watching() || r.incognito || r.method!=="GET" || r.url.length>8192) return;
  const frameId=r.frameId??0, doc=documents.get(frameId);
  if (doc) {
    if (doc.id && r.documentId && doc.id!==r.documentId ||
        r.documentUrl && r.documentUrl.split("#",1)[0]!==doc.url.split("#",1)[0]) return;
  } else if (!r.documentId || !/^https?:\/\//.test(r.documentUrl) || r.documentUrl.length>8192 ||
      r.type==="main_frame" || r.type==="sub_frame") return;
  const key=frameId+"|"+r.url;
  // During navigation only Firefox knows the document identity. Keep metadata
  // provisional until the isolated scan confirms both its UUID and route.
  const stamp=doc ? {documentKey:doc.key} : {earlyId:r.documentId,earlyUrl:r.documentUrl};
  if (r.statusCode===401 || r.statusCode===403) {
    if (doc && currentScan?.players?.some(p=>p.frameId===frameId && p.sources.includes(r.url))) {
      responses.put(key,{url:r.url,status:r.statusCode,frameId,documentKey:doc.key},7);
      changed(r.tabId);
    }
    return;
  }
  if (![200,206].includes(r.statusCode)) return;
  // Retain only normalized metadata, no raw headers or response bodies.
  const header=name=>r.responseHeaders?.find(h=>h.name.toLowerCase()===name)?.value||"";
  const mime=header("content-type"),disposition=header("content-disposition");
  const record=classifyResponse({url:r.url,mime,disposition});
  const prior=responses.get(key);
  if (!record) {
    const htmlPage=html(mime) && !["main_frame","sub_frame"].includes(r.type);
    if (htmlPage || disposition && /filename/i.test(disposition) || /(?:mp2t|iso\.segment)/i.test(mime)) {
      if (!prior?.rejected && responses.put(key,{url:r.url,rejected:true,frameId,...stamp},prior?7:1) && doc) changed(r.tabId);
    }
    return;
  }
  const {kind,ext,stream,filename:attachment}=record;
  if (prior?.stream && !stream || prior?.kind===kind && prior.ext===ext && prior.attachment===attachment && prior.stream===stream) return;
  const active=(stream || kind==="video") && currentScan?.players?.some(p=>p.frameId===frameId && p.playing && p.sources.includes(r.url));
  if (!responses.put(key,{url:r.url,kind,ext,attachment:attachment.slice(0,200),stream,frameId,...stamp},
    Math.max(rank(kind,attachment,stream,active),responses.sizes.get(key)?.rank||0))) return;
  if (doc && (stream || kind==="video" || kind==="audio" || attachment || ["document","archive","subtitle"].includes(kind) || following && r.type==="xmlhttprequest")) changed(r.tabId);
}
browser.webRequest.onResponseStarted.addListener(observe,{urls:origins},["responseHeaders"]);
function collect(frames) {
  const top=frames.find(frame=>frame.frameId===0)?.result;
  if (!top?.items) throw new Error("Sem acesso à página principal");
  const limits={items:0,sources:0,responses:responses.dropped};
  const data={...top,limits,items:[],players:[],actions:[]};
  // Reserve room for the delayed lesson panel before publishing remote indices.
  const reserve=lessonPage(top.url)?Math.max(0,250-top.items.filter(f=>f.material).length):0;
  const items=new Inventory(4000-reserve,9800000), streams=new Inventory(20), players=new Inventory(32);
  const loaded=new Set(frames.filter(f=>f.frameId && f.result?.players?.some(p=>p.access==="full")).map(f=>f.result.url));
  const encoder=new TextEncoder();
  for (const {result:r,frameId} of frames.sort((a,b)=>a.frameId-b.frameId)) {
    if (!r?.items) continue;
    data.blocked=Math.max(data.blocked,r.blocked);
    data.hotmart||=r.hotmart;
    data.limited||=r.limited;
    data.protectedMedia||=r.protectedMedia;
    limits.items+=r.limits?.items||0;
    limits.sources+=r.limits?.sources||0;
    for (const action of r.actions||[]) if (data.actions.length<24) {
      data.actions.push({...action,frameId,documentKey:r.documentKey});
    }
    const playing=new Set();
    // A same-URL navigation inside an iframe can keep the frame ID while
    // restarting its element counter. Scope that counter to the document.
    const prefix=frameId && r.documentKey ? frameId+"-"+r.documentKey.slice(-12)+"-" : frameId+"-";
    for (const p of r.players || []) {
      if (p.access==="partial" && p.sources.some(s=>loaded.has(s))) continue;
      const sources=p.sources.slice();
      if (frameId && p.access==="full" && r.players.length===1 && !sources.includes(r.url)) sources.push(r.url);
      const id=prefix+p.id;
      if (p.playing) for (const s of sources) playing.add(s);
      players.put(id,{...p,id,frameId,sources},p.protection==="indicated"?7:p.playing?6:p.access==="full"?5:1);
    }
    for (const [i,url] of r.streams.entries()) {
      const level=playing.has(url)?7:r.streamRanks?.[i]??2;
      streams.put(url,url,level);
    }
    for (const f of r.items) {
      if (frameId && f.kind==="page") continue;
      const key=f.button ? "material:"+f.actionId : f.url;
      const level=rank(f.kind,f.material || f.source==="Anexo",false,playing.has(f.url));
      if (items.has(key) && items.sizes.get(key).rank>=level) continue;
      if (!items.room(level)) {items.dropped++;continue;}
      f.frameId=frameId;
      if (f.playerId) f.playerId=prefix+f.playerId;
      f.family=frameId+"-"+f.family;
      const raw=JSON.stringify(f);
      items.put(key,f,level,/[\u0080-\uffff]/.test(raw)?encoder.encode(raw).length:raw.length);
    }
  }
  delete data.streamRanks;
  data.items=Array.from(items.values());
  data.players=Array.from(players.values());
  data.streams=streams.prioritizedKeys();
  limits.items+=items.dropped;
  limits.sources+=streams.dropped+players.dropped;
  data.limited||=Object.values(limits).some(Boolean);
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

function stopFollowing() {
  if (!following) return;
  following = false;
  trackTab(-1);
  generation++;
  clearTimeout(followTimer);
  followTimer=null;
  followAgain=false;
  if (connected && port) port.postMessage({type: "follow", active: false});
  if (followGrants.size) browser.permissions.remove({origins:[...followGrants]}).catch(()=>{});
  followGrants.clear();
}

function schedule() {
  if (!connected || !following || followTimer!=null) return;
  if (followBusy) {followAgain=true;return;}
  // Keep the original deadline under continuous DOM and network activity.
  // Coalesce updates that arrive during a scan into one trailing read.
  followTimer = setTimeout(async () => {
    followTimer=null;
    followBusy=true;
    const token=generation;
    try {
      const [tab] = await browser.tabs.query({active:true,lastFocusedWindow:true}).catch(()=>[]);
      if (token!==generation || !following || !connected || !tab || tab.incognito ||
          tab.status!=="complete" || !/^https?:\/\//.test(tab.url)) return;
      if (watched!==tab.id) trackTab(tab.id);
      await analyze(tab,true);
    } finally {
      followBusy=false;
      if (followAgain) {followAgain=false;schedule();}
    }
  }, 700);
}

browser.runtime.onMessage.addListener((msg, sender) => {
  if (fromDialog(sender,playback)) {
    if (msg.type==="playbackOrigins") return Promise.resolve(playback.origins);
    if (msg.type==="playbackDecision") return handlePermission(playback,msg.ok===true);
  }
  if (msg.type==="watchMode" && sender.tab && watched===sender.tab.id)
    return Promise.resolve(following?"follow":"playback");
  if (msg.type==="changed" && sender.tab) {
    const doc=documents.get(sender.frameId||0);
    const ok=watching() && watched===sender.tab.id && sender.tab.active && doc?.key===msg.documentKey;
    if (ok && playback && !sender.frameId && msg.url!==playback.url) {
      stopPlayback("changed");
      return Promise.resolve(false);
    }
    if (ok) changed(watched);
    return Promise.resolve(ok);
  }
  if (msg.type !== "follow" || sender.url !== browser.runtime.getURL("acompanhar.html")) return;
  return browser.permissions.contains({origins}).then(ok => {
    if (!ok) throw new Error("Permissão ausente");
    stopPlayback();
    for (const origin of origins) if (msg.added?.includes(origin)) followGrants.add(origin);
    following = true;
    send({type: "follow", active: true}, !connected);
    schedule();
    return true;
  });
});
browser.permissions.onRemoved.addListener(async change => {
  if (!change.origins?.length) return;
  const p=playback;
  const required=following ? origins : p?.state==="watching" && (p.required || p.origins);
  if (!required?.length || await browser.permissions.contains({origins:required}).catch(()=>false)) return;
  if (p ? p!==playback : !following) return;
  const id=currentScan?.scanId;
  forgetScan();
  if (id && connected && port) port.postMessage({type:"expired",scanId:id});
});
function expireContext(id) {
  if (sourceTab!==id || !currentScan) return;
  const {scanId}=currentScan;
  currentScan=null;
  sourceTab=undefined;
  if (connected && port) port.postMessage({type:"expired",scanId});
}
browser.tabs.onRemoved.addListener(id=>{
  if (playback?.dialog===id) stopPlayback("denied");
  if (playback?.tab===id) stopPlayback("changed");
  if (watched===id) trackTab(-1);
  expireContext(id);
});
browser.tabs.onActivated.addListener(({tabId})=>{
  if (playback && tabId!==playback.tab &&
      !(playback.state==="permission" && (playback.dialog===undefined || tabId===playback.dialog))) stopPlayback("changed");
  if (following) {trackTab(tabId); schedule();}
});
browser.tabs.onUpdated.addListener((_id, change, tab) => {
  if (playback?.tab===tab.id && (change.status==="loading" || change.url && change.url!==playback.url)) stopPlayback("changed");
  if (change.status==="loading" || change.url && change.url!==currentScan?.url) expireContext(tab.id);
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

function forgetScan() {
  const tab=sourceTab, key=currentScan?.documentKey;
  generation++;
  stopPlayback();
  stopFollowing();
  currentScan=null;
  sourceTab=undefined;
  // Drop references to export controls and lesson buttons in the source tab.
  if (tab!==undefined && key) browser.tabs.sendMessage(tab,{type:"forgetScan",documentKey:key}).catch(()=>{});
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
      if (msg.cmd==="observePlayback") {
        if (msg.active) await requestPlayback(msg.scanId).catch(e=>{stopPlayback("changed");throw e;});
        else if (playback?.scanId===msg.scanId) stopPlayback();
        return;
      }
      if (msg.cmd === "follow") {
        if (msg.active) stopPlayback();
        if (msg.active) await browser.runtime.openOptionsPage();
        else stopFollowing();
        return;
      }
      if (msg.cmd==="forget") {
        if (msg.scanId && msg.scanId===currentScan?.scanId) forgetScan();
        return;
      }
      if (msg.cmd === "off") {
        connected = false;
        forgetScan();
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
      if (msg.cmd==="showAction") {
        const scan=currentScan, tabId=sourceTab;
        if (!scan || scan.scanId!==msg.scanId || (scan.revision||0)!==(msg.revision||0)) throw new Error("A página mudou. Atualize a análise.");
        const action=scan.actions?.[msg.index];
        const tab=await browser.tabs.get(tabId).catch(()=>null);
        if (!action || !tab || tab.incognito || tab.url!==scan.url || scan!==currentScan)
          throw new Error("A página original não está disponível.");
        await browser.tabs.update(tabId,{active:true});
        if (currentScan!==scan || !await browser.tabs.sendMessage(tabId,{type:"showControl",id:action.id,
          documentKey:action.documentKey},{frameId:action.frameId}).catch(()=>false))
          throw new Error("O botão mudou. Atualize a análise no Firefox.");
        await browser.windows.update(tab.windowId,{focused:true});
        return;
      }
      if (msg.cmd === "download") {
        const scan = currentScan;
        const tabId = sourceTab;
        if (!scan || scan.scanId !== msg.scanId || (scan.revision||0)!==(msg.revision||0) || !Array.isArray(msg.indexes)) {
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
      if (link === port) link.postMessage({type: "error", playback:msg.cmd==="observePlayback",message: String(e.message).slice(0, 320)});
    }
  });
  link.onDisconnect.addListener(() => {
    if (link !== port) return;
    port = null;
    const wasConnected = connected;
    connected = false;
    forgetScan();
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
  const matches=()=>currentScan?.scanId===scan.scanId && currentScan.documentKey===scan.documentKey &&
    currentScan.url===scan.url && sourceTab===tabId && port;
  const state=await task;
  if (!matches()) return;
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
  if (!matches()) return;
  scan=currentScan;
  const offset=scan.items.length;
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
  send({type:"lateMaterials",url:scan.url,scanId:scan.scanId,revision:scan.revision||0,offset,lessonPanel:state,items:scan.items.slice(offset)});
  badge(n>999?"999+":String(n),"Analisar esta página • Download Everything");
}

async function analyze(tab, automatic = false) {
  if (tab.incognito) return;
  if (!automatic) stopPlayback();
  const token = ++generation;
  badge("…", "Analisando a página");
  try {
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
    const frames=await inspectFrames(tab.id,following && watched===tab.id);
    if (token !== generation || (automatic && (!following || !connected || watched!==tab.id))) return;
    const content=collect(frames);
    if (lessonPage(content.url)) {
      content.lessonPanel=lessonPanel || {state:panelTask?"searching":"failed",expected:0};
      if (automatic && lessonPanel?.state==="preserved" && currentScan?.url===content.url &&
          currentScan.lessonPanel && currentScan.items.some(i=>i.material)===content.items.some(i=>i.material))
        content.lessonPanel=currentScan.lessonPanel;
    }
    if (!automatic || sourceTab!==tab.id || different(content)) {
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
