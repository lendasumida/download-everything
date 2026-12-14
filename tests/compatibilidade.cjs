// Static, disposable WebExtension fixtures. No user profile, cookies or network.
const {readFileSync}=require("node:fs");
const {runInNewContext}=require("node:vm");
const assert=require("node:assert/strict");
const source=file=>readFileSync("firefox/"+file,"utf8");
async function playbackLifetime(){
  const removed=[],messages=[],timers=[];
  const tab={id:1,url:"https://aula.test/1",active:true};
  const sandbox={URL,crypto:require("node:crypto").webcrypto,connected:true,following:false,sourceTab:tab.id,
    currentScan:{scanId:"a",url:tab.url,players:[{access:"partial",sources:["https://player.test/embed/1"]}],documentKey:"d"},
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
  timers.find(t=>t.ms===20000).cb();
  assert.equal(messages.at(-1).state,"finished");
  assert.equal(sandbox.watched,-1);
  assert.equal(removed.length,0,"preserva acesso já concedido pelo usuário");
}
async function main(){
  await playbackLifetime();
  console.log("OK · Ciclo de observação e permissões.");
}
main().catch(e=>{console.error(e);process.exitCode=1;});
