"""Exercise the panel selector on disposable lesson layouts in a real Firefox."""


def check_panels(browser, base, script):
    browser.get(base + "/materiais")
    script = script.replace("/* local lesson fixture */", '|| (location.hostname==="127.0.0.1" && location.pathname==="/materiais")')
    script = script.replace("/* local lesson URL */", '|| (url.hostname==="127.0.0.1" && url.pathname==="/materiais")')
    run = "const browser={runtime:{onMessage:{addListener(){}}}};\n" + script + """
    const [html, delay, shadow, anchor, done] = arguments;
    document.body.innerHTML = '<main></main><div id="files"></div>';
    const holder = document.querySelector("main");
    const root = shadow ? holder.attachShadow({mode:"open"}) : holder;
    let opened=0, other=0;
    function mount(){
      root.innerHTML=html;
      for (const e of root.querySelectorAll('[data-other]')) e.onclick=ev=>{ev.preventDefault();other++};
      const button=root.querySelector('[data-material]');
      if (!button) return;
      button.addEventListener("click",ev=>{
        ev.preventDefault();
        opened++;
        button.setAttribute("aria-selected","true");
        setTimeout(()=>document.querySelector("#files").innerHTML=
          '<div><span>A.pdf</span> <button>Download</button></div><div><span>B.mp3</span> <button>Baixar</button></div>',90);
      });
    }
    if (delay) setTimeout(mount,delay); else mount();
    openLessonPanel(location.origin+location.pathname+anchor, false).then(
      state=>done({opened,other,state,files:document.querySelectorAll("#files button").length}),
      err=>done({error:String(err)}));
    """
    desc = "<span>Descrição</span>"
    standard = '<button role="tab" data-material>Materiais <span>2</span></button>'
    cases = [
        ("aba semântica", desc + standard, 0, False, ""),
        ("painel montado após o atalho", desc + standard, 450, False, ""),
        ("título e contador em elementos separados", desc +
         '<div data-material style="cursor:pointer"><span>Mater</span><span>iais</span><b>2</b></div>', 0, False, ""),
        ("elementos do player com muito texto", '<section><div style="display:flex">' + desc +
         '<div data-material style="cursor:pointer"><strong>Materiais</strong><span>2</span></div>' +
         '<span style="display:none">' + "x" * 750 + '</span></div></section>', 0, False, ""),
        ("classe ativa genérica e aba desmarcada", desc +
         '<button data-material class="active" role="tab" aria-selected="false">Materiais (2)</button>', 0, False, ""),
        ("aba local com href vazio", desc + '<a href="" role="tab" data-material>Materiais 2</a>', 0, False, ""),
        ("identificador de âncora atualizado", desc + standard, 0, False, "#descricao"),
        ("controle em componente web", desc + '<hot-tab-item role="tab" data-material>Materials 2</hot-tab-item>', 0, True, ""),
        ("ícone com texto complementar", desc +
         '<button data-material aria-label="Materiais 2"><span aria-hidden="true">folder</span> Materiais <b>2</b></button>', 0, False, ""),
        ("anexo a outro link homônimo", '<a href="/outro" data-other>Materiais 2</a><div>' + desc + standard + "</div>", 0, False, ""),
    ]
    failures=[]
    for title, html, delay, shadow, fragment in cases:
        result=browser.execute_async_script(run, html, delay, shadow, fragment)
        if (result.get("opened"),result.get("other"),result.get("files")) != (1,0,2):
            failures.append((title,result))
        else:
            print("OK  " + title,flush=True)
    for title, html in [
        ("link de navegação", '<a href="/other" data-other>Materiais 2</a>'),
        ("formulário", '<form><button role=tab data-other>Materiais 2</button></form>'),
        ("controle de download", '<button role=tab download data-other>Materiais 2</button>'),
        ("lista vazia", '<button role=tab data-other>Materiais 0</button>'),
        ("controle desativado", '<button role=tab aria-disabled=true data-other>Materiais 2</button>'),
        ("texto sem relação", '<p data-other>Materiais 2</p>'),
    ]:
        result=browser.execute_async_script(run, (desc if title!="texto sem relação" else "")+html, 0, False, "")
        if (result.get("opened"),result.get("other")) != (0,0):
            failures.append((title,result))
        else:
            print("OK  Ignorado " + title,flush=True)
    assert not failures, failures
