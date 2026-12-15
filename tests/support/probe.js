async function runProbe(url,phase) {
  const signal=(action,name="")=>window.ipc.postMessage(JSON.stringify({cmd:"probe",action,name}));
  const log=msg=>signal("log",msg);
  const delay=ms=>new Promise(r=>setTimeout(r,ms));
  const check=async (title,test,ms=12500)=>{
    const deadline=Date.now()+ms;
    while(!test()){
      if(Date.now()>deadline) throw new Error(title);
      await delay(80);
    }
    log("OK  "+title);
  };
  const shot=async name=>{await delay(450);signal("shot",name);await delay(260);};
  const click=selector=>{
    const control=document.querySelector(selector);
    if(!control) throw new Error("Controle ausente "+selector);
    control.click();
  };
  const input=s=>{$("url").value=s;click("#analyze");};
  try {
    log("INÍCIO "+phase);
    if(phase==="wake"){
      await check("O Firefox abriu o app fechado ao iniciar outro download",()=>jobs.some(j=>j.name.startsWith("automatico")&&j.state==="done"),20000);
      log("AUTO_OK");
    } else if(phase==="cold"){
      await check("Atalho abriu a galeria com materiais pendentes",()=>results?.browser && results.lessonPanel?.state==="searching" &&
        !$("gallery").hidden && results.items.some(f=>f.name==="roteiro.pdf"),8500);
      log("COLD_FIRST");
      await check("A chegada dos anexos completou a galeria",()=>results?.lessonPanel?.state==="opened" &&
        results.items.filter(f=>f.material).length===3,6200);
      log("COLD_OK");
    } else if (phase==="design") {
      const rect=s=>document.querySelector(s).getBoundingClientRect();
      const near=(x,y)=>Math.abs(x-y)<.1;
      const keyboard=(key,ctrlKey=false)=>document.dispatchEvent(new KeyboardEvent("keydown",{key,ctrlKey,bubbles:true,cancelable:true}));
      const original={tone,less};
      try {
        setTheme("light");
        await shot("22-inicio-claro");
        click("#preferences");
        await check("Preferências com Sal e Bruma em 42%",()=>$("settings").open &&
          /Sal · 42%/.test($("settings").textContent)&&/Bruma · 42%/.test($("settings").textContent),600);
        await shot("23-preferencias");
        $("settings").close();
        input(url+"/pagina");
        await check("Leitura real da página de teste",()=>results?.items.some(f=>f.name==="serra.svg")&&!busy,18000);
        const scan=results;
        const docs=["Guia de navegação.pdf","Carta náutica.pdf","Diálogo em alto-mar.mp3"].map((name,i)=>({
          name,kind:i<2?"document":"audio",ext:i<2?"pdf":"mp3",material:true,
          url:url+"/teste-"+i,sizeLabel:["885 KB","177 KB","619 KB"][i]
        }));
        const example={...scan,selectionId:"study",searching:false,videoMessage:"",title:"Mar aberto",
          url:"https://atlas.example/oficina",items:[...docs,...scan.items.filter(f=>f.kind==="image"&&!f.banner)],canExpand:true};
        setResults(example);
        $("scope").value="material";$("scope").onchange();
        const nav=$("navLine");
        const verifyWave=async(label)=>{
          await check("Indicador ancorado em "+label,()=>nav.water.visible&&
            Math.abs(nav.water.c-nav.water.center)<.1&&Math.abs(nav.water.v)<1,2500);
          if (nav.water.props.still) return;
          const {c,span,w}=nav.water;
          const ctx=nav.getContext("2d"),d=nav.width/w;
          const y=Math.floor(nav.height/2);
          const alpha=x=>ctx.getImageData(Math.round(d*x),y,1,1).data[3];
          const empty=[c-span/8,c+span/8].map(alpha);
          const outside=[c-span,c+span].map(alpha);
          if (!empty.every(n=>n===0) || !outside.every(n=>n>0)) throw Error("Recorte cinza "+label+" "+JSON.stringify({empty,outside}));
          log("OK  "+label+" sem traço cinza atrás da onda, dois lados preservados");
        };
        const rows=()=>Array.from(document.querySelectorAll("#results .groupHead,#results .card"),e=>e.getBoundingClientRect().top);
        const selectOne="[data-group=material] .select input";
        for (const [win,screen,appearance] of [["normal","24","light"],["minimum","25","dark"],["large","26","light"]]) {
          setTheme(appearance);signal(win);
          await delay(620);
          await verifyWave("Explorar");
          const before=rows(),top=rect("#fileOpen").top;
          const same=()=>JSON.stringify(rows())===JSON.stringify(before);
          const fit=()=>{const a=rect("#pickedCount"),b=rect("#save");return a.right<b.left && b.left-a.right<24 &&
            near(a.y+a.height/2,b.y+b.height/2) && b.right<=innerWidth && rect("#unselect").left>rect("#expandPage").right};
          click(selectOne);
          await check(win+" contador no lado direito sem mover os arquivos",()=>chosen.size===1&&fit()&&same()&&
            $("pickedCount").textContent==="1 selecionado",700);
          await shot(screen+"-selecao-"+appearance);
          click("#all");
          await check(win+" seleção total sem deslocamento",()=>chosen.size===3&&fit()&&same(),700);
          click("#unselect");
          await check(win+" desmarcar mantém a posição",()=>!chosen.size&&same(),700);
          keyboard("f",true);
          await delay(210);
          await check(win+" busca à esquerda da lupa",()=>document.activeElement===$("filter")&&
            rect("#fileSearch").right<=rect("#fileOpen").left&&near(rect("#fileOpen").top,top)&&same(),600);
          if (win==="minimum") await shot("27-busca-compacta");
          $("filter").value="dialogo";$("filter").oninput();
          await check("Pesquisa sem acentos",()=>shown.length===1&&results.items[shown[0]].ext==="mp3",600);
          keyboard("Escape");
          await check("Esc restaura a lista filtrada",()=>same()&&$("scope").value==="material"&&document.activeElement===$("fileOpen"),600);
          click("#filtersButton");
          await check("Filtros sem corte",()=>rect("#filters").bottom<=innerHeight&&rect("#filters").left>=0,700);
          if(win==="minimum") await shot("28-filtros");
          keyboard("Escape");
        }
        signal("normal");await delay(500);
        click("#fileChip");
        click("[data-kind=image]");
        setTheme("dark");
        await check("Prévia lateral aberta na galeria",()=>sideIndex!==undefined&&!$("inspector").inert,700);
        await shot("29-galeria-escura");
        const sample=results.items[sideIndex];
        const items=Array.from({length:16},(_,i)=>({...sample,name:"Imagem da galeria em alta resolução com um nome longo - "+i+".svg",
          family:"example-large",origin:url+"/origem",width:2000-90*i,height:1500-67*i,url:sample.url+"?v="+i}));
        setResults({...example,title:"Página de teste com diversos tamanhos de imagem disponíveis",items});
        signal("minimum");
        await delay(650);
        await check("Dezesseis versões e ação de baixar à vista na janela mínima",()=>!$("inspector").inert&&
          rect("#sideDownload").bottom<=innerHeight&&$("versionsList").scrollHeight>$("versionsList").clientHeight,900);
        click(".card .select input");
        click("#versionsList input[value='12']");
        await check("Tamanho escolhido acompanha a seleção e a prévia",()=>chosen.has(12)&&sideIndex===12&&shown[0]===12,1200);
        await shot("32-tamanhos-minimo");
        click("#unselect");
        signal("normal");await delay(450);
        const oldTab=$("navLine").water;
        for (const c of document.querySelectorAll(".water")) for(let i=0;i<100;i++){
          const r=c.getBoundingClientRect();
          c.parentElement.dispatchEvent(new PointerEvent("pointermove",{bubbles:true,clientX:r.x+r.width*i/100,clientY:r.y+r.height/2,pointerType:"mouse"}));
        }
        await check("Mover o mouse não cria ondas",()=>![...document.querySelectorAll(".water")].some(c=>c.water?.impulse),200);
        click("nav [data-page=downloads]");await delay(500);
        await verifyWave("Downloads");
        keyboard("f",true);
        await check("Busca independente em Downloads",()=>document.activeElement===$("findJob"),500);
        keyboard("Escape");
        click("nav [data-page=explore]");
        if (!$("reduce").checked) click("#reduce");
        click("#fileOpen");
        await check("Movimento reduzido sem transição",()=>document.body.classList.contains("still")&&
          $("fileSearch").getAnimations().length===0&&getComputedStyle($("fileSearch")).opacity==="1",700);
        click("#fileClose");
        await check("Sem espera de movimento na navegação",()=>oldTab.props.still&&oldTab.c===oldTab.center,500);
        log("DESIGN_OK");
      } finally {
        less=original.less;
        remember("reduce",less?"1":"0");
        setTheme(original.tone);
      }
    } else if(phase==="notices"){
      input(url+"/aviso");
      await check("Página com player e anexo",()=>results?.url.endsWith("/aviso")&&!busy,25000);
      const notice=()=>$("mediaStatus").textContent;
      await check("O quadro do player atravessa a ponte Rust",()=>results.players?.[0]?.access==="partial",800);
      click("#diagnosticButton");
      await check("Diagnóstico sem URLs, títulos, conta ou nomes",()=>$("diagnostic").open &&
        /1 player/.test($("diagnosticReport").textContent) && !/(https?|hotmart|Exercícios|Filme|private|\.pdf)/i.test($("diagnosticReport").textContent),750);
      $("diagnostic").close();
      const observed=results.players;
      const lesson={...results,players:[],url:"https://club.hotmart.com/aula",browser:true};
      await check("Link manual explicado sem afirmar DRM",()=>/link manual/i.test(notice())&&!/DRM/.test(notice()),600);
      const configureBrowser=following=>configure({...settings,connected:true,following,firefoxVersion:settings.version});
      configureBrowser(true);
      setResults({...lesson,automatic:true});
      await check("Acompanhamento ativo sem recomendação de ativar novamente",
        ()=>!notice().includes("Ative Acompanhar") && /Hotmart/.test(notice()) && /acompanhando/i.test(notice()),600);
      await check("Sem confirmação indevida de DRM",()=>!/(protegida|DRM)/i.test(notice()),600);
      setResults({...lesson,lessonPanel:{state:"missing",expected:0}});
      await check("Seção ausente com nova tentativa no app",()=>!$("lessonStatus")?.hidden &&
        /não encontrei/i.test($("lessonStatus")?.textContent||"") && !$("retryLesson").disabled,650);
      setResults({...lesson,lessonPanel:{state:"unchanged",expected:3}});
      await check("Aba identificada que não abriu distingue a espera",()=>/não abriu/.test($("lessonStatus").textContent),650);
      setResults({...lesson,lessonPanel:{state:"waiting",expected:3}});
      await check("Lista atrasada indica a quantidade esperada",()=>/3 arquivos/.test($("lessonStatus").textContent),650);
      await shot("20-aguardando-anexos");
      setResults({...lesson,lessonPanel:{state:"preserved",expected:0}});
      await check("Voltar para Descrição não gera erro",()=>$("lessonStatus").hidden,650);
      configureBrowser(false);
      await check("Acompanhamento desligado atualiza o aviso imediatamente",()=>notice().includes("Acompanhar aba"),600);
      configure({...settings,connected:false});
      await check("Aviso de Firefox desconectado",()=>/desconectado/.test(notice()),600);
      configure({...settings,connected:true,firefoxVersion:""});
      await check("Extensão antiga identificada",()=>/carregue a extensão/.test(notice()),600);
      configure({...settings,connected:true,firefoxVersion:"0.2.1"});
      await check("Diferença de versões com orientação para recarregar",()=>$("connection").textContent==="Atualizar extensão" &&
        /Recarregar/.test($("helpStatus").textContent) && !$("lamp").classList.contains("ok"),700);
      click("#integration");
      await check("Instruções de atualização acessíveis",()=>$("help").open && /0\.2\.1/.test($("helpStatus").textContent) &&
        $("helpStatus").textContent.includes(settings.version),650);
      await shot("19-extensao");
      $("help").close();
      const defaultZip = settings.extensionPath;
      configure({...settings,extensionPath:"Download-Everything-"+settings.version+".zip"});
      await check("Conector bloqueado indica o caminho alternativo",()=>$("zipPath").textContent===settings.extensionPath &&
        /ZIP antigo/.test($("helpStatus").textContent) && !/Recarregar/.test($("helpStatus").textContent),650);
      configure({...settings,extensionPath:defaultZip});
      configureBrowser(true);
      await check("Conexão normal após recarregar",()=>$("connection").textContent==="Firefox conectado" && $("lamp").classList.contains("ok"),650);
      await check("Mudança de estado sem novo inventário",()=>/acompanhando/i.test(notice()),600);
      setResults({...lesson,protectedMedia:true});
      await check("Proteção indicada sem criar um download de vídeo",()=>/DRM/.test(notice())&&$("count-video").textContent==="0",600);
      await check("Busca pública oculta em aula protegida",()=>$("expandPage")?.hidden,650);
      click("[data-kind=video]");
      await check("Proteção visível no filtro de vídeos",()=>!$("emptyFilter").hidden && /protegid/i.test($("emptyFilter").textContent)&&$("save").disabled,600);
      await shot("12-hotmart");
      click("#hotmartHelp");
      await check("Opções oficiais para alunos e para produtores",()=>$("hotmartOptions").open && /aluno/i.test($("hotmartOptions").textContent) && /editor/i.test($("hotmartOptions").textContent),600);
      await shot("13-hotmart-opcoes");
      $("hotmartOptions").close();
      click("[data-kind=document]");
      await check("Material de apoio continua acessível",()=>shown.length===1 && results.items[shown[0]].name==="roteiro.pdf",600);
      setResults({...lesson,items:[...lesson.items,{kind:"video",name:"video.mp4",url:url+"/viagem.mp4",ext:"mp4"}]});
      await check("Vídeo direto não recebe aviso de indisponibilidade",()=>$("mediaStatus").hidden && $("count-video").textContent==="1",600);
      const docs=["Exercícios.pdf","Diálogo.pdf","Diálogo.mp3"].map((name,i)=>({
        name,kind:i===2?"audio":"document",material:true,url:url+"/material-"+i,ext:i===2?"mp3":"pdf"
      }));
      setResults({...lesson,players:observed,items:[...docs]});
      await check("Vídeo detectado não vira download",()=>$("count-video").textContent==="1" &&
        $("summary").textContent.includes("1 vídeo detectado · 3 arquivos disponíveis") &&
        document.querySelector("[data-group=video] .playerRow") && shown.length===3,900);
      click("#all");
      await check("Selecionar todos só marca os três anexos",()=>chosen.size===3,700);
      click("[data-kind=video]");
      await check("Filtro de vídeos exibe o estado sem caixa de download",()=>!$("results").hidden &&
        $("emptyFilter").hidden && $("all").disabled && /parcial/i.test($("results").textContent),800);
      await shot("33-player");
      addFormats({selectionId:results.selectionId,searching:false,items:[{name:"Aula",kind:"video",playerId:observed[0].id,
        url:url+"/viagem.mp4",format:"hd",quality:"720p",ext:"mp4"}]});
      await check("Resolução substitui a linha sem duplicata",()=>!document.querySelector(".playerRow") &&
        $("count-video").textContent==="1" && shown.length===1 && chosen.size===3,800);
      const mixed=[{...observed[0],id:"private",protection:"indicated"},{...observed[0],id:"access",access:"denied"},
        {...observed[0],id:"late",access:"full",outcome:"timedOut"},{...observed[0],id:"ready",access:"full"}];
      setResults({...lesson,players:mixed,protectedMedia:true,items:[...docs,
        {name:"Filme",kind:"video",playerId:"ready",url:url+"/video.mp4",format:"hd",ext:"mp4"}]});
      const states=()=>$("results").textContent;
      await check("Causas independentes sem bloquear filme ou anexos",()=>chosen.size===0 && shown.length===4 &&
        /proteção/.test(states()) && /acesso recusado/i.test(states()) && /tempo/i.test(states()),800);
      setResults({...lesson,hotmart:false,players:observed,items:[...docs]});
      click("[data-group=video] .playerRow button");
      await check("Diagnóstico do player escolhido sem identificador",()=>$("diagnostic").open &&
        $("diagnosticTitle").textContent==="Diagnóstico do vídeo" && /Acesso parcial/.test($("diagnosticReport").textContent) &&
        !$("diagnosticReport").textContent.includes("https:"),1000);
      $("diagnostic").close();
      const fixture=name=>new Promise(resolve=>{
        const finish=({data})=>{
          if(data.type!=="fixtureDone"||data.name!==name)return;
          bridge.removeEventListener("message",finish);
          resolve();
        };
        bridge.addEventListener("message",finish);
        signal("fixture",name);
      });
      const failures=[];
      function verify(ok,name){log((ok?"OK  ":"ERRO  ")+name);if(!ok) failures.push(name);}
      await fixture("first");
      click("[data-group=material] .select input");
      await fixture("reorder");
      verify(chosen.size===1 && chosen.has(1),"Botões homônimos seguem a ação original");
      await fixture("new-button");
      verify(!chosen.size,"Um botão substituído não herda a seleção");
      await fixture("first");
      click("[data-group=material] .select input");
      await fixture("reload");
      verify(!chosen.size,"Recarregar o mesmo endereço descarta a seleção");
      for (const denied of ["signal","denied"]) {
        await fixture("first");
        await fixture("ready");
        click("#all");
        verify(chosen.size===4 && families.some(f=>f.indexes.length===2),"Uma seleção para MP4 e HLS do mesmo vídeo");
        const old=results.selectionId;
        await fixture(denied);
        verify(old!==results.selectionId && !results.items.some(f=>f.playerId==="one") &&
          results.items.some(f=>f.playerId==="two") && chosen.size===3 && !results.canExpand &&
          document.querySelector(".playerRow"),"Retração de opções e preservação dos irmãos após "+denied);
        await fixture("ready");
        verify(results.items.length===3 && !results.items.some(f=>f.playerId==="one"),"Resposta atrasada ignorada após "+denied);
        await fixture("reorder");
        verify(results.items.length===3,"Um novo inventário do mesmo documento mantém a restrição");
      }
      await fixture("disconnect");
      verify(results.expired && $("save").disabled,"Desconectar invalida também os formatos locais do Firefox");
      if(failures.length)throw new Error(failures.join(", "));
      log("NOTICES_OK");
    } else if (phase==="site_search"){
      const before=jobs.length, extra=()=>results.items.filter(f=>f.expanded);
      const fields=()=>Array.from($("sitePages").querySelectorAll("input"));
      input(url+"/site");
      await check("Acervo analisado",()=>results?.items.some(f=>f.name==="inicio.pdf")&&!busy);
      click("[data-group=document] .select input");
      click("#expandPage");
      await check("Prévia apenas com páginas elegíveis",()=>$("siteSearch")?.open &&
        fields().map(f=>f.value.split("/").pop()).join()==="one,two,escape,slow" && $("startSite").disabled,1800);
      fields().slice(0,3).forEach(f=>f.click());
      $("siteKind").value="document";
      $("siteMin").value="1";
      await shot("37-previa");
      log("SITE_CHOSEN");
      click("#startSite");
      await check("Busca finalizada com indicação de redirecionamento",()=>
        $("expandPage").getAttribute("aria-busy")==="false" && $("siteReport").textContent.includes("redirecionamento"),9000);
      await check("Quatro documentos únicos, origem, tamanho e parâmetros de CDN distintos",()=>
        extra().length===4 && extra().every(f=>f.kind==="document" && f.foundOn.includes("/site/")) &&
        new Set(extra().filter(f=>f.url.includes("cdn.example.org")).map(f=>f.url)).size===2 &&
        extra().some(f=>f.name==="colecao.pdf" && f.sizeLabel==="Tamanho desconhecido") &&
        extra().some(f=>f.name==="ficha.pdf" && f.sizeLabel.includes("4 KB")) && chosen.size===1,1500);
      await shot("38-encontrados");
      click("#expandPage");
      fields().at(-1).click();
      click("#startSite");
      await check("Cancelamento disponível",()=>$("expandPage").getAttribute("aria-busy")==="true",1300);
      await delay(300);
      click("#expandPage");
      await delay(2000);
      await check("Cancelar mantém os arquivos, seleção e fila",()=>extra().length===4 && chosen.size===1 &&
        $("siteReport").textContent.includes("cancelada") && jobs.length===before,1000);
      log("SITE_SEARCH_OK");
    } else if (phase==="gallery"){
      input("https://www.flickr.com/photos/nasacommons/9460188482");
      await check("Página pública do Flickr",()=>results?.url.includes("flickr.com")&&!busy,30000);
      await check("Consulta adicional disponível em página pública",()=>!$("expandPage").hidden);
      click("#expandPage");
      if ($("siteSearch")?.open) click("#currentPage");
      await check("Busca adicional em andamento",()=>$("expandPage").getAttribute("aria-busy")==="true",2000);
      click("#expandPage");
      await check("Busca adicional cancelada",()=>$("expandPage").getAttribute("aria-busy")==="false",5500);
      click("#expandPage");
      if ($("siteSearch")?.open) click("#currentPage");
      await check("Foto da galeria pública localizada",()=>results.items.some(f=>f.expanded && f.kind==="image" &&
        f.url.includes("staticflickr.com") && f.url.includes("9460188482")),48000);
      await check("Busca ampliada concluída e sem cópias por URL",()=>$("expandPage").getAttribute("aria-busy")==="false" &&
        new Set(results.items.filter(i=>!i.format).map(i=>i.url)).size===results.items.filter(i=>!i.format).length,20000);
      await check("Filtro dedicado para a descoberta adicional",()=>$("scope").value==="expanded" &&
        shown.some(i=>results.items[i].expanded),1600);
      const file=results.items[shown[0]];
      const img=document.querySelector(".card .photo img");
      await check("Dimensões exibidas conferem com a imagem recebida",()=>img?.naturalWidth>=1000 && file.width===img.naturalWidth &&
        file.height===img.naturalHeight && document.querySelector(".card .caption").textContent.includes(dimensions(file)),15000);
      log("PHOTO_SIZE "+file.width+"x"+file.height);
      await shot("16-galeria-publica");
      click(".cardFoot button");
      await check("Download da nova foto na fila do Windows",()=>jobs.some(j=>j.state==="done"&&j.name.includes("9460188482")&&j.source==="windows"),42000);
      log("GALLERY_OK");
    } else if(phase==="vimeo"){
      const initial=jobs.length;
      input(url+"/vimeo");
      await check("Player incorporado da demonstração do Vimeo",()=>results?.url.endsWith("/vimeo") &&
        (results.players?.length || results.items.some(f=>f.source==="Vimeo")),26000);
      await check("Consulta de formatos encerrada",()=>!results.searching,90000);
      const video=results.items.filter(f=>f.source==="Vimeo" && f.kind==="video" && f.format);
      log("Vimeo · "+video.length+" opções · "+results.players.map(p=>p.outcome).join(","));
      await check("Qualidades do Vimeo sem enfileirar download",()=>video.length>0 && initial===jobs.length,1200);
      log("VIMEO_OK");
    } else if(phase==="media"){
      bridge.addEventListener("message",({data})=>{if(data.type==="error") log("ERRO "+data.message);});
      input(url+"/lista.m3u8");
      await check("HLS identificado pelo player",()=>results?.items.some(f=>f.kind==="video" && f.format && f.source==="HLS"),45000);
      click("[data-group=video] .cardFoot button");
      await check("HLS completo",()=>jobs.some(j=>j.state==="done"&&j.name.includes("lista")),45000);
      click("nav [data-page=explore]");
      input(url+"/manifest.mpd");
      await check("DASH com faixas separadas",()=>results?.items.some(f=>f.kind==="video" && f.format.includes("+") && f.source==="DASH"),45000);
      click("[data-group=video] .cardFoot button");
      await check("DASH completo",()=>jobs.some(j=>j.state==="done"&&j.name.includes("manifest")),45000);
      click("nav [data-page=explore]");
      input("https://containerdesign.com.br/como-escolher-o-container-certo/");
      await check("Página do contêiner",()=>results?.url.includes("containerdesign.com.br")&&!busy,30000);
      const container=families.find(g=>g.indexes.some(i=>results.items[i].name==="alconet-1-4.jpg"));
      if(container) log(JSON.stringify(container.indexes.map(i=>[results.items[i].name,dimensions(results.items[i])])));
      await check("Original 2000 × 1500 e variantes do contêiner",()=>container?.indexes.length>=10 && results.items[activeIndex(container)].width===2000 && results.items[activeIndex(container)].height===1500,2000);
      click("[data-kind=image]");
      await delay(1400);
      await shot("08-tamanhos");
      const hero=document.querySelector('.card[data-index="'+activeIndex(container)+'"] .photo');
      hero.click();
      if (!$("viewer").open) click("#sidePhoto");
      await check("Prévia da foto original",()=>+$("preview").querySelector("img")?.naturalWidth===2000,17000);
      await shot("09-original");
      $("viewer").close();
      click("nav [data-page=explore]");
      input(url+"/copia");
      await check("Resultado com apenas uma miniatura",()=>results?.url.endsWith("/copia")&&!busy,30000);
      click(".lookup");
      await check("Comparação com a foto publicada na origem",()=>$("viewer").open,47000);
      log("Resultado da comparação "+$("details").textContent);
      await check("Cópia reconhecida e agrupada com as dez versões",()=>byIndex.get(previewIndex).indexes.length===11 && results.items[previewIndex].width===2000,1500);
      await shot("09-comparacao");
      $("viewer").close();
      input("https://www.youtube.com/watch?v=aqz-KE-bpKQ");
      await check("YouTube com vídeo e áudio",()=>results?.url.includes("youtube.com") && results.items.some(f=>f.format && f.kind==="video") && results.items.some(f=>f.format && f.kind==="audio"),75000);
      const yt=families.find(g=>g.section==="video" && results.items[g.indexes[0]].source==="YouTube");
      log("Qualidades "+yt.indexes.map(i=>results.items[i].quality+" "+results.items[i].ext).join(", "));
      await check("Maior qualidade primeiro",()=>results.items[activeIndex(yt)].height>=1080);
      await check("Vídeos sem arquivos exclusivos de áudio",()=>!yt.indexes.some(i=>results.items[i].ext==="m4a"));
      await delay(800);
      await shot("10-youtube");
      const low=yt.indexes.find(i=>results.items[i].quality==="144p" && results.items[i].ext==="mp4");
      const quality=document.querySelector('.card[data-index="'+activeIndex(yt)+'"] select');
      quality.value=low; quality.onchange();
      document.querySelector('.card[data-index="'+low+'"] .cardFoot button').click();
      await check("Vídeo público baixado na qualidade escolhida",()=>jobs.some(j=>j.state==="done"&&j.name.includes("144p")&&j.name.endsWith(".mp4")),115000);
      await shot("11-videos");
      log("MEDIA_OK");
    } else if(phase==="actions"){
      bridge.addEventListener("message",({data})=>{if(data.type==="error") log("ERRO "+data.message);});
      await check("Canal nativo com o Firefox",()=>settings.connected,32000);
      await check("Página com exportação disponível",()=>results?.browser && results.url.endsWith("/actions"),18000);
      await check("Apenas a exportação explícita gera uma ação oficial",()=>results.actions?.length===1 &&
        document.querySelectorAll(".siteAction button").length===1 && !results.items.some(f=>f.url.endsWith("/gerar")),1000);
      const initial=results.selectionId;
      click(".siteAction button");
      log("REVELAR");
      await check("Uma transferência gerada no site",()=>jobs.filter(j=>j.name==="exportacao.csv"&&j.state==="done").length===1,19000);
      log("MENU_LINK");
      await check("Escopo de link único",()=>results.selectionId!==initial && results.context==="link" &&
        results.items.length===1 && results.items[0].name==="somente.pdf" && !results.canExpand,18000);
      log("MENU_SELECAO");
      await check("Só links que cruzam a seleção",()=>results.context==="selection" && results.items.length===2 &&
        results.items.map(f=>f.name).sort().join("|")==="a.zip|b.mp3" && !results.actions.length,18000);
      log("FECHAR_CONTEXTO");
      await check("Fechar a aba invalida a ação anterior",()=>results.expired,10000);
      await check("Transferência sem duplicata",()=>jobs.filter(j=>j.name==="exportacao.csv").length===1,500);
      log("ACTIONS_OK");
    } else if (phase==="manual_late"){
      const row=name=>results?.items.find(f=>f.name===name);
      const first=jobs.length;
      input(url+"/redirecionar");
      await check("Página inicial disponível antes do anexo tardio",()=>!busy && row("antes.pdf") && !row("depois.pdf"),14000);
      click("[data-group=document] .select input");
      $("filter").value="antes";
      render(true);
      const original=results.selectionId;
      await check("PDF tardio, mídia e planilha vindas da rede",()=>row("depois.pdf") && results.items.some(i=>i.url.endsWith("clip?id=15") && i.ext==="mp4" && i.kind==="video") &&
        results.items.some(i=>i.url.endsWith("/tabela") && i.ext==="xlsx" && i.kind==="document"),8500);
      await check("Filtro, seleção e identidade preservados",()=>chosen.size===1 && results.items[[...chosen][0]].name==="antes.pdf" &&
        results.items.filter(f=>f.url.endsWith("/depois.pdf")).length===1 && $("filter").value==="antes" && results.selectionId===original,1000);
      await check("Uma imagem com a versão maior primeiro",()=>families.filter(g=>g.section==="image").length===1 &&
        families.some(g=>g.indexes.length===2 && results.items[g.indexes[0]].width>=1400),1500);
      await check("Leitor encerra dentro do prazo",()=>results.readerActive===false,8500);
      input(url+"/real.pdf");
      await check("Resposta PDF confirmada pelo servidor",()=>!busy && results.url.endsWith("/real.pdf") && row("real.pdf")?.kind==="document",6500);
      input(url+"/login.pdf");
      await check("Login com endereço PDF não é documento",()=>!busy && results.url.endsWith("/login.pdf") &&
        results.login && !results.items.some(i=>i.kind==="document") && !$("useFirefox").hidden,12000);
      input(url+"/muda");
      await check("Leitura antes da mudança de rota",()=>row("primeiro.pdf") && !busy,12000);
      await delay(3100);
      await check("Mudança de rota não mistura resultados",()=>!row("mistura.pdf")&&!results.readerActive,2000);
      input(url+"/delayed");
      await check("Primeiro link carregado",()=>row("antes.pdf") && !busy,10000);
      input(url+"/outra-pagina");
      await check("Segundo link substitui o primeiro",()=>row("unico.zip") && !busy,10000);
      await delay(3300);
      await check("Leitura cancelada não retorna nem baixa nada",()=>!row("depois.pdf")&&!row("antes.pdf")&&jobs.length===first,500);
      input(url+"/anexo-real");
      await check("Anexo PDF direto confirmado pelo tipo e pelo nome",()=>!busy && row("Guia-real.pdf")?.kind==="document",6500);
      input(url+"/anexo-falso");
      await check("Resposta direta do site",()=>!busy && (results.url.endsWith("/anexo-falso") || !$("toast").hidden),8500);
      const refused=!row("Guia.pdf") && !$("toast").hidden && $("toast").classList.contains("error");
      log((refused?"OK  ":"ERRO  ")+"HTML como anexo não pode ser listado como PDF");
      input(url+"/link-falso");
      await check("Link do documento antes da resposta",()=>!busy && row("falso.pdf"),6500);
      const oldJobs=new Set(jobs.map(j=>j.id));
      const current=()=>jobs.find(j=>!oldJobs.has(j.id) && /^(Guia|falso)/i.test(j.name));
      send("download",{selectionId:results.selectionId,revision:results.revision,indexes:[results.items.indexOf(row("falso.pdf"))]});
      await check("Resposta de transferência concluída",()=>["done","error"].includes(current()?.state),7000);
      if(current().state!=="error" || !/página/i.test(current().error)) throw new Error("HTML salvo como PDF na transferência");
      if(!refused) throw new Error("HTML listado como PDF no link direto");
      log("OK  Arquivo HTML recusado antes de criar o PDF");
      log("MANUAL_LATE_OK");
    } else if(phase==="playback"){
      bridge.addEventListener("message",({data})=>{if(data.type==="error") log("ERRO "+data.message);});
      await check("Canal nativo com o Firefox",()=>settings.connected,32000);
      await check("Player em reprodução antes do atalho",()=>results?.browser && results.players.some(p=>p.playing && p.temporary),22000);
      await check("Quadro sem permissão identificado",()=>results.players.some(p=>p.access==="partial"),1200);
      click("[data-group=document] .select input");
      await check("PDF selecionado",()=>chosen.size===1,1200);
      click("#observePlayback");
      log("NEGAR_QUADRO");
      await check("Recusa mantém os anexos e o controle da aba",()=>results.playback==="denied" && chosen.size===1 && !settings.following,15000);
      click("#observePlayback");
      log("PERMITIR_QUADRO");
      await check("Somente a aba autorizada",()=>results.playback==="watching" && !settings.following,16000);
      await check("Vídeo de outro domínio associado sem duplicar",()=>results.items.some(f=>f.url.endsWith("/aula.mp4")&&f.playerId)
        && results.players.length===2 && $("count-video").textContent==="2" && results.revision>0,8000);
      await check("Resumo conta o vídeo direto e o observado",()=>$("summary").textContent.includes("2 vídeos detectados"),600);
      await shot("34-observando");
      log("NOVO_PLAYER");
      await check("Player tardio aparece sem perder a seleção",()=>results.items.some(f=>f.url.endsWith("/tardio.mp4")) &&
        chosen.size===1 && results.items[[...chosen][0]].name==="roteiro.pdf",10000);
      const revision=results.revision;
      log("NAVEGAR_AULA");
      await check("Outra aula encerra a leitura",()=>results.playback==="changed",8000);
      await delay(1450);
      await check("Descartados sinais atrasados da aula anterior",()=>results.revision===revision &&
        !results.items.some(f=>f.url.endsWith("/outra.pdf")) && !results.protectedMedia && !settings.following,500);
      const oldId=results.selectionId, before=results.items.length;
      addFormats({selectionId:oldId,items:[{name:"Antigo",kind:"video",url:url+"/antigo.mp4",format:"1"}]});
      await check("Formato atrasado não reaparece após mudar de aula",()=>results.items.length===before,500);
      const rejected=new Promise(resolve=>{
        const check=({data})=>{
          if(data.type==="error" || data.type==="accepted") {
            bridge.removeEventListener("message",check);
            resolve(data.type);
          }
        };
        bridge.addEventListener("message",check);
      });
      send("download",{selectionId:oldId,revision:results.revision,indexes:[...chosen]});
      if (await Promise.race([rejected,delay(2500)])!=="error") throw new Error("Ação de outra aula passou pela ponte");
      log("OK  A ação da aula anterior expirou");
      log("PLAYBACK_OK");
    } else if(phase==="radix"){
      await check("Canal nativo com o Firefox",()=>settings.connected,32000);
      await check("Aba analisada pelo atalho no Radix",()=>results?.browser && results.url.endsWith("?radix"),24000);
      await check("Aba Radix aberta com dois PDFs e um MP3",()=>results.lessonPanel?.state==="opened" &&
        results.lessonPanel.expected===3 && results.items.filter(f=>f.material).length===3 &&
        $("count-document").textContent==="2" && $("count-audio").textContent==="1" && $("lessonStatus").hidden,6500);
      await shot("21-radix");
      log("RADIX_OK");
    } else if(phase==="retry"){
      await check("Canal nativo com o Firefox",()=>settings.connected,32000);
      await check("Aba analisada com o controle indisponível",()=>results?.browser && results.lessonPanel?.state==="disabled" &&
        !document.querySelector("[data-group=material]") && !$("lessonStatus").hidden,24000);
      log("LIBERAR_MATERIAIS");
      await delay(2100);
      const start=performance.now();
      click("#retryLesson");
      await check("Nova tentativa sinalizada",()=>$("retryLesson").getAttribute("aria-busy")==="true",650);
      await check("Galeria antes da lista de materiais",()=>results.lessonPanel?.state==="searching" &&
        !$("gallery").hidden && $("retryLesson").hidden && results.items.some(f=>f.name==="roteiro.pdf"),1400);
      log("Primeira lista "+Math.round(performance.now()-start)+" ms");
      click("[data-group=document] input");
      await check("Um item marcado durante a leitura",()=>chosen.size===1,800);
      await check("Seção aberta pelo app com três materiais",()=>results?.lessonPanel?.state==="opened" &&
        results.items.filter(f=>f.material).length===3 && $("lessonStatus").hidden,12000);
      await check("Seleção preservada depois da chegada dos materiais",()=>chosen.size===1 &&
        results.items[[...chosen][0]].name==="roteiro.pdf",500);
      log("Lista com anexos "+Math.round(performance.now()-start)+" ms");
      log("RETRY_OK");
    } else if(phase==="materials"){
      await check("Canal nativo com o Firefox",()=>settings.connected,32000);
      await check("Aba analisada com o atalho e sem acompanhamento",()=>results?.browser && !settings.following,24000);
      const group=()=>document.querySelector('[data-group="material"]');
      await check("Dois PDFs e um MP3 nos materiais, sem ações ocultas ou desativadas",()=>
        group()?.querySelectorAll(".card").length===3 && $("count-document").textContent==="2" &&
        $("count-audio").textContent==="1" && results.items.filter(f=>f.button && !f.url).length===3,5000);
      await check("Materiais no topo sem duplicar arquivos",()=>$("results").firstChild===group() &&
        shown.length===new Set(shown).size && group().textContent.includes("885.10 KB") && group().textContent.includes("618.52 KB"),700);
      log("Estado da seção "+JSON.stringify(results.lessonPanel));
      await check("Firefox confirmou abertura automática e os três anexos",()=>results.lessonPanel?.state==="opened" &&
        results.lessonPanel.expected===3 && $("lessonStatus").hidden && /Materiais abertos/.test($("summary").textContent),900);
      await shot("14-materiais");
      $("scope").value="material";$("scope").onchange();
      click("#all");
      await check("Selecionar todos inclui só os três anexos visíveis",()=>chosen.size===3 &&
        [...chosen].every(i=>results.items[i].material),700);
      click("#unselect");
      signal("compact");await delay(550);
      await check("Barra de filtros e materiais sem corte na janela compacta",()=>document.body.scrollWidth<=innerWidth &&
        $("gallery").scrollWidth<=$("gallery").clientWidth+15 && group().getBoundingClientRect().right<innerWidth,1500);
      await shot("17-materiais-compacto");
      signal("minimum");await delay(450);
      const top=document.querySelector(".top");
      await check("Navegação e preferências cabem na janela mínima",()=>top.scrollWidth<=top.clientWidth+10 &&
        $("preferences").getBoundingClientRect().right<=innerWidth && $("preferences").getBoundingClientRect().bottom<=innerHeight,1000);
      await shot("18-minimo");
      click("[data-kind=document]");
      await check("Filtro de documentos com os dois materiais",()=>shown.length===2 && shown.every(i=>results.items[i].ext==="pdf"),700);
      click("[data-kind=audio]");
      await check("Filtro de áudio com o material da aula",()=>shown.length===1 && results.items[shown[0]].ext==="mp3",700);
      click("nav [data-page=explore]");
      const initial=results.selectionId;
      log("MATERIAIS_LISTADOS");
      await delay(1600);
      click("[data-group=material] .cardFoot button");
      await check("Ação recusada quando o arquivo da linha muda",()=>!$("toast").hidden &&
        $("toast").classList.contains("error") && /Materiais/.test($("toast").textContent),8000);
      log("MATERIAL_RECUSADO");
      await check("Nova análise após alteração nos materiais",()=>results.selectionId!==initial && !!group(),16000);
      click("[data-group=material] .downloadGroup");
      await check("Confirmação do lote com apenas os materiais",()=>$("confirm").open && /3 arquivos/.test($("confirmTitle").textContent)
        && /Firefox/.test($("confirmText").textContent),1200);
      click("#proceed");
      await check("Três transferências reais do Firefox na fila",()=>jobs.filter(j=>j.source==="firefox"&&j.state==="done"&&/\.(?:pdf|mp3)$/i.test(j.name)).length===3,21000);
      click("nav [data-page=downloads]");
      await shot("15-materiais-fila");
      log("MATERIAIS_OK");
    } else if(phase==="firefox"){
      bridge.addEventListener("message",({data})=>{if(data.type==="error") log("ERRO "+data.message);});
      await check("Canal nativo com o Firefox",()=>settings.connected,32000);
      await check("Aba analisada com permissão temporária",()=>results?.browser && results.items.some(i=>i.name==="dinamica.svg"),32000);
      await shot("06-firefox");
      const firstTab=results.selectionId;
      click("#newLink");
      click("#connect");
      await check("Usar aba do Firefox relê a aba autorizada",()=>results?.browser && results.selectionId!==firstTab && !$("gallery").hidden,12000);
      click("#follow");
      log("PERMITIR");
      await check("Acompanhamento autorizado pelo usuário",()=>settings.following,20000);
      await check("App e extensão com a mesma versão",()=>settings.version && settings.version===settings.firefoxVersion,3000);
      await check("Materiais da aula em análise automática",()=>results?.automatic &&
        results.items.filter(f=>f.material).length===3,17000);
      log("EXPANDIR_MATERIAIS");
      await check("Link sem extensão e botão em componente da página",()=>results.items.some(f=>f.material &&
        f.name==="Resumo da aula.pdf" && !f.button && f.url.endsWith("/arquivo")) && results.items.some(f=>f.name==="Texto do áudio.pdf"),14500);
      await check("Dois botões para um arquivo contam uma vez",()=>results.items.filter(f=>f.name==="Guia de atividades.pdf").length===1,1000);
      await check("Novos materiais visíveis sem precisar expandir o lote",()=>document.querySelectorAll('[data-group=material] .card').length===6,1100);
      log("MATERIAIS_AUTOMATICOS");
      await check("Troca para Descrição respeitada no acompanhamento",()=>results.items.every(f=>!f.button || !f.name.includes("OVERCOME")),13000);
      log("DESCRICAO_PRESERVADA");
      await check("Galeria atualizada ao navegar",()=>results?.automatic && results.url.endsWith("?outra"),16000);
      await check("Anexo recebido antes da primeira leitura da página",()=>results.items.some(f=>
        f.url.endsWith("/inicio-da-rede") && f.name==="precoce.xlsx" && f.kind==="document"),6000);
      log("ALTERAR");
      await check("Atualização após expandir uma imagem",()=>results.items.some(f=>f.name==="original-2000x1500.svg"),18000);
      await check("Resposta sem extensão reconhecida pelo MIME",()=>results.items.some(f=>f.url.endsWith("/arquivo")&&f.ext==="pdf"&&f.kind==="document"),12000);
      log("QUADRO");
      await check("Anexo em player incorporado de outra origem",()=>results.items.some(f=>f.name==="quadro.epub" && f.kind==="document"),18000);
      click("#follow");
      await check("Acompanhamento desativado",()=>!settings.following);
      click("[data-kind=archive]");
      click(".cardFoot button");
      await check("Download da galeria via Firefox",()=>jobs.some(j=>j.source==="firefox"&&j.state==="done"&&j.name.includes("pacote")),18000);
      log("CLICK");
      await check("Captura de download comum",()=>jobs.some(j=>j.source==="firefox"&&j.name.startsWith("navegador")&&j.state==="running"&&j.done>0),18000);
      click("nav [data-page=downloads]");
      click("[data-cmd=pause]");
      await check("Pausa no navegador",()=>jobs.some(j=>j.source==="firefox"&&j.state==="paused"));
      await delay(200);
      click("[data-cmd=resume]");
      await check("Retomada no navegador",()=>jobs.some(j=>j.source==="firefox"&&j.state==="running"));
      await shot("07-gerenciador");
      await check("Conclusão no Firefox",()=>jobs.some(j=>j.source==="firefox"&&j.name.startsWith("navegador")&&j.state==="done"),22000);
      log("FIREFOX_OK");
    } else {
      await check("Categorias",()=>document.querySelectorAll("#categories button").length===9);
      await shot("01-inicio");
      click("#connect");
      await shot("02-conexao");
      $("help").close();
      input("file:///C:/Windows");
      await check("URL local recusada",()=>!$("toast").hidden&&$("toast").classList.contains("error"));
      input(url+"/pagina");
      await check("Página renderizada",()=>results?.url.endsWith("/pagina")&&!busy,27000);
      log(JSON.stringify(results.items.map(i=>[i.name,i.kind,i.source,i.banner])));
      await check("Conteúdo dinâmico, banner e deduplicação",()=>results.items.some(i=>i.name==="dinamica.svg")&&results.items.some(i=>i.name==="panorama.svg"&&i.banner)&&results.items.filter(i=>i.name==="serra.svg").length===1);
      await check("Todas as categorias",()=>["image","video","audio","archive","document","other"].every(k=>results.items.some(i=>i.kind===k)));
      await check("Imagens responsivas",()=>results.items.some(i=>i.name==="serra-grande.svg")&&results.items.some(i=>i.name==="serra-pequena.svg"));
      await check("Protocolos e playlists",()=>results.items.every(i=>(i.url.startsWith(url+"/")||i.url.startsWith("data:image/svg+xml;base64,"))&&!i.url.endsWith(".m3u8")));
      const g=families.find(g=>g.indexes.some(i=>results.items[i].name==="serra.svg"));
      await check("Versões da mesma imagem em um cartão",()=>g?.indexes.length===3 && results.items[activeIndex(g)].name==="serra-grande.svg");
      $("scope").value="content";$("scope").onchange();
      await check("Filtro de conteúdo exclui recursos técnicos",()=>shown.length>0 && shown.every(i=>!secondary.includes(byIndex.get(i).section)));
      $("scope").value="technical";$("scope").onchange();
      await check("Recursos técnicos permanecem disponíveis",()=>shown.length>0 && shown.every(i=>secondary.includes(byIndex.get(i).section)));
      $("scope").value="";$("scope").onchange();
      const first=activeIndex(g);
      const section=document.querySelector('[data-group=image]');
      section.querySelector('.disclosure').click();
      await delay(330);
      await check("Grupo recolhido",()=>section.querySelector(".groupBody").offsetHeight===0);
      section.querySelector('.disclosure').click();
      await delay(330);
      await check("Grupo expandido",()=>section.querySelector(".groupBody").offsetHeight>0);
      section.querySelector('.groupHead input').click();
      await check("Seleção de um grupo",()=>chosen.size===groups.get("image").indexes.length && chosen.has(first));
      const size=document.querySelector('.card[data-index="'+first+'"] select');
      size.selectedIndex=1; const picked=Number(size.value); size.onchange();
      await check("Trocar tamanho mantém a seleção",()=>chosen.has(picked)&&!chosen.has(first));
      click('.card[data-index="'+picked+'"] .photo');
      await check("Prévia lateral na versão selecionada",()=>sideIndex===picked && !$("inspector").inert &&
        $("versionsList").querySelector("input:checked")?.value===String(picked));
      click("#sidePhoto");
      await check("Prévia na mesma versão",()=>previewIndex===picked&&$("viewerOptions").querySelector("select").value===String(picked));
      $("viewer").close();
      click("#unselect");
      click("#fold");await delay(310);
      await shot("03-grupos");
      click("#fold");await delay(310);
      await shot("03-galeria");
      click("[data-kind=banner]");
      await check("Filtro de banners",()=>shown.length>0&&shown.every(i=>results.items[i].banner));
      click("#list");click("#all");
      await check("Seleção por filtro",()=>chosen.size===shown.length&&!$("save").disabled);
      click("#unselect");click("#grid");click("nav [data-page=explore]");
      $("format").value="zip"; $("format").onchange();
      await check("Filtro de formato",()=>shown.length===2);
      click("#all");click("#save");click("#proceed");
      await check("Dois downloads com o mesmo nome",()=>jobs.filter(j=>j.state==="done").length===2);
      click("nav [data-page=explore]");
      $("filter").value="Vetor incorporado"; $("filter").oninput();
      await check("Vetor incorporado na galeria",()=>shown.length===1 && results.items[shown[0]].url.startsWith("data:image/svg+xml;base64,"));
      click(".cardFoot button");
      await check("Download do SVG incorporado",()=>jobs.some(j=>j.state==="done"&&j.name.endsWith(".svg")));
      click("nav [data-page=explore]");
      input(url+"/lento.bin");
      await check("Link direto sem salvar automaticamente",()=>results.items.length===1&&results.items[0].name==="lento.bin");
      click(".cardFoot button");
      await check("Transferência no Windows",()=>jobs[0]?.name==="lento.bin"&&jobs[0]?.state==="running"&&jobs[0]?.done>131072);
      await check("Aceite mantém a galeria e oferece Ver fila",()=>page==="explore"&&!$("goQueue").hidden);
      click("#goQueue");
      await check("Onda acompanha os bytes recebidos",()=>{
        const line=document.querySelector(".job .progress")?.water;
        return page==="downloads"&&line?.props.active&&line.props.part>0&&line.props.part<1;
      });
      await shot("30-recebendo");
      const activeLine=document.querySelector(".job .progress").water;
      click("[data-cmd=pause]");
      await check("Pausa",()=>jobs[0].state==="paused");
      await check("Pausa estabiliza a linha",()=>document.querySelector(".job .progress")?.water?.props.active===false);
      await shot("31-pausa");
      await check("Mesma linha em repouso ao pausar",()=>activeLine===document.querySelector(".job .progress").water &&
        !activeLine.alive&&activeLine.amp===0,1000);
      click("[data-cmd=resume]");
      await check("Retomada",()=>jobs[0].state==="done",18000);
      click("nav [data-page=explore]");click(".cardFoot button");
      await check("Novo download",()=>jobs[0].state==="running"&&jobs[0].done>65536);
      click("[data-cmd=cancel]");
      await check("Cancelamento",()=>jobs[0].state==="canceled");
      click("nav [data-page=downloads]");
      await shot("04-fila");
      click("nav [data-page=explore]");click("#discard");signal("compact");
      await shot("05-compacto");
      log("MANUAL_OK");
    }
  }catch(e) {
    log("FALHA "+e.message+" "+e.stack+" "+document.body.innerText.slice(0,1500));
    await shot("erro");
  }
  await delay(200);signal("exit");
}
