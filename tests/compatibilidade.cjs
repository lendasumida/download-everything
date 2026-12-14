// Static, disposable WebExtension fixtures. No user profile, cookies or network.
const {readFileSync}=require("node:fs");
const {runInNewContext}=require("node:vm");
const assert=require("node:assert/strict");
const source=file=>readFileSync("firefox/"+file,"utf8");
async function playbackLifetime(){
  const removed=[],messages=[],timers=[];
  const tab={id:1,url:"https://aula.test/1",active:true};
  const sandbox={URL,crypto:require("node:crypto").webcrypto,connected:true,following:false,sourceTab:tab.id,
    currentScan:{scanId:"a",url:tab.url,items:[],players:[{access:"partial",sources:["https://player.test/embed/1"]}],documentKey:"d"},
    port:{postMessage:m=>messages.push(m)},browser:{
      tabs:{get:async()=>tab,remove:async()=>{},sendMessage:async()=>true},
      permissions:{contains:async()=>true,remove:async m=>removed.push(m)}
    },setTimeout:(cb,ms)=>timers.push({cb,ms}),clearTimeout:()=>{},
    trackTab:id=>{sandbox.watched=id;},collect:()=>sandbox.currentScan,
    send:m=>messages.push(m),different:()=>false
  };
  await runInNewContext(source("playback.js")+
    "\ninspectFrames=async()=>[];requestPlayback('a')",sandbox);
  assert(messages.some(m=>m.state==="watching"));
  assert.equal(sandbox.watched,1);
  assert(!messages.some(m=>m.type==="playbackUpdate"),"não repete dados idênticos");
  timers.find(t=>t.ms===20000).cb();
  assert.equal(messages.at(-1).state,"finished");
  assert.equal(sandbox.watched,-1);
  assert.equal(removed.length,0,"preserva acesso já concedido pelo usuário");
}

