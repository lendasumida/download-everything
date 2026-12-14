# Reprodução local do diagnóstico da versão 0.4.0

[Conclusões e limites da medição](diagnostico-0.4.0.md) · [Plano técnico](../superpowers/plans/2026-12-14-compatibilidade.md)

Este registro preserva as condições em que as falhas apareceram. Rode o bloco em PowerShell na raiz do projeto, com Node.js. Ele usa as funções de simulação já presentes em [tests/scanner.cjs](../../tests/scanner.cjs), o [observador da extensão](../../firefox/background.js#L42) e o [leitor de conteúdo](../../firefox/scan.js#L142) da 0.4.0. Não abre o navegador, não salva arquivos e não faz requisições. Os endereços representam entradas fictícias.

As verificações abaixo caracterizam a **versão anterior às correções**, inclusive suas falhas. Uma delas deve falhar quando o respectivo defeito for corrigido. A suíte futura precisa testar o resultado desejado descrito no plano. O exemplo depende da organização do código da 0.4.0 e deve ser executado com essa versão.

```powershell
@'
const fs = require("node:fs");
const vm = require("node:vm");
const assert = require("node:assert/strict");
const read = p => fs.readFileSync(p, "utf8");
const harness = read("tests/scanner.cjs").split("const anchor=node(")[0];
const {node,collect} = vm.runInNewContext(harness + "\n;({node,collect})", {require,URL});
const stub = new Proxy({}, {get: () => ({addListener(){}})});
const browser = new Proxy({}, {get: () => stub});
const ext = vm.runInNewContext(read("firefox/background.js") +
  "\n;connected=true;following=true;watched=11;({collect,observe,responses,trackTab})",
  {browser,URL,setTimeout:()=>1,clearTimeout:()=>{}});
const lesson = "https://club.hotmart.com/teste";
const base = "https://cdn.test/";
const frame = "https://player.hotmart.com/video/demo";
const stream = base + "master";
const blob = node("video",{src:"blob:https://player.hotmart.com/fake"});
const video = node("video",{src:stream});
const mime = "application/vnd.openxmlformats-officedocument.";
const docx = mime + "wordprocessingml.document";
const xlsx = mime + "spreadsheetml.sheet";
function response(id,type,disposition) {
  const responseHeaders = [{name:"Content-Type",value:type}];
  if (disposition) responseHeaders.push({name:"Content-Disposition",value:disposition});
  return {tabId:11,frameId:4,documentId:"doc-a",type:"xmlhttprequest",method:"GET",
    statusCode:200,url:base+id,responseHeaders};
}
function scan(nodes,events=[]) {
  ext.trackTab(11);
  for (const r of events) ext.observe(r);
  return collect(lesson,nodes,[],[...ext.responses.values()]);
}
const files = (r,k) => r.items.filter(t=>t.kind===k).length;
const hls = response("master","application/vnd.apple.mpegurl");
const dash = response("master","application/dash+xml");
const images = Array.from({length:900},(_,i)=>response("foto"+i,"image/webp"));
const embeds = Array.from({length:20},(_,i)=>node("iframe",{
  src:"https://www.youtube.com/embed/NvxI0Exo"+String(i).padStart(3,"0")}));
const outer = scan([node("iframe",{src:frame}),node("a",{href:"/guia.pdf"})]);
assert.deepEqual([outer.hotmart,outer.streams.length,files(outer,"video")],[true,0,0]);
const temp = scan([blob]);
assert.deepEqual([temp.blocked,temp.protectedMedia,files(temp,"video")],[1,false,0]);
assert.equal(files(scan([node("video",{src:base+"aula.mp4"})]),"video"),1);
const late = scan([blob],[...images,hls]);
assert.deepEqual([late.streams.length,late.limited],[0,false]);
assert.equal(scan([blob],[hls,...images]).streams.includes(stream),true);
const crowded = scan(embeds,[hls]);
assert.deepEqual([crowded.streams.length,crowded.streams.includes(stream),crowded.limited],[20,false,false]);
for(const m of [hls,dash]){
  assert.equal(scan([],[m]).streams.includes(stream),true);
  const conflict=scan([video],[m]);
  assert.deepEqual([conflict.streams.length,files(conflict,"video")],[0,1]);
}
assert.equal(files(scan([],[response("doc","application/pdf")]),"document"),1);
for(const type of [docx,xlsx])
  assert.equal(files(scan([],[response("doc",type)]),"document"),0);
assert.equal(files(scan([],[response("doc","application/octet-stream",
  'attachment; filename="Guia.docx"')]),"document"),1);
const mixed = ext.collect([
  {frameId:0,result:outer},
  {frameId:4,result:collect(frame,[node("video",{},{mediaKeys:{}})])},
  {frameId:7,result:collect("https://aula.test/",[node("video",{src:base+"v.m3u8"})])}
]);
assert.deepEqual([mixed.protectedMedia,mixed.streams.length,files(mixed,"document")],[true,1,1]);
console.log("OK - comportamento da versao 0.4.0 reproduzido");
'@ | node -
```

**Resultado registrado em 14/12/2026** — `OK - comportamento da versao 0.4.0 reproduzido`.

Os temporizadores e as APIs do navegador são simulados. O teste não mede o tempo de abertura, não consulta serviços externos e não determina se uma aula real tem proteção. No último cenário, o código JavaScript ainda devolve uma lista HLS e um PDF com o sinal global de proteção. A interrupção posterior da resolução foi verificada pela condição em [src/video.rs](../../src/video.rs#L178).

Também passaram `node tests/scanner.cjs`, os 17 testes de `cargo test --locked --offline` e a conferência de instalação `python tests/installed.py`. O comando `& '.\outputs\0.4.0\video\yt-dlp.exe' --ignore-config --no-plugin-dirs --no-remote-components --list-extractors` não apresentou entrada com “Hotmart”. As linhas do comando correspondem a extratores, não a uma contagem de sites compatíveis.
