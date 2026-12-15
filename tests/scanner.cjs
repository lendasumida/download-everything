// Small fixtures for externally generated markup. No site scripts are executed.
const {readFileSync} = require("node:fs");
const {runInNewContext}=require("node:vm");
const assert=require("node:assert/strict");
const scan=["file-types.js","limits.js","scan.js"].map(f=>readFileSync("firefox/"+f,"utf8")).join("\n");
const source="https://publisher.test/containers";
const photo="https://publisher.test/foto.jpg";
const small="https://encrypted-tbn0.gstatic.com/images?q=tbn:ABC&usqp=CAU";
function node(localName,attrs,props={}) {
  return {localName,id:"",getAttribute:k=>attrs[k]??null,hasAttribute:k=>k in attrs,
    closest:()=>null,querySelector:()=>null,querySelectorAll:()=>[],...props};
}
function collect(url,nodes,scripts=[],responses=[],resources=[]) {
  const document={URL:url,baseURI:url,contentType:"text/html",title:"Demo",querySelectorAll:()=>nodes,
    scripts:scripts.map(textContent=>({textContent}))};
  const window={document,getComputedStyle:()=>({backgroundImage:"none",content:"none"}),performance:{getEntriesByType:()=>resources}};
  return runInNewContext(scan,{document,window,location:new URL(url),URL,__deResponseTypes:responses},{timeout:2000});
}
module.exports={node,collect};
if (require.main===module) {
const vimeo="https://player.vimeo.com/video/76979871", fake="https://login.test/playlist.m3u8";
const embeddedPage=collect(source,[node("iframe",{src:vimeo}),node("iframe",{src:fake})],[],[],
  [vimeo,fake].map(name=>({name,initiatorType:"iframe",contentType:"text/html"})));
assert.deepEqual(Array.from(embeddedPage.streams),[vimeo]);
assert(!embeddedPage.items.some(i=>i.kind==="video"));
const anchor=node("a",{href:source});
const image=node("img",{src:small,alt:"Como escolher o container certo"},{
  clientWidth:540,naturalWidth:638,naturalHeight:480,currentSrc:small,
  closest:s=>s==="a[href]"?anchor:null});
const google=collect("https://www.google.com/search?q=Containers&udm=2",[image],
  [JSON.stringify([[small,480,638],[photo,1500,2000]]).replaceAll("=","\\u003d")]);
const urls=google.items.filter(i=>i.kind==="image");
assert.equal(urls.length,2);
assert.equal(urls[0].origin,source);
assert.equal(urls[0].family,urls[1].family);
assert.deepEqual(urls.map(i=>[i.width,i.height]).flat().join(","),"638,480,2000,1500");
const standard=collect(source,[node("img",{src:photo,srcset:"small.jpg 300w,foto.jpg 2000w",width:2000,height:1500}),
  node("track",{src:"legenda.vtt"}),node("a",{href:"a/pacote.zip"}),node("a",{href:"b/pacote.zip"}),
  node("a",{download:"anexo.pdf",href:"/get?id=20"}),node("a",{href:"/modelo.safetensors"}),
  node("iframe",{src:"https://www.youtube.com/embed/aqz-KE-bpKQ"}),node("iframe",{src:"https://player.hotmart.com/video/demo"}),
  node("a",{href:"javascript:alert(1)"}),node("script",{src:"app.js"}),node("link",{rel:"stylesheet",href:"theme.css"},{rel:"stylesheet"})],
  [],[{url:"https://cdn.test/hls",stream:true},{url:"https://cdn.test/chunk.m4s",kind:"video"},
    {url:"https://cdn.test/data",kind:"font",ext:"woff2"}]);
for(const kind of ["page","image","subtitle","script","style","archive","document","font","other"])
  assert(standard.items.some(i=>i.kind===kind),kind);
assert.equal(standard.items.filter(i=>i.kind==="image").length,2);
assert.equal(standard.items.filter(i=>i.kind==="archive").length,2);
assert.equal(standard.streams.length,2);
assert.equal(standard.hotmart,true);
const attachments=collect(source,[
  node("a",{href:"/download?i=1"},{textContent:"  Caderno de atividades.pdf  ",childElementCount:0}),
  node("a",{href:"/download?i=2","data-filename":"Audio da aula.mp3"}),
  node("a",{href:"/navegar"},{textContent:"Ver materiais",childElementCount:0})]);
assert(attachments.items.some(f=>f.kind==="document" && f.name==="Caderno de atividades.pdf"));
assert(attachments.items.some(f=>f.kind==="audio" && f.name==="Audio da aula.mp3"));
assert(!attachments.items.some(f=>f.url.endsWith("/navegar")));
const materialScript=readFileSync("firefox/materials.js","utf8");
for (const unauthorized of ["https://example.net","http://hotmart.com","https://fake-hotmart.com","https://hotmart.com.example.org","http://127.0.0.1/materiais"]) {
  const sandbox={location:new URL(unauthorized)};
  runInNewContext(materialScript,sandbox,{timeout:2000});
  assert.equal(sandbox.__deMaterials,undefined);
}
for (const host of ["hotmart.com","club.hotmart.com","hotmart.com.br"]) {
  const sandbox={location:new URL("https://"+host+"/pt-BR/club/aula"),browser:{runtime:{onMessage:{addListener(){}}}}};
  runInNewContext(materialScript,sandbox,{timeout:2000});
  assert.equal(typeof sandbox.__deMaterials.observe,"function");
}
assert(!standard.items.some(i=>i.kind==="video"||i.url.startsWith("javascript:")));
const protectedPage=collect("https://club.hotmart.com/aula",[node("video",{src:"/curso.mp4"},{mediaKeys:{}})],
  [],[{url:"https://cdn.test/curso.mp4",kind:"video"}]);
assert(protectedPage.protectedMedia&&protectedPage.hotmart);
assert(!protectedPage.items.some(i=>i.kind==="video"));
const lesson=readFileSync("firefox/lesson.js","utf8");
const isLesson=runInNewContext(lesson+"\nlessonPage",{URL});
assert(isLesson("https://hotmart.com/pt-BR/club/example/products/1/content/aula"));
assert(isLesson("https://club.hotmart.com/course/lesson"));
for(const u of ["https://evilhotmart.com/pt-BR/club/a/products/1/content/b","https://hotmart.com/pt-BR/marketplace",
  "https://other.test/a","http://127.0.0.1/materiais","https://hotmart.com.example.org/club/a/products/1/content/b"])
  assert.equal(isLesson(u),false);
const cross=collect(source,[
  node("a",{type:"application/pdf",href:"/export?id=21"}),
  node("a",{href:"/export?response-content-disposition=attachment%3B%20filename%3D%22modelo.docx%22"}),
  node("button",{"data-url":"/baixar/atividades.xlsx"}),
  node("button",{"data-url":"/settings/delete"}),
  node("div",{"data-bg":"/background.webp"}),
  node("meta",{property:"og:image",content:"/social.jpg"}),
  node("img",{"data-lazy-srcset":"/f-400.avif 400w, /f-1200.avif 1200w"}),
  node("source",{src:"/movie/clip",type:"video/mp4"},{parentElement:node("video",{})}),
  node("enclosure",{url:"/rss/audio",type:"audio/mpeg"}),
  node("link",{rel:"enclosure",href:"/podcast",type:"audio/ogg"},{rel:"enclosure"}),
  node("script",{type:"application/ld+json"},{textContent:JSON.stringify({"@graph":[
    {"@type":"DataDownload",contentUrl:"/dados",encodingFormat:"text/csv",name:"Tabela"},
    {"@type":"DigitalDocument",contentUrl:"/guia.pdf"},
    {"@type":"MediaObject",contentUrl:"javascript:alert(1)",encodingFormat:"video/mp4"}
  ]})}),
  node("iframe",{src:"https://www.dailymotion.com/embed/video/x123"}),
  node("iframe",{src:"https://fast.wistia.net/embed/iframe/qwerty"}),
  node("iframe",{src:"https://evilwistia.net/embed/iframe/qwerty"}),
  node("iframe",{src:"https://w.soundcloud.com/player/?url=soundcloud"}),
  node("iframe",{src:"https://other.test/account"})
]);
for(const [path,kind,ext] of [
  ["/export?id=21","document","pdf"],["/export?response-","document","docx"],["/baixar/","document","xlsx"],
  ["/background.webp","image","webp"],["/f-1200","image","avif"],["/movie/clip","video","mp4"],
  ["/rss/audio","audio","mp3"],["/podcast","audio","ogg"],["/dados","document","csv"],["/guia.pdf","document","pdf"]
]) assert(cross.items.some(f=>f.url.includes(path)&&f.kind===kind&&f.ext===ext),path);
assert.equal(cross.streams.length,3);
assert(cross.streams.every(h=>!h.includes("evil") && !h.includes("other.test")));
assert(!cross.items.some(i=>i.url.includes("settings/delete") || i.url.startsWith("javascript:")));
function playerSemArquivo(){
  const page="https://club.hotmart.com/aula";
  const embedded=collect(page,[node("iframe",{src:"https://player.hotmart.com/video/demo"})]);
  assert.equal(embedded.players?.length,1,"player da aula presente mesmo sem arquivo");
  assert.equal(embedded.players[0].access,"partial");
  assert.equal(embedded.items.filter(i=>i.kind==="video").length,0);
  assert.equal(collect(page,[node("iframe",{src:"https://other.test/account"})]).players.length,0);
  const temp=collect(page,[node("video",{},{
    currentSrc:"blob:https://player.test/a",paused:false,readyState:4,videoWidth:1280,videoHeight:720
  })]);
  assert.equal(temp.players[0].playing,true);
  assert.equal(temp.players[0].temporary,true);
  assert.equal(temp.players[0].protection,"none");
  assert.equal(temp.protectedMedia,false);
  assert.equal(temp.items.some(i=>i.kind==="video"),false);
  const direct=collect(page,[node("video",{src:"/video.mp4"})]);
  assert.equal(direct.items.find(i=>i.kind==="video").playerId,direct.players[0].id);
  assert.equal(protectedPage.players[0].protection,"indicated");
}
playerSemArquivo();
function accessRefusalIsLocal() {
  const a="https://cdn.test/a.mp4", b="https://cdn.test/b.mp4";
  const players=[node("video",{src:a}),node("video",{src:b})];
  const denied=collect(source,players,[],[{url:a,status:403},{url:"https://cdn.test/ad.jpg",status:401}]);
  assert.equal(denied.players[0].access,"denied");
  assert.equal(denied.players[1].access,"full");
  assert(!denied.protectedMedia);
  assert.deepEqual(Array.from(denied.items.filter(f=>f.kind==="video"),f=>f.url),[b]);
  const mixed=collect(source,[node("video",{src:a},{mediaKeys:{}}),node("video",{src:b})],[],
    [{url:a,kind:"video"},{url:b,kind:"video"},{url:"https://cdn.test/ambiguous.m3u8",stream:true}]);
  assert.deepEqual(Array.from(mixed.items.filter(f=>f.kind==="video"),f=>f.url),[b]);
  assert.equal(mixed.streams.length,0);
  const blob=collect(source,[node("video",{},{currentSrc:"blob:https://cdn.test/123",readyState:3,paused:false})],[],
    [{url:"https://cdn.test/master",stream:true}]);
  assert(blob.players[0].sources.includes("https://cdn.test/master"));
}
accessRefusalIsLocal();
console.log("OK · Imagens, anexos, tipos MIME, feeds, metadados, players, ações de aula e mídia protegida.");
}