const {node,collect}=require("./scanner.cjs");
function benchmark(){
  const images=Array.from({length:18000},(_,i)=>node("img",{src:"/image/"+i+".jpg"}));
  images.push(node("a",{href:"/fim.pdf"}),video());
  const times=[];
  for(let i=0;i<9;i++) {
    const start=performance.now(), inventory=collect(page,images);
    times.push(performance.now()-start);
    assert(inventory.items.some(f=>f.name==="fim.pdf") && inventory.players.some(p=>p.playing));
  }
  console.log("18.000 imagens, PDF e player · mediana em 9 leituras Node",times.sort((a,b)=>a-b)[4].toFixed(2),"ms");
}
const page="https://aula.test/1", mainUrl="https://cdn.test/media.m3u8";
const video=()=>node("video",{src:mainUrl},{currentSrc:mainUrl,paused:false,readyState:4});
function extension(){
  const noop=()=>{},events={addListener:noop};
  const browser={webRequest:{onResponseStarted:events},runtime:{onMessage:events},
    permissions:{onRemoved:{addListener:fn=>{ctx.revoke=fn;}}},tabs:{onUpdated:events,onActivated:events,onRemoved:events},
    windows:{onFocusChanged:events},action:{setBadgeText:noop,setTitle:noop,setBadgeBackgroundColor:noop}};
  const ctx={browser,URL,TextEncoder,setTimeout:noop,clearTimeout:noop,lessonPage:()=>false};
  const code=source("file-types.js")+"\n"+source("limits.js")+"\n"+source("playback.js")+"\n"+source("background.js").split("browser.action.onClicked")[0];
  runInNewContext(code+`
    connected=true; following=true; watched=1;
    documents.set(0,{key:"d",url:"https://aula.test/1"});
    Object.assign(globalThis,{observe,collect,finishLesson,responses,
      setScan:s=>{currentScan=s;sourceTab=1;port={postMessage:m=>globalThis.sent=m};}
    });`,ctx);
  return ctx;
}
function entry(url,type="image/jpeg"){
  return {url,method:"GET",type:"xmlhttprequest",tabId:1,frameId:0,documentUrl:page,statusCode:200,
    responseHeaders:[{name:"Content-Type",value:type}]};
}
async function releaseAfterUse() {
  for (const reason of ["forget","off","disconnect","revoke","playback-revoke"]) {
    const api=extension();
    let message,disconnected;
    const sent=[];
    const port={postMessage:m=>sent.push(m),disconnect(){},
      onMessage:{addListener:f=>{message=f;}},onDisconnect:{addListener:f=>{disconnected=f;}}};
    api.browser.runtime.connectNative=()=>port;
    api.browser.tabs.sendMessage=async()=>{};
    api.browser.permissions.remove=async()=>{};
    api.browser.permissions.contains=async()=>false;
    api.connect();
    runInNewContext('currentScan={scanId:"test",items:[]}; sourceTab=1',api);
    api.observe(entry("https://cdn.test/f.pdf","application/pdf"));
    assert(api.responses.size>0);
    if (reason==="disconnect") disconnected();
    else if (reason.endsWith("revoke")) {
      if (reason==="playback-revoke")
        runInNewContext('following=false; playback={scanId:"test",state:"watching",tab:1,granted:[],origins:["https://cdn.test/*"]}',api);
      api.revoke({origins:["https://*/*"]});
      await new Promise(resolve=>setImmediate(resolve));
      assert(sent.some(m=>m.type==="expired" && m.scanId==="test"),"expira a galeria no app após "+reason);
    } else {
      if (reason==="forget") {
        await message({cmd:reason,scanId:"old"});
        assert(api.responses.size,"uma ordem obsoleta não apaga o inventário atual");
      }
      await message({cmd:reason,scanId:"test"});
    }
    assert.equal(api.responses.size,0,"sem metadados após "+reason);
    assert(runInNewContext('!following && !playback && !documents.size && watched===-1',api),reason);
    assert(runInNewContext('currentScan===null && sourceTab===undefined',api),reason);
  }
}
async function busyPage() {
  const api=extension(), scheduled=new Map(), seen=[];
  let now=0,serial=0,finish;
  api.setTimeout=(cb,ms)=>{scheduled.set(++serial,{at:now+ms,cb});return serial;};
  api.clearTimeout=key=>scheduled.delete(key);
  api.browser.tabs.query=async()=>[{id:1,url:page,active:true,status:"complete"}];
  api.browser.tabs.sendMessage=async()=>{};
  api.analyze=()=>{seen.push(now);return new Promise(resolve=>{finish=resolve;});};
  async function tick() {
    api.changed(1);
    for(const [key,{at,cb}] of scheduled) if(at<=now) {scheduled.delete(key);cb();}
    await new Promise(resolve=>setImmediate(resolve));
    now+=100;
  }
  while(now<4000) await tick();
  assert.equal(seen.length,1,"uma leitura pendente durante alterações contínuas");
  assert(seen[0]<2000,"o primeiro vídeo não espera as alterações pararem");
  finish();
  await new Promise(resolve=>setImmediate(resolve));
  while(now<5500) await tick();
  assert.equal(seen.length,2,"agrega alterações em uma leitura posterior");
  api.stopFollowing();
  finish();
  while(now<7300) await tick();
  assert.equal(seen.length,2,"encerrar descarta atualizações pendentes");
}
function earlyResponses() {
  const api=extension(), url="https://cdn.test/early",origin="https://aula.test/frame";
  const response={...entry(url,"application/pdf"),frameId:9,documentId:"uuid-a",documentUrl:origin};
  api.observe({...response,tabId:5});
  api.observe({...response,documentId:undefined});
  api.observe({...response,incognito:true});
  assert.equal(api.responses.size,0,"nenhum dado antecipado sem autorização e identificador");
  api.observe(response);
  assert.equal(api.responses.size,1,"resposta antecipada retida apenas até a identificação da página");
  const frame={frameId:9,documentId:"uuid-a",result:{url:origin,documentKey:"k"}};
  api.bindResponses([{...frame,documentId:"uuid-b"}]);
  assert.equal(api.responses.size,0,"outro documento na mesma URL");
  api.bindResponses([]);
  api.observe(response);
  api.bindResponses([{...frame,result:{url:origin+"?aula=2",documentKey:"new"}}]);
  assert.equal(api.responses.size,0,"mesmo documento após mudança de rota");
  api.bindResponses([]);
  api.observe(response);
  assert(api.bindResponses([frame]));
  const first=[...api.responses.values()][0];
  assert.equal(first.documentKey,"k");
  assert(!api.bindResponses([frame]),"só agenda a primeira leitura complementar");
}
function lateManifestAfterImages(reverse) {
  const api=extension();
  const rows=Array.from({length:900},(_,i)=>entry("https://cdn.test/img/"+i));
  rows.push(entry(mainUrl,"application/vnd.apple.mpegurl"));
  for(const r of reverse?rows.reverse():rows) api.observe(r);
  assert.equal(api.responses.size,900);
  const items=[...api.responses.values()];
  assert(items.some(r=>r.url===mainUrl && r.stream),"prioridade do manifesto na rede");
  const merged=api.collect([{frameId:0,result:collect(page,[],[],items)}]);
  assert(merged.limited && merged.limits.responses===1,"descarte de resposta visível");
  assert(merged.streams.includes(mainUrl));
}
function mainVideoAfterEmbeds(reverse){
  const nodes=Array.from({length:45},(_,i)=>node("iframe",{src:"https://player.vimeo.com/video/"+(100000+i)}));
  nodes.push(video());
  const inventory=collect(page,reverse?nodes.reverse():nodes);
  assert.equal(inventory.streams.length,20);
  assert.equal(inventory.streams[0],mainUrl,"resolver o vídeo principal antes dos 20 quadros");
  assert(inventory.limited && inventory.limits.sources>0);
  assert(inventory.players.length<=32 && inventory.players.some(p=>p.playing));
  const api=extension();
  const merged=api.collect([{frameId:0,result:collect(page,nodes.filter(n=>n.localName==="iframe"))},
    {frameId:9191123101,result:collect("https://cdn.test/player",[video()])}]);
  assert(merged.streams.includes(mainUrl) && merged.players.some(p=>p.playing));
  assert.equal(merged.streams[0],mainUrl,"prioridade mantida entre quadros");
}
function lateDocumentAtItemLimit(reverse){
  const nodes=Array.from({length:4100},(_,i)=>node("img",{src:"/image/"+i+".jpg"}));
  nodes.push(node("a",{href:"/material.pdf"}),video());
  const inventory=collect(page,reverse?nodes.reverse():nodes);
  assert.equal(inventory.items.length,4000);
  assert(inventory.items.some(f=>f.url.endsWith("/material.pdf")),"anexo no limite");
  assert(inventory.streams.includes(mainUrl) && inventory.limited && inventory.limits.items>0);
  const api=extension();
  const merged=api.collect([{frameId:0,result:inventory},
    {frameId:2,result:collect("https://cdn.test/player",[node("a",{href:"/outra.pdf"})])}]);
  assert.equal(merged.items.length,4000);
  assert.equal(merged.items.filter(i=>i.kind==="document").length,2);
}
function frameReplaced() {
  const api=extension();
  const rows=key=>api.collect([{frameId:0,result:collect(page,[])},
    {frameId:9,result:{...collect("https://cdn.test/player",[node("video",{src:"https://cdn.test/asset.mp4"})]),documentKey:key}}]);
  const first=rows("same"), second=rows("same"), next=rows("new");
  assert.equal(first.players[0].id,second.players[0].id);
  assert.equal(first.items.find(f=>f.kind==="video").playerId,first.players[0].id);
  assert.notEqual(first.players[0].id,next.players[0].id,"um quadro recarregado recebe outro identificador");
}
async function pendingMaterialsDuringRevision(){
  const api=extension();
  const old={scanId:"same",documentKey:"d",url:page,items:[],lessonPanel:{state:"searching"}};
  const next={...old,items:[{url:page+"/video.mp4"}],revision:1};
  api.setScan(old);
  api.browser.scripting={executeScript:async()=>[{result:[{url:page+"/novo.pdf",name:"novo.pdf",kind:"document"}]}]};
  const pending=api.finishLesson(1,old,Promise.resolve({state:"ready",expected:1}));
  api.setScan(next);
  await pending;
  assert.equal(api.sent?.offset,1,"o offset usa a versão atual da mesma galeria");
  assert.equal(next.items[1].name,"novo.pdf");
  api.sent=null;
  api.setScan({...old,documentKey:"new"});
  await api.finishLesson(1,old,Promise.resolve({state:"ready",expected:1}));
  assert.equal(api.sent,null,"ignora o documento anterior");
}
function manifestOverridesDomHint(){
  for (const mime of ["application/vnd.apple.mpegurl","application/dash+xml"]) {
    const path="https://cdn.test/media?sig=a1";
    const nodes=[node("video",{src:path})];
    const result=collect(page,nodes,[],[{url:path,stream:true}]);
    assert(!result.items.some(i=>i.url===path),"uma playlist nunca deve aparecer como MP4");
    assert(result.streams.includes(path));
    const api=extension();
    api.observe(entry(path,"video/mp4"));
    api.observe(entry(path,mime));
    const [row]=api.responses.values();
    assert(row.stream && !row.kind);
    api.observe(entry(path,"video/mp4"));
    assert([...api.responses.values()][0].stream);
  }
}
function matchingFormats(){
  const {classifyResponse}=extension().__deFiles;
  const file=(mime,name)=>classifyResponse({url:page,mime,disposition:"attachment; filename="+name});
  assert.equal(file("application/pdf","a.docx"),null);
  assert.equal(file("video/webm","a.mp4"),null);
  assert.equal(file("application/zip","a.rar"),null);
  assert.equal(file("image/jpeg","a.jpeg").ext,"jpeg");
  assert.equal(file("video/mp4","a.m4v").ext,"m4v");
  assert.equal(file("application/octet-stream","a.docx").kind,"document");
  const url=page+"/foto.jpg";
  const received=collect(page,[],[],[{url,kind:"image",ext:"webp",attachment:""}]);
  assert.equal(received.items.find(item=>item.url===url)?.name,"foto.webp","a resposta pode negociar outro formato");
}
function extensionlessFiles(){
  const api=extension();
  const office="application/vnd.openxmlformats-officedocument.";
  const examples=[
    [office+"wordprocessingml.document","docx","document"],
    [office+"spreadsheetml.sheet","xlsx","document"],
    [office+"presentationml.presentation","pptx","document"],
    ["application/pdf","pdf","document"],["application/zip","zip","archive"],
    ["text/vtt","vtt","subtitle"],["audio/mpeg","mp3","audio"],["video/webm","webm","video"]
  ];
  for (const [i,[mime]] of examples.entries()) api.observe(entry(page+"/asset?id="+i,mime+"; charset=utf-8"));
  const login=page+"/login.pdf";
  api.observe(entry(login,"text/html; charset=utf-8"));
  const named=entry(page+"/from","application/octet-stream");
  named.responseHeaders.push({name:"content-disposition",value:"attachment; filename=me.pdf; filename*=UTF-8''Li%C3%A7%C3%A3o.pdf"});
  api.observe(named);
  const unnamed=entry(page+"/download","application/octet-stream");
  unnamed.responseHeaders.push({name:"content-disposition",value:"attachment"});
  api.observe(unnamed);
  const incompatible=entry(page+"/mix","application/pdf");
  incompatible.responseHeaders.push({name:"content-disposition",value:'attachment; filename="mudar.exe"'});
  api.observe(incompatible);
  const reports=collect(page,[node("a",{href:login}),node("video",{src:page+"/mix"})],[],[...api.responses.values()]);
  for (const [i,[mime,ext,kind]] of examples.entries())
    assert(reports.items.some(f=>f.url===page+"/asset?id="+i&&f.kind===kind&&f.ext===ext),mime);
  assert(!reports.items.some(f=>f.url===login||f.url===page+"/mix"),"exclui HTML de login e nome incompatível");
  assert(reports.items.some(f=>f.url===page+"/from"&&f.name==="Lição.pdf"&&f.kind==="document"));
  assert(reports.items.some(f=>f.url===page+"/download"&&f.kind==="other"));
  for(const [type,path] of [["video/mp2t","x.ts"],["video/iso.segment","file?id=3"],["video/mp4","chunk.m4s"]]){
    const src=page+"/"+path;
    api.observe(entry(src,type));
    assert(![...api.responses.values()].some(r=>r.url===src&&r.kind==="video"));
  }
}
async function observeAnchors(){
  let records,requested=0;
  const ignore=()=>{};
  const ctx={location:new URL(page),__deDocument:{url:page,id:"doc",encrypted:new WeakSet()},URL,
    browser:{runtime:{sendMessage:async()=>"follow",onMessage:{addListener:ignore}}},
    document:{hidden:false,addEventListener:ignore,querySelectorAll:()=>[]},window:{addEventListener:ignore},
    MutationObserver:class {constructor(callback){records=callback;}observe(){}},
    setTimeout:()=>++requested,clearTimeout:ignore
  };
  runInNewContext(source("file-types.js")+"\n"+source("watch.js"),ctx);
  await Promise.resolve();
  function anchor(href){
    const el={nodeType:1,localName:"a",href,getAttribute:k=>k==="href"?href:null,hasAttribute:k=>k==="href",
      matches:s=>s.includes("a[href"),querySelector:()=>null,querySelectorAll:()=>[]};
    records([{type:"attributes",target:el,attributeName:"href"}]);
  }
  anchor("https://pagina.test/ajuda");
  assert.equal(requested,0,"navegação comum não provoca nova leitura");
  anchor("https://pagina.test/amostra.pdf");
  assert.equal(requested,1,"arquivo inserido no href requer leitura");
}
async function main(){
  await observeAnchors();
  await busyPage();
  frameReplaced();
  matchingFormats();
  earlyResponses();
  await releaseAfterUse();
  manifestOverridesDomHint();
  extensionlessFiles();
  for (const reverse of [false,true]) {
    lateManifestAfterImages(reverse);
    mainVideoAfterEmbeds(reverse);
    lateDocumentAtItemLimit(reverse);
  }
  await pendingMaterialsDuringRevision();
  await playbackLifetime();
  if (process.argv.includes("--bench")) benchmark();
  console.log("OK · Ciclo de observação, permissões, painel tardio, limites, prioridades e ordem inversa.");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
