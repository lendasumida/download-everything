"use strict";

// A one-off observation has its own lifetime. Authorization is bound to a
// single options tab and the requesting scan, never to messages from a site.
let playback=null;
const documents=new Map();
const watching=()=>following || playback?.state==="watching";
const permissionPage=()=>browser.runtime.getURL("acompanhar.html");
function playbackStatus(scanId,state) {
  if (connected && port) port.postMessage({type:"playbackStatus",scanId,state});
}
function releasePlayback(p) {
  if (p.granted.length && !following) {
    browser.permissions.remove({origins:p.granted}).catch(()=>{});
    p.granted=[];
  }
}
function stopPlayback(reason="stopped") {
  const p=playback;
  if (!p) return;
  playback=null;
  clearTimeout(p.timer);
  if (p.dialog!==undefined) browser.tabs.remove(p.dialog).catch(()=>{});
  if (!following) trackTab(-1);
  releasePlayback(p);
  playbackStatus(p.scanId,reason);
}

async function samePage(p) {
  const tab=await browser.tabs.get(p.tab).catch(()=>null);
  return p===playback && p.scanId===currentScan?.scanId && p.tab===sourceTab &&
    tab?.active && !tab.incognito && tab.url===p.url;
}

async function requestPlayback(scanId) {
  if (following || !currentScan || currentScan.scanId!==scanId || !currentScan.documentKey)
    throw new Error("Atualize a aba com Alt + Shift + D e tente novamente.");
  stopPlayback();
  const p=playback={scanId,tab:sourceTab,url:currentScan.url,documentKey:currentScan.documentKey,
    state:"starting",origins:[],granted:[],token:crypto.randomUUID()};
  if (!await samePage(p)) {
    if (p===playback) stopPlayback("changed");
    return;
  }
  // activeTab already covers the page. Offer only embedded players' specific
  // HTTP(S) hosts. CDN and unknown frames remain outside the temporary grant.
  const candidates=new Set();
  for (const player of currentScan.players) {
    if (player.access!=="partial") continue;
    for (const href of player.sources) {
      const u=new URL(href);
      if (u.origin!==new URL(p.url).origin && ["https:","http:"].includes(u.protocol) && candidates.size<8)
        candidates.add(u.protocol+"//"+u.hostname+"/*");
    }
  }
  p.required=[...candidates];
  for (const origin of candidates) {
    if (!await browser.permissions.contains({origins:[origin]})) p.origins.push(origin);
  }
  if (playback!==p) return;
  if (!p.origins.length) return beginPlayback(p);
  p.state="permission";
  playbackStatus(p.scanId,p.state);
  p.timer=setTimeout(()=>{if (p===playback) stopPlayback("stopped");},90000);
  const tab=await browser.tabs.create({url:permissionPage()+"?playback="+p.token,active:true});
  if (playback===p) p.dialog=tab.id;
  else browser.tabs.remove(tab.id).catch(()=>{});
}

function fromDialog(sender,p) {
  return p && p.state==="permission" && sender.tab?.id===p.dialog &&
    sender.url===permissionPage()+"?playback="+p.token;
}
async function handlePermission(p,granted) {
  if (granted) p.granted=[...p.origins];
  const dialog=p.dialog;
  p.dialog=undefined;
  if (p!==playback) { releasePlayback(p); return false; }
  p.state="returning";
  // Do not activate an unrelated site or continue after navigation.
  const tab=await browser.tabs.get(p.tab).catch(()=>null);
  if (tab?.url===p.url && !tab.incognito && p===playback)
    await browser.tabs.update(p.tab,{active:true}).catch(()=>{});
  await browser.tabs.remove(dialog).catch(()=>{});
  if (p!==playback) return false;
  if (!granted || !(await browser.permissions.contains({origins:p.origins}))) {
    if (p===playback) stopPlayback("denied");
    return false;
  }
  return beginPlayback(p);
}

async function beginPlayback(p) {
  if (!await samePage(p)) {
    if (p===playback) stopPlayback("changed");
    return;
  }
  clearTimeout(p.timer);
  p.state="watching";
  trackTab(p.tab);
  p.timer=setTimeout(()=>{ if (p===playback) stopPlayback("finished"); },20000);
  playbackStatus(p.scanId,p.state);
  await refreshPlayback(p);
}

async function refreshPlayback(p) {
  if (p!==playback || p.state!=="watching") return;
  if (p.reading) { p.again=true; return; }
  p.reading=true;
  try {
    if (!await samePage(p)) throw new Error();
    const frames=await inspectFrames(p.tab,true);
    if (p!==playback) return;
    const content=collect(frames);
    if (p.documentKey!==content.documentKey || content.url!==p.url || !await samePage(p)) throw new Error();
    if (currentScan.lessonPanel) content.lessonPanel=currentScan.lessonPanel;
    if (different(content)) {
      const revision=(currentScan.revision||0)+1;
      currentScan={...content,scanId:p.scanId,revision,type:"playbackUpdate",automatic:true};
      send(currentScan);
    }
  } catch {
    if (p===playback) stopPlayback("changed");
  } finally {
    p.reading=false;
    if (p===playback && p.again) {p.again=false;changed(p.tab);}
  }
}

function different(content) {
  if (!currentScan) return true;
  if (currentScan.items.length!==content.items.length ||
    ["url","title","limited","documentKey","blocked","hotmart","protectedMedia","linksTruncated","login"].some(k=>currentScan[k]!==content[k]) ||
    ["limits","lessonPanel","players","streams","actions","links"].some(k=>JSON.stringify(currentScan[k])!==JSON.stringify(content[k]))) return true;
  // Rows on the wire are flat. Avoid serializing two complete snapshots for
  // each play or mutation, especially galleries with inline media.
  for (let i=0;i<content.items.length;i++) {
    const a=currentScan.items[i], b=content.items[i];
    for (const key in b) if (a[key]!==b[key]) return true;
    for (const key in a) if (!(key in b)) return true;
  }
  return false;
}

function bindResponses(frames) {
  documents.clear();
  for (const f of frames) if (f.result?.documentKey)
    documents.set(f.frameId,{key:f.result.documentKey,url:f.result.url,id:f.documentId});
  let early=false;
  for (const [key,r] of responses) {
    const doc=documents.get(r.frameId);
    if (doc && r.earlyId && r.earlyId===doc.id && r.earlyUrl===doc.url) {
      r.documentKey=doc.key;
      delete r.earlyId;
      delete r.earlyUrl;
      early=true;
    } else if (!doc || doc.key!==r.documentKey) responses.delete(key);
  }
  return early;
}

// Cache only response metadata from the same document as the script. Filter
// once more in the isolated world if an iframe navigated between injections.
async function inspectFrames(tabId,watch) {
  const target={tabId,allFrames:true};
  if (watch && responses.size) {
    const grouped=new Map();
    for (const r of responses.values()) {
      const doc=documents.get(r.frameId);
      if (!doc || doc.key!==r.documentKey) continue;
      if (!grouped.has(r.frameId)) grouped.set(r.frameId,[]);
      grouped.get(r.frameId).push(r);
    }
    await Promise.all([...grouped].map(([frameId,entries])=>
      browser.scripting.executeScript({target:{tabId,frameIds:[frameId]},func:rows=>{
        const doc=globalThis.__deDocument;
        if (doc?.url===location.href && doc.id===rows[0].documentKey) globalThis.__deResponseTypes=rows;
      },args:[entries]}).catch(()=>{})));
  }
  const files=["file-types.js","limits.js","actions.js","materials.js","scan.js"];
  const frames=await browser.scripting.executeScript({target,files}).catch(()=>
    browser.scripting.executeScript({target:{tabId},files}));
  if (watch && watched===tabId && watching()) {
    if (bindResponses(frames)) changed(tabId);
    await browser.scripting.executeScript({target,files:["watch.js"]}).catch(()=>{});
    if (watched!==tabId || !watching()) browser.tabs.sendMessage(tabId,{type:"unwatch"}).catch(()=>{});
  }
  return frames;
}
